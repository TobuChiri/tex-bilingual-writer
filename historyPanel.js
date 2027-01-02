'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const {createHash,randomUUID}=require('node:crypto')
const {parse}=require('./core')
const MiB=1024*1024
const digest=b=>createHash('sha256').update(b).digest('hex')
const key=dir=>process.platform==='win32'?path.resolve(dir).toLowerCase():path.resolve(dir)
const localName=n=>typeof n==='string'&&n.length<520&&n.split('/').every(t=>t&&!t.startsWith('.')&&!/[\\:*?"<>|\0-\x1f]/.test(t)&&!/[ .]$/.test(t))
const privateName=n=>/(?:^|[./ _-])(?:api[ _-]?key|credentials?|password|secrets?|token|auth|private[ _-]?key)(?:$|[./ _-])/i.test(n)
const sensitive=s=>/-----BEGIN [^\n]*PRIVATE KEY-----|(?:api[_ -]?key|access[_ -]?token|password|secret)["']?\s*[:=]\s*["']?[^\s"']{6,}|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{16,}|\bBearer\s+[\w.-]{12,}|\b(?:https?|ftp):\/\/[^\s/]+:[^\s/]+@/i.test(s)
const src=n=>/\.(?:tex|bib|cls|sty|bst)$/i.test(n)
const graphics=['pdf','png','jpg','jpeg','eps','svg']
const defaults={input:'tex',include:'tex',subfile:'tex',bibliography:'bib',addbibresource:'bib',bibliographystyle:'bst',documentclass:'cls',usepackage:'sty',RequirePackage:'sty'}
const roots=['main.tex','chinese.tex']
const categories=['正文','实验','引用','图表','其他']
const stamp=t=>new Date(t).toLocaleString()
const short=s=>s.replace(/\s+/g,' ').slice(0,105)
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Never walk the project tree. Follow only literal TeX references in this paper,
// refusing symbolic links, hidden paths, absolute paths, and parent traversal.
async function regular(dir,name){
 if(!localName(name)||privateName(name))return
 let target=dir,info
 for(const part of name.split('/')){
  target=path.join(target,part)
  try{info=await fs.lstat(target)}catch(e){if(['ENOENT','ENOTDIR'].includes(e.code))return;throw e}
  if(info.isSymbolicLink())return
 }
 if(info.isFile()&&info.nlink===1)return {target,info}
}
function dependencies(text,images,graphicDirs){
 const raw=text.replace(/(?<!\\)(?:\\\\)*%.*/g,'')
 for(const m of raw.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]*\})+\s*)\}/g)){
  for(const f of m[1].matchAll(/\{([^{}]+)\}/g))if(graphicDirs.size<30)graphicDirs.add(f[1].replace(/\/?$/,'/'))
 }
 const refs=[]
 for(const m of raw.matchAll(/\\(input|include|subfile|documentclass|usepackage|RequirePackage|bibliography|bibliographystyle|addbibresource|includegraphics)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}/g)){
  const cmd=m[1],image=cmd==='includegraphics'
  if(image&&!images)continue
  for(const word of m[2].split(',')){
   const file=word.trim().replace(/^"(.+)"$/,'$1').replace(/^(\.\/)+/,'')
   const suffix=image?graphics:[defaults[cmd]]
   const names=suffix.some(ext=>file.toLowerCase().endsWith('.'+ext))?[file]:suffix.map(ext=>file+'.'+ext)
   const dirs=image?['',...graphicDirs]:['']
   refs.push({file,image,options:dirs.flatMap(d=>names.map(n=>(d+n).replace(/^(\.\/)+/,''))),
    optional:['sty','cls','bst'].includes(defaults[cmd])})
   if(refs.length>=1500)return refs
  }
 }
 return refs
}
async function recordedImages(dir,dirs,entries){
 const {recorded}=require('./submission')
 const names=new Set()
 for(const root of entries){
  for(const out of dirs){
   const file=await regular(dir,out+root.replace(/\.tex$/i,'.fls'))
   if(!file||file.info.size>8*MiB)continue
   for(const name of recorded(await fs.readFile(file.target,'utf8'),dir)){
    if(names.size>=1500)break
    if(/\.(?:pdf|png|jpe?g)$/i.test(name)&&localName(name))names.add(name)
   }
   break
  }
 }
 return names
}
function projectEntries(entry){
 if(!entry||roots.includes(entry))return roots
 if(!localName(entry)||entry.includes('/')||!/\.tex$/i.test(entry)||privateName(entry))throw Error('主稿名无法用于本地快照。')
 return [entry]
}
// A root hint alone never authorizes collecting a different paper.
// Restrict project lookup to a trusted workspace and verify actual inclusion.
async function snapshotScope(file,text,workspace){
 const dir=path.dirname(file),entry=path.basename(file)
 const local={dir,entry,name:entry}
 if(roots.includes(entry))return local
 const project=require('./native/project.cjs')
 const hint=project.hintOf(text)
 if(!hint&&project.hasMain(text))return local
 const boundary=workspace||dir
 if(!project.relative(boundary,file))return local
 let folder=dir
 for(let depth=0;depth<9;depth++){
  const main=path.resolve(folder,hint||'main.tex'),base=path.dirname(main)
  const rel=project.relative(boundary,main),name=project.relative(base,file)
  if(!rel||!name||project.same(file,main))break
  if(await regular(boundary,rel)){
   try{
    const graph=await project.graph(main)
    if(graph.sources.has(project.key(file))&&project.hasMain(graph.root.text))return {dir:base,entry:path.basename(main),name}
   }catch{}
  }
  if(hint||project.same(folder,boundary)||path.dirname(folder)===folder)break
  folder=path.dirname(folder)
 }
 return local
}
async function capture(dir,{named=false,pdfDirs=[],recordDirs=['preview-vscode/',''],entry}={}){
 const entries=projectEntries(entry)
 const files=[],issues=new Set(),seen=new Set(),graphicDirs=new Set()
 const queue=entries.map(n=>({file:n,options:[n],optional:true}))
 if(named)for(const f of entries)queue.push({file:f.replace(/\.tex$/i,'.pdf'),options:pdfDirs.map(p=>p+f.replace(/\.tex$/i,'.pdf')),optional:true,compiled:true,source:f})
 let size=0,checks=0,records
 for(let i=0;i<queue.length;i++){
  const ref=queue[i]
  if(files.length>=256||checks>1500||queue.length>3000){issues.add('依赖过多，已达到快照扫描上限');break}
  if(ref.compiled&&!files.some(f=>f.name===ref.source))continue
  if(ref.image&&/#\d/.test(ref.file)){
   if((ref.file.match(/#\d/g)||[]).length>3){issues.add('图片路径参数过多，请单独备份');continue}
   const {matchesPattern}=require('./submission')
   records??=await recordedImages(dir,recordDirs,entries)
   const used=[...records].filter(file=>ref.options.some(p=>matchesPattern(p,file)))
   if(!used.length)issues.add(short(ref.file)+' 缺少对应的编译记录，请先编译')
   for(const file of used)queue.push({file,options:[file]})
   continue
  }
  if(!ref.options.length)continue
  let existing,found
  for(const n of ref.options){
   if(++checks>1500)break
   if(seen.has(n)){found=true;break}
   const file=await regular(dir,n)
   if(file){existing={...file,n};break}
  }
  if(found)continue
  if(!existing){
   if(!ref.optional||ref.compiled)issues.add(short(ref.file)+' 未找到或不在允许的路径内')
   continue
  }
  const {n,target,info}=existing
  seen.add(n)
  const text=src(n)
  if(info.size>(text?4:64)*MiB||size+info.size>(named?256:16)*MiB){issues.add(n+' 超过快照大小限制');continue}
  const data=await fs.readFile(target)
  if(text){
   let body
   try{body=new TextDecoder('utf-8',{fatal:true}).decode(data)}
   catch{issues.add(n+' 并非 UTF-8 源文件，已跳过');continue}
   if(body.includes('\0')||sensitive(body)){issues.add(n+' 可能含凭据或二进制内容，已跳过');continue}
   if(/\.tex$/i.test(n))queue.push(...dependencies(body,named,graphicDirs))
  }
  files.push({name:n,hash:digest(data),bytes:data.length,data,compiled:!!ref.compiled})
  size+=data.length
 }
 if(!files.some(f=>entries.includes(f.name)))throw Error('未找到可备份的主稿，请检查文件是否已保存、超限或包含凭据。')
 return {files,issues:[...issues]}
}

function autoPlan(records,snapshot,interval,limit){
 const auto=records.filter(x=>!x.label)
 const prev=auto[0]
 if(prev&&JSON.stringify(prev.files)===JSON.stringify(snapshot.files))return records
 // A baseline is immutable until it ages out. Coalesce subsequent saves in a fixed time window.
 const omit=new Set()
 if(prev&&!prev.initial&&records[0]===prev&&snapshot.time-prev.started<interval){
  snapshot.started=prev.started
  omit.add(prev)
 }
 let bytes=0,n=0
 const included=new Set()
 return [snapshot,...records].filter(r=>{
  if(r.label)return true
  if(omit.has(r)||++n>limit)return false
  for(const f of r.files)if(!included.has(f.hash)){bytes+=f.bytes;included.add(f.hash)}
  return bytes<=64*MiB
 })
}
async function atomic(file,data){
 const tmp=file+'.'+randomUUID()+'.tmp'
 try{await fs.writeFile(tmp,data,{flag:'wx',mode:0o600});await fs.rename(tmp,file)}
 finally{await fs.unlink(tmp).catch(()=>{})}
}
function repository(home,dir,entry){
 const identity=projectEntries(entry)===roots?dir:path.join(dir,entry)
 const base=path.join(home,'papers',digest(key(identity))),index=path.join(base,'index.json')
 function blob(f){
  if(!/^[a-f0-9]{64}$/.test(f.hash)||!localName(f.name))throw Error('快照索引异常。')
  return path.join(base,f.hash+(/\.pdf$/i.test(f.name)?'.pdf':'.bin'))
 }
 async function read(f){
  const data=await fs.readFile(blob(f))
  if(digest(data)!==f.hash)throw Error('快照校验失败，已中止操作。')
  return data
 }
 async function state(){
  try{
   const data=JSON.parse(await fs.readFile(index,'utf8'))
   if(!Array.isArray(data.history)||!Array.isArray(data.tasks))throw Error('本地历史索引损坏，未写入新记录。')
   return data
  }catch(e){
   if(e.code==='ENOENT')return {history:[],tasks:[]}
   throw e
  }
 }
 // Multiple VS Code windows may share the same local archive.
 async function update(fn){
  await fs.mkdir(base,{recursive:true,mode:0o700})
  const lock=path.join(base,'index.lock')
  let handle
  for(let i=0;i<100&&!handle;i++){
   try{handle=await fs.open(lock,'wx',0o600)}
   catch(e){
    if(e.code!=='EEXIST')throw e
    if(i===0){
     const old=await fs.stat(lock).catch(()=>null)
     if(old&&Date.now()-old.mtimeMs>600000)await fs.unlink(lock).catch(()=>{})
    }
    await pause(50)
   }
  }
  if(!handle)throw Error('历史存储正忙，请稍后重试。')
  try{
   const data=await state(),previous=data.history
   const result=await fn(data)
   if(result===false)return false
   await atomic(index,JSON.stringify(data))
   if(previous!==data.history){
    const active=new Set(data.history.flatMap(r=>r.files.map(blob)))
    for(const f of new Set(previous.flatMap(r=>r.files.map(blob))))if(!active.has(f))await fs.unlink(f).catch(()=>{})
   }
   return result
  }finally{await handle.close();await fs.unlink(lock)}
 }
 async function save({label='',pdfDirs=[],recordDirs,interval=5,limit=60,initial=false,protect}={}){
  return update(async data=>{
   if(initial&&data.history.length)return false
   // A restore checkpoint is pinned like a named snapshot but only needs
   // source dependencies. Never proceed with a partial/mismatched target.
   const snapshot=await capture(dir,{named:!!label&&!protect,pdfDirs,recordDirs,entry})
   if(protect){
    const file=snapshot.files.find(f=>f.name===protect.name)
    if(!file)throw Error('未能备份当前文件，已取消恢复。请检查依赖、文件大小和凭据提示。')
    if(file.data.toString('utf8').replace(/^\uFEFF/,'')!==protect.before)
     throw Error('磁盘稿与编辑器不一致，已取消恢复。请先核对当前文件。')
   }
   const time=Date.now()
   const r={id:randomUUID(),time,started:time,initial,label,issues:snapshot.issues,
    files:snapshot.files.map(({data,...f})=>f)}
   const next=label?[r,...data.history]:autoPlan(data.history,r,60000*interval,Math.max(10,Math.min(500,limit)))
   if(next===data.history)return false
   for(const f of snapshot.files){
    const file=blob(f)
    const existing=await fs.stat(file).catch(()=>null)
    if(existing?.size!==f.bytes||digest(await fs.readFile(file))!==f.hash)await atomic(file,f.data)
   }
   data.history=next
   return r
  })
 }
 async function exportCopy(folder,r){
  const target=path.join(folder,'tex-'+new Date(r.time).toISOString().replace(/[.:]/g,'-')+'-'+randomUUID().slice(0,6))
  await fs.mkdir(target,{mode:0o700})
  for(const f of r.files){
   const content=await read(f)
   const output=path.join(target,f.name)
   await fs.mkdir(path.dirname(output),{recursive:true,mode:0o700})
   await fs.writeFile(output,content,{flag:'wx',mode:0o600})
  }
  return target
 }
 return {base,state,save,read,blob,exportCopy,update}
}

function locate(text,t){
 const lines=text.split(/\r?\n/),near=Math.min(lines.length-1,t.line)
 const choices=[]
 for(let i=0;i<lines.length;i++)if(t.anchor&&lines[i].includes(t.anchor))choices.push(i)
 choices.sort((a,b)=>Math.abs(a-t.line)-Math.abs(b-t.line))
 return {line:choices[0]??near,exact:choices.length===1}
}
function selectedBlock(text,line){
 return parse(text).find(b=>b.start<=line&&b.line>=line)
}
function install({v,ctx,register,config,rootOf,output,prefix}){
 const w=v.window,ws=v.workspace,cmd=v.commands
 const subs=[],appending=new Map(),pending=new Map(),views=new Map()
 const scheme=ctx.extension.id.replace(/\./g,'-').toLowerCase()+'-history'
 const repo=d=>repository(ctx.globalStorageUri.fsPath,path.dirname(d.fileName))
 const snapshotFor=async d=>{
  const scope=await snapshotScope(d.fileName,d.getText(),ws.getWorkspaceFolder?.(d.uri)?.uri.fsPath)
  return {...scope,store:repository(ctx.globalStorageUri.fsPath,scope.dir,scope.entry)}
 }
 const info=s=>w.setStatusBarMessage('TeX · '+s,5500)
 const report=e=>output.appendLine('本地历史 · '+e.message)
 let closed=false
 const supported=d=>!!rootOf(d)&&ws.isTrusted&&d.uri.scheme==='file'
 function active(){
  const ed=w.activeTextEditor
  if(!supported(ed?.document))throw Error('请先在左侧选中本地论文主稿或对照表。')
  return ed
 }
 const pick=(title,items)=>w.showQuickPick(items,{title,matchOnDescription:true,matchOnDetail:true})
 const clean=(s='')=>s.trim().slice(0,1000)
 const input=async(title,value='')=>clean(await w.showInputBox({title,value,ignoreFocusOut:true,
  validateInput:s=>sensitive(s)?'请勿在版本标签或批注中存放凭据。':s.length>1000?'请精简至 1000 字以内。':undefined}))
 function auto(d,initial){
  if(!supported(d)||!config(d).get('autoHistory',true))return
  void snapshotFor(d).then(({store})=>append(d,initial,store)).catch(report)
 }
 function append(d,initial,store){
  const last=appending.get(store.base)||Promise.resolve()
  const run=last.then(async()=>{
   if(closed||!supported(d)||!config(d).get('autoHistory',true))return
   const item=await store.save({initial,interval:config(d).get('historyInterval',5),limit:config(d).get('historyLimit',60)})
   if(item?.issues?.length)report(Error(item.issues.join('、')))
  }).catch(e=>{report(e);info('本地备份失败，请查看写作助手输出')})
  appending.set(store.base,run)
  void run.then(()=>{if(appending.get(store.base)===run)appending.delete(store.base)})
 }
 function pdfDirectories(d,folder){
  const out=ws.getConfiguration('latex-workshop',d.uri).get('latex.outDir','%DIR%').replaceAll('%DIR%',()=>folder)
  const rel=path.relative(folder,path.resolve(folder,out)).split(path.sep).join('/')
  return [...new Set([rel?rel+'/':'','preview-vscode/',''])]
 }
 async function snapshot(){
  const d=active().document
  const label=await input('给当前论文版本命名，例如「送审前」')
  if(!label)return
  const choice=await pick('备份磁盘上已保存的稿件和本地依赖',['包含现有 PDF（不会重新编译）','仅源文件与插图'])
  if(!choice)return
  const {dir,store}=await snapshotFor(d)
  if(ws.textDocuments.some(x=>x.isDirty&&x.uri.scheme==='file'&&src(x.fileName)&&localName(path.relative(dir,x.fileName).split(path.sep).join('/'))))
   throw Error('当前论文有未保存的修改，请先保存后再建立命名快照。')
  const recordDirs=pdfDirectories(d,dir)
  const r=await store.save({label,recordDirs,pdfDirs:choice.startsWith('包含')?recordDirs:[]})
  info('已备份「'+label+'」，共 '+r.files.length+' 个文件')
  if(r.issues.length){
   output.appendLine('快照未收录 · '+r.issues.join('、'))
   await w.showWarningMessage('已建立部分快照，有 '+r.issues.length+' 项未收录。'+r.issues.slice(0,3).join('、'))
  }
 }
 // Read-only historical documents must never trigger synchronization or be saved over real drafts.
 subs.push(ws.registerTextDocumentContentProvider(scheme,{provideTextDocumentContent:uri=>views.get(uri.toString())||''}))
 subs.push(ws.onDidCloseTextDocument(d=>{if(d.uri.scheme===scheme)views.delete(d.uri.toString())}))
 function readonly(name,text){
  const uri=v.Uri.from({scheme,path:'/'+randomUUID()+'/'+name})
  views.set(uri.toString(),text)
  return uri
 }
 const textOf=async(store,f)=>(await store.read(f)).toString('utf8').replace(/^\uFEFF/,'')
 function versionItems(list){
  return list.map(item=>({label:item.label?'$(star-full) '+item.label:item.initial?'$(history) 首次记录':'$(history) 自动备份',
   description:stamp(item.time),detail:item.files.length+' 个文件'+(item.issues.length?' · '+item.issues.length+' 项未收录':''),item}))
 }
 async function restore(d,stored,paragraph,scope){
  if(w.activeTextEditor?.document!==d)throw Error('稿件已切换，请重新选择版本。')
  if(d.isDirty)throw Error('当前文件有未保存的修改，请先保存后再恢复。')
  const before=d.getText(),version=d.version
  let range=new v.Range(d.positionAt(0),d.positionAt(before.length)),replacement=stored
  if(paragraph){
   const target=selectedBlock(before,w.activeTextEditor.selection.active.line)
   if(!target)throw Error('请先将光标放在要恢复的中文对照组或对应英文段落中。')
   const blocks=parse(stored),picked=await pick('选择历史段落，替换当前第 '+(target.start+1)+'–'+(target.line+1)+' 行',
    blocks.map(b=>({label:short(b.note),description:'第 '+(b.line+1)+' 行',detail:short(b.en),b})))
   if(!picked)return
   range=new v.Range(d.lineAt(target.start).range.start,d.lineAt(target.line).range.end)
   replacement=stored.split(/\r?\n/).slice(picked.b.start,picked.b.line+1).join('\n')
  }
  const eol=d.eol===v.EndOfLine.CRLF?'\r\n':'\n'
  replacement=replacement.replace(/\r?\n/g,eol)
  const check=()=>{if(d.isClosed||d.isDirty||d.version!==version)throw Error('原稿已变化，请重新选择版本。')}
  check()
  if(d.getText(range)===replacement)return info('所选内容与当前稿相同')
  const proposed=before.slice(0,d.offsetAt(range.start))+replacement+before.slice(d.offsetAt(range.end))
  const {name,dir,store}=scope
  await cmd.executeCommand('vscode.diff',d.uri,readonly(name,proposed),'恢复预览 · '+name,{preview:true})
  const yes='应用到编辑器'
  if(await w.showWarningMessage('右侧为候选稿。确认后将先建立「恢复前」源码快照，再修改 '+name+'。开启自动保存时可能立即保存。',yes,'取消')!==yes)return
  const ed=await w.showTextDocument(d,{preview:false})
  check()
  const latest=await snapshotFor(d)
  if(latest.store.base!==store.base||latest.name!==name)throw Error('工程主稿已改变，请重新选择版本。')
  check()
  const checkpoint=await store.save({label:'恢复前 · '+name,protect:{name,before}})
  const entry=checkpoint.files.find(f=>f.name===name)
  await store.read(entry)
  const current=await regular(dir,name)
  if(!current||current.info.size!==entry.bytes||digest(await fs.readFile(current.target))!==entry.hash)
   throw Error('备份期间磁盘稿已变化，已取消恢复。')
  check()
  if(ed.document!==d||w.activeTextEditor?.document!==d)throw Error('稿件已切换，已取消恢复。')
  if(!await ed.edit(b=>b.replace(range,replacement)))throw Error('编辑器拒绝写入，原稿未替换。')
  info('已应用历史内容，可使用撤销恢复修改前的正文')
 }
 async function history(){
  const d=active().document,scope=await snapshotFor(d),{name,store,dir}=scope
  await appending.get(store.base)
  const list=(await store.state()).history
  const pickVersion=await pick('论文历史 · '+path.basename(dir),
   [{label:'$(add) 建立命名快照',create:true},...versionItems(list)])
  if(!pickVersion)return
  if(pickVersion.create)return snapshot()
  const r=pickVersion.item,f=r.files.find(f=>f.name===name),pdfs=r.files.filter(f=>f.compiled)
  const diff='与当前文件对比',compare='对比两个历史版本',file='恢复当前文件…',paragraph='恢复当前对照段落…'
  const open='查看快照中的源文件',pdf='定位快照 PDF',extract='导出快照到新文件夹',rename='添加或修改标签',details='查看文件清单'
  const action=await pick((r.label||'自动备份')+' · '+stamp(r.time),[...(f?[diff,compare,file,...(parse(d.getText()).length?[paragraph]:[])]:[]),
   open,...(pdfs.length?[pdf]:[]),extract,rename,details])
  if(!action)return
  if(action===diff||action===compare){
   let to=d.uri,title=stamp(r.time)+' → 当前稿'
   if(action===compare){
    const available=list.filter(x=>x.id!==r.id&&x.files.some(g=>g.name===name))
    if(!available.length)return info('暂时没有第二个版本')
    const other=(await pick('选择右侧历史版本',versionItems(available)))?.item
    if(!other)return
    to=readonly(name,await textOf(store,other.files.find(g=>g.name===name)))
    title=stamp(r.time)+' → '+stamp(other.time)
   }
   return cmd.executeCommand('vscode.diff',readonly(name,await textOf(store,f)),to,name+' · '+title,{preview:false})
  }
  if(action===file||action===paragraph)return restore(d,await textOf(store,f),action===paragraph,scope)
  if(action===rename){
   const value=await input('添加标签后此记录会长期保留，文件范围不变',r.label)
   if(value)await store.update(s=>{
    const item=s.history.find(h=>h.id===r.id)
    if(!item)throw Error('此版本已过期，请重新打开历史。')
    item.label=value
   })
  }
  if(action===open||action===pdf){
   const choices=action===open?r.files.filter(f=>src(f.name)):pdfs
   const choice=await pick('选择文件',choices.map(x=>({label:x.name,f:x})))
   if(!choice)return
   if(action===open)return w.showTextDocument(readonly(choice.label,await textOf(store,choice.f)),{preview:false})
   await store.read(choice.f)
   return cmd.executeCommand('revealFileInOS',v.Uri.file(store.blob(choice.f)))
  }
  if(action===extract){
   const target=(await w.showOpenDialog({title:'选择导出目录，将新建子目录',canSelectFiles:false,canSelectFolders:true,canSelectMany:false}))?.[0]
   if(target?.scheme!=='file')return
   const created=await store.exportCopy(target.fsPath,r)
   return cmd.executeCommand('revealFileInOS',v.Uri.file(created))
  }
  if(action===details){
   output.appendLine('本地快照 · '+stamp(r.time)+' · '+(r.label||'自动备份'))
   for(const x of r.files)output.appendLine(x.name+' · '+x.bytes+' B')
   for(const msg of r.issues)output.appendLine('未收录 · '+msg)
   output.show(true)
  }
 }

 const hints=w.createTextEditorDecorationType({after:{color:new v.ThemeColor('editorCodeLens.foreground'),fontStyle:'italic',margin:'0 0 0 2em'}})
 subs.push(hints)
 async function decorate(ed){
  if(!supported(ed?.document)||closed)return
  const d=ed.document,lines=new Map()
  if(config(d).get('showTaskHints',true)){
   const tasks=(await repo(d).state()).tasks.filter(t=>!t.done&&t.file===path.basename(d.fileName))
   if(tasks.length){
    const body=d.getText()
    for(const t of tasks){
     const p=locate(body,t),at=lines.get(p.line)||[]
     at.push((p.exact?'':'约 ')+'['+t.kind+'] '+short(t.text))
     lines.set(p.line,at)
    }
   }
  }
  if(!closed&&w.visibleTextEditors.includes(ed)){
   ed.setDecorations(hints,[...lines].map(([line,entries])=>({
    range:d.lineAt(line).range,hoverMessage:new v.MarkdownString().appendText(entries.join('\n')),
    renderOptions:{after:{contentText:'◇ '+entries.length+' 条待办 · '+entries[0].slice(0,36)}}
   })))
  }
 }
 function refresh(){
  for(const ed of w.visibleTextEditors)void decorate(ed).catch(report)
 }
 function anchor(ed){
  const d=ed.document,line=ed.selection.start.line
  const context=d.lineAt(line).text
  const raw=ed.selection.isEmpty?context:d.getText(ed.selection).split(/\r?\n/,1)[0]
  if(sensitive(context))throw Error('该行可能含有凭据，未记录批注。')
  return {line,anchor:(raw.trim()||context.trim()).slice(0,150),file:path.basename(d.fileName)}
 }
 async function comment(){
  const ed=active(),meta=anchor(ed),store=repo(ed.document)
  const kind=await pick('选择待办类别',categories)
  if(!kind)return
  const text=await input('添加批注 · '+meta.file+' 第 '+(meta.line+1)+' 行')
  if(!text)return
  await store.update(s=>s.tasks.unshift({...meta,kind,text,id:randomUUID(),done:false,time:Date.now(),replies:[]}))
  refresh();info('已添加本地批注')
 }
 async function tasks(){
  const ed=active(),store=repo(ed.document)
  const items=(await store.state()).tasks
  if(!items.length)return info('暂无批注。在正文中选择文字后运行「添加批注」')
  const open=items.filter(t=>!t.done)
  const list=[]
  for(const group of [...categories,'已解决']){
   const subset=group==='已解决'?items.filter(t=>t.done):open.filter(t=>t.kind===group)
   if(!subset.length)continue
   list.push({label:group+' · '+subset.length,kind:v.QuickPickItemKind.Separator})
   for(const t of subset)list.push({label:short(t.text),description:t.file+' · 原第 '+(t.line+1)+' 行 · '+t.replies.length+' 条回复',
    detail:short(t.anchor),t})
  }
  const t=(await pick('批注与待办 · '+open.length+' 条未完成',list))?.t
  if(!t)return
  const go='定位正文',reply='添加回复',toggle=t.done?'重新打开':'标记解决',edit='编辑批注',move='重新关联到当前选区',change='修改类别',show='查看完整讨论'
  const revise='用批注修改英文段落'
  const action=await pick(short(t.text),[go,...(prefix&&/^(main|comparison)\.tex$/.test(t.file)?[revise]:[]),toggle,show,reply,edit,move,change])
  if(!action)return
  if(action===go||action===revise){
   const record=await regular(path.dirname(ed.document.fileName),t.file)
   if(!record||!src(t.file))throw Error('批注关联文件不可用，可将批注重新关联到新的选区。')
   const doc=await ws.openTextDocument(v.Uri.file(record.target))
   const editor=await w.showTextDocument(doc,{preview:false})
   const hit=locate(doc.getText(),t)
   const line=doc.lineAt(hit.line),i=line.text.indexOf(t.anchor)
   const range=i>=0&&t.anchor?new v.Range(hit.line,i,hit.line,i+t.anchor.length):line.range
   editor.selection=new v.Selection(range.start,range.end)
   editor.revealRange(range,v.TextEditorRevealType.InCenterIfOutsideViewport)
   if(action===revise&&hit.exact&&i>=0){
    editor.selection=new v.Selection(line.range.start,line.range.end)
    return cmd.executeCommand(prefix+'.editEnglish',{comment:t.text})
   }
   if(!hit.exact)info('正文已变化或存在重复内容，当前为近似位置')
   return
  }
  if(action===show){
   output.appendLine('['+t.kind+'] '+stamp(t.time)+' · '+t.file+' · '+t.text)
   for(const x of t.replies)output.appendLine(stamp(x.time)+' · '+x.text)
   output.show(true);return
  }
  const text=action===edit?await input('修改批注',t.text):action===reply?await input('添加回复'):action===change?await pick('修改类别',categories):''
  if([edit,reply,change].includes(action)&&!text)return
  const meta=action===move?anchor(ed):null
  await store.update(s=>{
   const current=s.tasks.find(x=>x.id===t.id)
   if(!current||JSON.stringify(current)!==JSON.stringify(t))throw Error('此批注已在其他窗口变化，请重新打开。')
   if(action===toggle)current.done=!current.done
   if(action===edit)current.text=text
   if(action===change)current.kind=text
   if(action===reply)current.replies.push({text,time:Date.now()})
   if(meta)Object.assign(current,meta)
  })
  refresh();info('已更新批注')
 }
 register('snapshot',snapshot)
 register('history',history)
 register('comment',comment)
 register('tasks',tasks)
 subs.push(ws.onDidOpenTextDocument(d=>auto(d,true)))
 subs.push(ws.onDidSaveTextDocument(d=>{
  if(supported(d))return auto(d,false)
  if(d.uri.scheme!=='file'||!src(d.fileName))return
  // A saved bibliography or included chapter can change the open paper while its root stays clean.
  const root=ws.textDocuments.find(doc=>supported(doc)&&localName(path.relative(path.dirname(doc.fileName),d.fileName).split(path.sep).join('/')))
  if(root)auto(root,false)
 }))
 subs.push(w.onDidChangeVisibleTextEditors(refresh))
 subs.push(ws.onDidChangeConfiguration(refresh))
 subs.push(ws.onDidChangeTextDocument(e=>{
  const d=e.document
  if(!supported(d)||!e.contentChanges.length)return
  clearTimeout(pending.get(d))
  pending.set(d,setTimeout(()=>{
   pending.delete(d)
   for(const ed of w.visibleTextEditors)if(ed.document===d)void decorate(ed).catch(report)
  },450))
 }))
 for(const ed of w.visibleTextEditors)auto(ed.document,true)
 refresh()
 return {
  async countTasks(d){return (await repo(d).state()).tasks.filter(t=>!t.done).length},
  dispose(){closed=true;for(const timer of pending.values())clearTimeout(timer);for(const sub of subs)sub.dispose();views.clear()}
 }
}
module.exports={install,repository,capture,snapshotScope,locate,selectedBlock,autoPlan}
