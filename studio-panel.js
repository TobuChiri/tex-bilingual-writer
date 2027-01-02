'use strict'
const path=require('node:path'),fs=require('node:fs/promises')
const {randomBytes}=require('node:crypto')
const {Tools,glossary,relevant}=require('./studio/tools.cjs')
const {StudioVault,normal,now}=require('./studio/vault.cjs')
const {bodyFor,cleanJob}=require('./studio/prompt.cjs')
const chat=require('./studio/chat.cjs'),api=require('./api'),core=require('./core')
const documentCore=()=>import('./core/document.mjs')
const tex=d=>d?.uri.scheme==='file'&&/\.tex$/i.test(d.fileName)&&!d.isClosed
async function mainFile(v,d){
 const file=d.fileName,root=v.workspace.getWorkspaceFolder(d.uri)?.uri.fsPath||path.dirname(file)
 const src=d.getText().slice(0,10000)
 const magic=/^\s*%\s*!\s*TeX\s+root\s*=\s*(.+?\.tex)\s*$/im.exec(src)?.[1]
 if(!magic&&/\\documentclass\b/.test(src))return file
 let dir=path.dirname(file)
 const inside=f=>{const r=path.relative(root,f);return !r.startsWith('..')&&!path.isAbsolute(r)}
 for(let n=0;n<9&&inside(dir);n++){
  const next=path.resolve(dir,magic||'main.tex')
  if(!inside(next))break
  try{
   const real=await fs.realpath(next)
   if(inside(real)&&(await fs.stat(real)).isFile())return next
  }catch{}
  if(magic||dir===path.dirname(dir))break
  dir=path.dirname(dir)
 }
 try{
  const {main}=await require('./native/project.cjs').findMain(file,d.getText())
  if(main&&inside(main))return main
 }catch{}
 return file
}
async function askModel(raw,opts,secrets,bundled,signal){
 require('./studio/privacy.cjs').guard()
 const cli=opts.provider==='codex',kind=raw.kind==='zh'?'zh':'patch'
 const job=kind==='zh'?raw:cleanJob(raw,'focus')
 const model=cli?opts.codexModel||'default':opts.model==='custom'?opts.customModel.trim():opts.model
 if(!model)throw Error('请先选择模型。')
 const body=bodyFor({model,effort:opts.reasoningEffort},job)
 if(kind==='zh')body.messages=chat.zhMessages(job.rows,job.glossary||[])
 if(cli)return chat.cli(body.messages,kind,{exe:require('./codex').locate(bundled()),model,effort:opts.codexEffort},signal)
 if(opts.provider!=='api')throw Error('请在设置中选择 API 或 Codex CLI。')
 const {base,key}=await api.credentials(opts,secrets)
 return api.post(base,key,JSON.stringify(body),signal,true)
}
function install(env,ledger){
 const {v,ctx,register,options,output,bundled,eligible}=env
 const {workspace:ws,window:w}=v,events=[],panels=new Set(),state=new Map()
 const vault=new StudioVault('VS Code'),service=new Tools('VS Code',vault)
 const fail=e=>output.appendLine('写作室 · '+e.message)
 const confirm=async (title,detail,button)=>(await w.showWarningMessage(title,{modal:true,detail},button))===button
 const allowed=d=>ws.isTrusted&&tex(d)
 const configured=async d=>vault.settings(await mainFile(v,d))
 async function terms(d,s){
  try{return relevant(glossary((await configured(d)).glossary||''),s)}
  catch{return []}
 }
 function exportRefs(d,text,doc,parsed,base){
  const blocks=core.parse(text),single=new Map(blocks.map((b,i)=>[b.line,{b,i}]))
  return parsed.blocks.map((b,i)=>{
   const x=single.get(b.line)
   if(eligible(d)&&x?.b.en===b.en&&ledger.lookup(d,x.i,b.en)){
    const ref=ledger.base(d,x.i,x.b)
    if(ref.note===b.note.replace(/\r?\n/g,''))ref.note=b.note
    return ref
   }
   return base?.[i]||doc.pair(b)
  })
 }
 async function seed(d,text,parsed,refs){
  if(!eligible(d)||!Array.isArray(refs)||parsed.blocks.length!==refs.length)return
  const table=new Map(parsed.blocks.map((b,i)=>[b.line,{b,ref:refs[i]}]))
  const blocks=core.parse(text)
  await ledger.importRows(d,blocks,blocks.map(b=>{
   const r=table.get(b.line)
   return r?.b.en===b.en?r.ref:undefined
  }))
 }
 function watch(d){
  if(!allowed(d)||state.has(d))return state.get(d)
  const base=d.getText()
  if(base.length>4194304)return
  const s={base,slot:now(),ver:d.version}
  state.set(d,s)
  s.ready=(async()=>{
   const doc=await documentCore()
   if(d.isDirty)try{s.base=normal(await fs.readFile(d.fileName,'utf8')).replace(/\n/g,d.eol===v.EndOfLine.CRLF?'\r\n':'\n')}catch{}
   const parsed=doc.parse(s.base)
   s.parsed=parsed
   s.refs=exportRefs(d,s.base,doc,parsed)
   if((await configured(d)).sharing===false)return
   const latest=await vault.latest(d.fileName,s.base)
   if(!latest||latest.refs.length!==parsed.blocks.length||s.saved||d.isClosed)return
   s.refs=latest.refs
   if(normal(d.getText())===normal(s.base))await seed(d,s.base,parsed,s.refs)
  })().catch(fail)
  return s
 }
 async function snapshot(d,s,text){
  const doc=await documentCore()
  await s.ready
  const parsed=doc.parse(text),prev=s.pending||s
  let refs=prev.parsed?doc.remap(prev.parsed.blocks,prev.refs,parsed.blocks):doc.pairs(parsed)
  refs=refs.map((r,i)=>r?.unconfirmed&&prev.parsed?.blocks.length===parsed.blocks.length&&prev.refs?.[i]?prev.refs[i]:r)
  return {parsed,refs,doc}
 }
 async function saved(d,text=d.getText(),ver=d.version){
  const s=watch(d)
  if(!s)return
  s.saved=true;clearTimeout(s.timer)
  const {parsed,refs,doc}=await snapshot(d,s,text)
  if(ver!==d.version||d.isClosed)return
  const final=s.pending?refs:exportRefs(d,text,doc,parsed,refs)
  if(s.pending)await seed(d,text,parsed,final)
  Object.assign(s,{parsed,ver,refs:final,base:text,pending:null})
  await vault.draft(d.fileName,text,text,null,s.slot)
  if((await configured(d)).sharing!==false)await vault.publish(d.fileName,text,final)
 }
 async function draft(d,s){
  if(!allowed(d)||!d.isDirty)return
  const text=d.getText(),ver=d.version
  if(text.length>4194304||(await configured(d)).autosave===false)return
  const {refs}=await snapshot(d,s,text)
  if(!d.isClosed&&d.isDirty&&ver===d.version)await vault.draft(d.fileName,s.base,text,refs,s.slot)
 }
 const activeDocs=()=>ws.textDocuments.forEach(watch)
 events.push(ws.onDidOpenTextDocument(watch),ws.onDidGrantWorkspaceTrust(activeDocs),ws.onDidCloseTextDocument(d=>{
  const s=state.get(d)
  if(s){clearTimeout(s.timer);state.delete(d)}
 }),ws.onDidChangeTextDocument(e=>{
  const d=e.document,s=watch(d)
  if(!s||!e.contentChanges.length&&!d.isDirty)return
  // VS Code can deliver a content change before the dirty bit flips.
  clearTimeout(s.timer)
  s.timer=setTimeout(()=>{
   if(d.isClosed)return
   if(d.isDirty){void draft(d,s).catch(fail);return}
   if(d.getText()!==s.base){state.delete(d);watch(d)}
   else if(s.slot)void vault.remove(d.fileName,'draft',s.slot).catch(fail)
  },650)
 }),ws.onDidSaveTextDocument(d=>{if(allowed(d))void saved(d).catch(fail)}))
 activeDocs()
 const overlay=()=>ws.textDocuments.filter(d=>d.uri.scheme==='file'&&d.isDirty&&/\.(?:tex|cls|sty|bib|bst)$/i.test(d.fileName)).map(d=>[d.fileName,d.getText()])
 const picker={
  async pick(kind,title){
   const sel=await w.showOpenDialog({title,canSelectFiles:kind!=='dir',canSelectFolders:kind==='dir',canSelectMany:false,...(kind==='dir'?{}:{filters:kind==='baseline'?{TeX:['tex']}:kind==='release'?{Packages:['exe','vsix','zip']}:kind==='zip'?{ZIP:['zip']}:{Data:['csv','json']}})})
   return sel?.[0]?.scheme==='file'?sel[0].fsPath:null
  },
  async choose(items){return w.showQuickPick(items,{title:'选择要打开的主文件'})},
  async open(file,line){
   const target=await ws.openTextDocument(v.Uri.file(file))
   const at=new v.Position(Math.max(0,Math.min(line-1,target.lineCount-1)),0)
   await w.showTextDocument(target,{viewColumn:v.ViewColumn.One,preview:false,selection:new v.Range(at,at)})
   return {opened:true}
  }
 }
 const qs=require('./core/complete.cjs')
 events.push(v.languages.registerCompletionItemProvider([{scheme:'file',pattern:'**/*.tex'}],{async provideCompletionItems(d,pos,token){
  if(!allowed(d))return
  const q=qs.match(d.lineAt(pos.line).text.slice(0,pos.character))
  if(!q)return
  const tools=require('./studio/project-tools.cjs')
  const main=await mainFile(v,d)
  try{
   const info=await tools.collect({file:d.fileName,main,text:d.getText(),overlays:overlay()})
   const db=await tools.index(info)
   if(token.isCancellationRequested)return
   return qs.options(db.entries,q).map(r=>{
    const entry=new v.CompletionItem(r.label,q.kind==='cite'?v.CompletionItemKind.Reference:v.CompletionItemKind.Field)
    entry.range=new v.Range(pos.translate(0,-q.word.length),pos);entry.detail=r.detail;entry.documentation=r.info
    return entry
   })
  }catch{return []}
 }},'{',',',':'))
 register('createProject',async()=>{
  if(!ws.isTrusted)throw Error('请在受信任的工作区使用工程工具。')
  const item=await w.showQuickPick([{label:'新建双语练习 · 模拟数据',key:'trial'},{label:'导入 Overleaf 工程或期刊模板 ZIP',key:'zip'},{label:'基础论文',key:'article'},{label:'长文档',key:'report'},{label:'报告幻灯',key:'slides'}],{title:'新建或导入 · 原文件不修改'})
  if(item)return require('./studio/actions.cjs').importProject({...picker,confirm},{kind:item.key})
 })
 async function open(page='scope'){
  const ed=w.activeTextEditor,d=ed?.document
  if(!allowed(d))throw Error('请在受信任的工作区中打开本地 TeX 文件。')
  const s=watch(d)
  if(!s)throw Error('当前文稿超过 4 MiB，请打开分章节的子文件。')
  const epoch=s.baselineEpoch,line=ed.selection.active.line,version=d.version,text=d.getText(),file=d.fileName
  const main=await mainFile(v,d),{doc,refs}=await snapshot(d,s,text)
  const assets=v.Uri.joinPath(ctx.extensionUri,'studio-ui')
  const panel=w.createWebviewPanel(env.prefix+'.studio','写作室 · '+path.basename(file),v.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[assets]})
  panels.add(panel)
  const view=panel.webview,uri=name=>view.asWebviewUri(v.Uri.joinPath(assets,name)).toString()
  const nonce=randomBytes(20).toString('hex')
  let request,closed=false,acting=false
  const fresh=()=>{if(!allowed(d)||closed||epoch!==s.baselineEpoch||version!==d.version||d.getText()!==text)throw Error('稿件已改变，请关闭后重新打开写作室。')}
  const jump=async n=>{
   const pos=new v.Position(Math.max(0,Math.min(d.lineCount-1,Number(n)-1||0)),0)
   await w.showTextDocument(d,{viewColumn:ed.viewColumn,selection:new v.Range(pos,pos),preview:false})
  }
  const ask=async raw=>env.runTask(d,async controller=>{
   request=controller
   try{
    require('./studio/privacy.cjs').guard()
    const opts=options(),target=opts.provider==='codex'?'Codex CLI':api.endpoint(opts.apiBaseUrl)
    const items=raw.kind==='zh'?raw.rows.length+' 段英文':'当前段落的中英文和上次确认版本'
    if(raw.probe){
     if(!await confirm('测试模型连接','向 '+require('./studio/privacy.cjs').destination(opts)+' 发送翻译指令与示例，可能计费。\n'+require('./studio/connection.cjs').sample+'\n不会发送当前稿件或术语。','发送示例'))throw Error('已取消发送。')
    }else if(!await confirm('生成写作建议','将发送'+items+'及相关术语至 '+target+'。\n模型 '+env.label(opts)+'，需要再次采纳才会修改编辑区。','发送并生成'))throw Error('已取消发送。')
    fresh()
    return await askModel(raw,opts,ctx.secrets,bundled,controller.signal)
   }finally{request=null}
  })
  panel.onDidDispose(()=>{service.baselines.windows.delete(nonce);service.bindings.windows.delete(nonce);closed=true;panels.delete(panel);request?.abort()})
  view.onDidReceiveMessage(async({seq,req})=>{
   const post=(value,error)=>!closed&&view.postMessage({seq,value,error})
   if(!Number.isSafeInteger(seq)||!req)return
   if(req.action==='close'){panel.dispose();return}
   if(req.action==='cancel'){request?.abort();return post({cancel:true})}
   if(req.action==='projectCount')return post(await require('./studio/project-tools.cjs').readCount(req.id))
   if(acting)return post(null,'请等待当前操作完成。')
   acting=true
   try{
    fresh()
    if(req.action==='boot')return post({page,text})
    if(req.action==='jump'){await jump(req.line);return post({})}
    const saveZip=async name=>{
     const dest=await w.showSaveDialog({title:'导出 ZIP · 使用新文件名',filters:{ZIP:['zip']},defaultUri:v.Uri.file(path.join(path.dirname(main),name))})
     return dest?.scheme==='file'?dest.fsPath:null
    }
    const transaction=env.linkTransaction(d,async(doc,r)=>{
     const stateRow=state.get(doc)
     if(stateRow){
      const parsed=(await documentCore()).parse(doc.getText())
      Object.assign(stateRow,{parsed,refs:r.refs,base:doc.getText(),pending:null})
      await seed(doc,doc.getText(),parsed,r.refs)
     }
    })
    const checkBaseline=()=>{
     fresh()
     if(d.isDirty||s.pending||env.current())throw Error('请先保存当前修改并完成尚未确认的审阅。')
    }
    const result=await service.execute({id:nonce,file,main,text,line,refs,ask,confirm,checkBaseline,...picker,saveZip,overlays:overlay(),info:env.label(options()),provider:options(),openReleases:url=>v.env.openExternal(v.Uri.parse(url)),transaction},req)
    if(result?.origin==='baseline'){
     fresh()
     const parsed=doc.parse(text)
     Object.assign(s,{parsed,base:text,refs:result.refs,pending:null,baselineEpoch:randomBytes(10).toString('hex')})
     await seed(d,text,parsed,result.refs).catch(fail)
     panel.dispose()
     void w.setStatusBarMessage(result.notice,7000)
     return
    }
    if(result?.ok&&req.action==='evidence'&&req.op==='apply'){
     panel.dispose();void w.showInformationMessage('写作室 · '+result.notice);return
    }
    if(result?.opened){panel.dispose();return}
    if(result?.edit==null)return post(result)
    fresh()
    if(env.current())throw Error('请先完成尚未确认的审阅。')
    const edit=new v.WorkspaceEdit(),to=result.edit.replace(/^\uFEFF/,'')
    edit.replace(d.uri,new v.Range(d.positionAt(0),d.positionAt(text.length)),to)
    if(!await ws.applyEdit(edit)||normal(d.getText())!==normal(to))throw Error('编辑区出现新变化，请核对后再试。')
    if(result.refs)s.pending={parsed:doc.parse(d.getText()),refs:result.refs}
    await draft(d,s).catch(fail)
    panel.dispose()
    await jump(line+1)
    void w.setStatusBarMessage('已更新编辑区 · 可撤销，按 Ctrl+S 保存',5000)
   }catch(e){post(null,e.message)}finally{acting=false}
  })
  view.html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src '+view.cspSource+'; script-src \'nonce-'+nonce+'\'"><link rel="stylesheet" href="'+uri('panel.css')+'"></head><body><div id="root"></div><script nonce="'+nonce+'" src="'+uri('panel.js')+'"></script></body></html>'
  return true
 }
 const commands={studio:'scope',fillNotes:'notes',terms:'terms',drafts:'history',projects:'projects',exchange:'exchange',evidence:'evidence',privacy:'privacy'}
 for(const [name,page] of Object.entries(commands))register(name,()=>open(page))
 return {terms,saved,ready:d=>watch(d)?.ready,dispose(){for(const p of panels)p.dispose();for(const e of events)e.dispose();for(const s of state.values())clearTimeout(s.timer);state.clear()}}
}
module.exports={install,askModel,mainFile}
