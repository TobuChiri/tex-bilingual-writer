'use strict'
const path=require('node:path')
const {randomBytes}=require('node:crypto')
const {LinkSession,replace,read,stale,problem}=require('./link-session.cjs')
const {audit}=require('./science.cjs')
const {parse}=require('./core')
const normal=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p)
const withoutBom=s=>s.replace(/^\uFEFF/,'')
function install(env,services){
 const {v,ctx,config,register,eligible,prefix}=env
 const {ledger,codec,run,refresh}=services
 const ws=v.workspace,w=v.window
 const editors=file=>ws.textDocuments.find(d=>d.uri.scheme==='file'&&!d.isClosed&&normal(d.fileName)===normal(file))
 const root=ctx.storageUri||ctx.globalStorageUri
 const panels=new Set()
 function buffer(src){
  const doc=editors(src.file)
  if(!doc)return
  const text=(src.text.startsWith('\uFEFF')?'\uFEFF':'')+doc.getText()
  return {dirty:doc.isDirty,text}
 }
 async function check(src){
  if(!ws.isTrusted)throw stale()
  const open=buffer(src)
  if(open&&(open.dirty||open.text!==src.text))throw stale()
 }
 function editorEdits(d,old,text){
  // Every link is within one line. Preserve cursor positions, indentation, BOM
  // and original line endings instead of replacing the complete open editor.
  const a=withoutBom(old).split(/\r\n|\n|\r/),b=withoutBom(text).split(/\r\n|\n|\r/)
  if(a.length!==b.length||d.lineCount!==a.length)throw stale()
  const edit=new v.WorkspaceEdit()
  a.forEach((src,i)=>{
   const dst=b[i]
   if(src===dst)return
   if(d.lineAt(i).text!==src)throw stale()
   let start=0,tail=0
   while(start<Math.min(src.length,dst.length)&&src[start]===dst[start])start++
   while(tail<Math.min(src.length,dst.length)-start&&src[src.length-tail-1]===dst[dst.length-tail-1])tail++
   edit.replace(d.uri,new v.Range(i,start,i,src.length-tail),dst.slice(start,dst.length-tail))
  })
  return edit
 }
 async function write(src,text,verify){
  const d=editors(src.file)
  if(!d)return replace(src,text,async()=>{await verify();if(editors(src.file))throw stale()})
  await verify()
  if(d.isClosed||d.isDirty||d.getText()!==withoutBom(src.text))throw stale()
  const target=withoutBom(text)
  if(!await ws.applyEdit(editorEdits(d,src.text,text)))throw problem('save','编辑器未能应用预演的修改。')
  try{
   if(d.getText()!==target)throw stale()
   if(d.isDirty&&!await d.save())throw problem('save','未能保存编辑器。')
   if(d.isDirty||d.getText()!==target)throw stale()
  }catch(e){
   // Undo our own unsaved edit only. Never discard an intervening user edit.
   const current=await read(src.file).catch(()=>null)
   if(current?.digest===src.digest&&!d.isClosed&&d.isDirty&&d.getText()===target)
    await ws.applyEdit(editorEdits(d,text,src.text))
   throw e
  }
 }
 env.linkTransaction=(d,onRefresh)=>({
  check,write,
  run:(files,fn)=>run(d,files,fn),
  async refresh(done){
   for(const x of done){
    const doc=editors(x.file)||{fileName:x.file,uri:v.Uri.file(x.file)}
    if(eligible(doc))await refresh(doc,parse(withoutBom(x.before)),parse(withoutBom(x.after)))
    if(doc.getText)await onRefresh(doc,x)
   }
  }
 })
 register('science',async at=>{
  const editor=w.activeTextEditor,d=editor?.document
  if(!ws.isTrusted||d?.uri.scheme!=='file'||!/\.tex$/i.test(d.fileName))throw Error('请在受信任的工作区打开英文 TeX 源文件。')
  const line=Number.isInteger(at)?at:editor.selection.active.line
  const rows=parse(d.getText()),i=rows.findIndex(b=>b.start<=line&&b.line>=line)
  const b=rows[i],ref=b&&eligible(d)?ledger.lookup(d,i,b.en):null
  const focus=(b?.line??line)+1
  const recent={before:ref?.original??ref?.undo?.original??ref?.rollback?.en,after:b?.en}
  const hints=b?audit({note:b.note,en:b.en,mode:config(d).get('scienceHints','gentle')}):[]
  const folder=v.Uri.joinPath(ctx.extensionUri,'science-ui')
  const panel=w.createWebviewPanel(prefix+'.links','科学事实与联动',v.ViewColumn.Beside,{enableScripts:true,localResourceRoots:[folder],retainContextWhenHidden:true,enableCommandUris:false})
  panels.add(panel)
  let disposed=false
  panel.onDidDispose(()=>{disposed=true;panels.delete(panel)})
  const session=new LinkSession({
   main:d.fileName,focus,recent,hints,codec,dir:path.join(root.fsPath,'science'),buffer,check,write,
   choose:async()=>{
    const uris=await w.showOpenDialog({title:'添加本次核对的 TeX 文件',filters:{TeX:['tex']},canSelectFolders:false,canSelectFiles:true,canSelectMany:true,defaultUri:v.Uri.file(path.dirname(d.fileName))})
    if(uris?.some(x=>x.scheme!=='file'))throw Error('只支持本地文件。')
    return uris?.map(x=>x.fsPath)||[]
   },
   jump:async(src,n)=>{
    const doc=await ws.openTextDocument(v.Uri.file(src.file))
    if(doc.getText()!==withoutBom(src.text))throw stale()
    const line=doc.lineAt(n-1),ed=await w.showTextDocument(doc,{viewColumn:editor.viewColumn||v.ViewColumn.One,preview:false,preserveFocus:true})
    ed.selection=new v.Selection(line.range.start,line.range.start)
    ed.revealRange(line.range,v.TextEditorRevealType.InCenter)
   },
   confirm:async({action,changes})=>{
    if(disposed||!ws.isTrusted)return false
    const label=action==='undo'?'撤回所选文件':'写入所选位置'
    const answer=await w.showInformationMessage('确认'+label+'？',{modal:true,detail:changes.map(x=>x.name+' · '+x.count+' 处').join('\n')+'\n再次核对版本并在本机加密备份。'},label)
    return !disposed&&answer===label
   },
   refresh:async done=>{
    for(const x of done){
     const doc=editors(x.file)||{fileName:x.file,uri:v.Uri.file(x.file)}
     if(eligible(doc))await refresh(doc,parse(withoutBom(x.before)),parse(withoutBom(x.after)))
    }
   }
  })
  const web=panel.webview,nonce=randomBytes(24).toString('hex')
  const resource=name=>web.asWebviewUri(v.Uri.joinPath(folder,name)).toString()
  web.onDidReceiveMessage(async r=>{
   if(disposed||!Number.isSafeInteger(r?.n)||!r?.m)return
   try{
    if(!ws.isTrusted)throw Error('工作区未受信任。')
    const result=r.m.op==='apply'?await run(d,session.last?.files||session.opened,()=>session.handle(r.m)):await session.handle(r.m)
    if(!disposed)await web.postMessage({n:r.n,value:result})
   }catch(e){if(!disposed)await web.postMessage({n:r.n,error:String(e?.message||'未完成操作。').slice(0,460)})}
  })
  web.html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src '+web.cspSource+'; script-src \'nonce-'+nonce+'\'; base-uri \'none\'; form-action \'none\';"><meta name="viewport" content="width=device-width,initial-scale=1"><title>科学事实与联动</title><link rel="stylesheet" href="'+resource('science.css')+'"></head><body class="sc-host"><main id="science"></main><script type="module" nonce="'+nonce+'" src="'+resource('science-view.js')+'"></script></body></html>'
  return true
 })
 return {dispose(){for(const panel of panels)panel.dispose()}}
}
module.exports={install}
