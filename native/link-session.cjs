'use strict'
// Host-side only. No paths, replacement spans or filesystem commands from the view.
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {TextDecoder}=require('node:util')
const links=require('../core/links.cjs')
const digest=data=>createHash('sha256').update(data).digest('hex')
const isZh=p=>/(?:^chinese|(?:^|[_.-])(?:chinese|zh|cn)|中文稿?)\.tex$/i.test(path.basename(p))
const MAX=4*1024*1024
const key=file=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file)
function problem(code,msg){const e=Error(msg);e.kind=code;return e}
const stale=()=>problem('stale','预演依据已变化。为保留新编辑，本次不写入。请刷新后重新核对。')
const failureMap={stale:'文件或编辑区已变化',review:'预演已失效',locked:'有未保存的修改或只读文件',backup:'未能建立可恢复的加密副本',save:'写入后校验未通过',incomplete:'部分文件已有其他修改，需手动核对',invalid:'文件不适合联动'}
const textOf=e=>failureMap[e?.kind]||({EACCES:'没有写入权限',EPERM:'文件被占用或没有权限',ENOENT:'文件已移动或不存在',ENOSPC:'磁盘空间不足',EROFS:'文件只读'})[e?.code]||'文件操作未完成'
async function read(file){
 if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.tex'||isZh(file))throw problem('invalid','只支持作者选择的英文 TeX 源文件。独立中文稿不会加入联动。')
 const info=await fs.lstat(file)
 if(!info.isFile()||info.isSymbolicLink()||info.nlink>1||info.size>MAX)throw problem('invalid','请使用不超过 4 MiB 的常规 TeX 文件，不处理链接。')
 const buf=await fs.readFile(file)
 let text
 try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf)}catch{throw problem('invalid','文件需要采用 UTF-8 编码。')}
 if(text.includes('\0')||buf.length>MAX)throw problem('invalid','请检查 TeX 文件编码和大小。')
 return {file,name:path.basename(file),text,digest:digest(buf),mode:info.mode,real:key(await fs.realpath(file)),writable:!!(info.mode&0o200)}
}
async function stageFile(dest,bytes,mode=0o600){
 const tmp=path.join(path.dirname(dest),'.tbw-p2-'+randomUUID()+'.tmp')
 const handle=await fs.open(tmp,'wx',mode&0o777)
 try{
  try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
  if(digest(await fs.readFile(tmp))!==digest(bytes))throw problem('save','暂存校验失败，未替换文件。')
  return tmp
 }catch(e){await fs.unlink(tmp).catch(()=>{});throw e}
}
async function replace(before,text,verify){
 const tmp=await stageFile(before.file,text,before.mode)
 try{
  await verify()
  await fs.rename(tmp,before.file)
 }finally{await fs.unlink(tmp).catch(()=>{})}
}
async function snapshotOK(before,check,override){
 const now=await read(before.file)
 if(now.real!==before.real||now.digest!==(override||before.digest))throw stale()
 if(check)await check(now)
 return now
}
const fileInfo=x=>({i:x.i,name:x.name,count:x.count,digest:x.after.slice(0,10)})
class Journal{
 constructor(dir,codec,main){
  this.dir=path.join(dir,digest(key(main)));this.codec=codec
 }
 location(id){
  if(!/^\d{13}-[a-f0-9-]{36}$/.test(id))throw problem('review','没有这一条记录。')
  return path.join(this.dir,id+'.bin')
 }
 async get(id){
  const bytes=await fs.readFile(this.location(id))
  const item=JSON.parse(await this.codec.open(bytes))
  if(!item||item.id!==id||item.v!==1||item.root!==path.basename(this.dir))throw problem('backup','无法验证这次联动记录。')
  return item
 }
 async record(action,status,files=[],detail='',parent){
  await fs.mkdir(this.dir,{recursive:true})
  const when=Date.now(),id=when+'-'+randomUUID()
  const data={v:1,root:path.basename(this.dir),id,when,action,status,files,detail,parent}
  const encoded=JSON.stringify(data)
  const dest=this.location(id)
  const tmp=await stageFile(dest,await this.codec.seal(encoded))
  try{
   if(await this.codec.open(await fs.readFile(tmp))!==encoded)throw problem('backup','加密备份校验失败。')
   await fs.rename(tmp,dest)
  }finally{await fs.unlink(tmp).catch(()=>{})}
  return data
 }
 async list(){
  let names
  try{names=await fs.readdir(this.dir)}catch(e){if(e.code==='ENOENT')return [];throw e}
  const rows=[],status=new Map()
  const sorted=names.filter(x=>/^\d{13}-[a-f0-9-]{36}\.bin$/.test(x)).sort().reverse().slice(0,64)
  for(const name of sorted){
   try{
    const item=await this.get(name.slice(0,-4))
    if(item.parent&&item.action==='state'){status.set(item.parent,{status:item.status,detail:item.detail});continue}
    const state=status.get(item.id)
    rows.push({id:item.id,when:item.when,action:item.action,status:state?.status||item.status,detail:state?.detail||item.detail,files:item.files.map(fileInfo)})
   }catch{rows.push({when:Number(name.slice(0,13)),action:'log',status:'unavailable',files:[],detail:'无法读取这条记录，原有文件仍保留。'})}
  }
  return rows.map(r=>({...r,...status.get(r.id)})).sort((a,b)=>b.when-a.when).slice(0,24)
 }
}
const readOnlyFailure=()=>problem('locked','本次可预演。写入前请先保存相关文稿，确认可写并重新打开联动。')
class LinkSession{
 constructor(opts){
  this.opts=opts;this.uuid=randomUUID();this.focus=opts.focus||1;this.recent=opts.recent||{}
  this.opened=[];this.memory=[];this.last=null;this.busy=false
  if(opts.main)this.journal=new Journal(opts.dir,opts.codec,opts.main)
 }
 async load(files){
  if(files.length>16)throw problem('invalid','每次最多核对 16 个文件，请分组查看。')
  const opened=[]
  if(!files.length&&this.opts.main)throw stale()
  if(!this.opts.main){
   const text=this.opts.draft||''
   opened.push({file:null,name:this.opts.name||'当前文稿',text,digest:digest(text),dirty:true})
  }else for(const file of files){
   const src=await read(file)
   if(opened.some(x=>x.real===src.real))continue
   const draft=await this.opts.buffer?.(src)
   if(draft?.dirty){
    src.dirty=true
    src.text=draft.text??src.text
   }else if(draft&&draft.text!==undefined&&draft.text!==src.text)throw stale()
   if(opened.some(x=>x.name.toLowerCase()===src.name.toLowerCase()))throw problem('invalid','两个文件同名，请分开核对，避免混淆。')
   opened.push(src)
  }
  if(opened.reduce((a,f)=>a+Buffer.byteLength(f.text),0)>16*1024*1024)throw problem('invalid','本轮文稿合计超过 16 MiB，请减少文件。')
  const idx=links.index(opened)
  this.opened=opened;this.idx=idx;this.plan=null;this.last=null;this.revision=randomUUID()
  return this.overview()
 }
 overview(){
  return {...links.summarize(this.idx),untitled:!this.opts.main,revision:this.revision,focus:this.focus,choices:links.choices(this.idx,this.focus,this.recent),hints:this.opts.hints||[],draft:this.opened.some(x=>x.dirty),notice:this.notice||''}
 }
 async history(){
  let records=[]
  try{if(this.journal)records=await this.journal.list()}catch{this.notice='历史暂时无法读取。'}
  return this.memory.concat(records)
 }
 async logError(e,action='preflight'){
  const detail=textOf(e)
  try{if(this.journal){await this.journal.record(action,'failed',[],detail);return}}catch{}
  this.memory.unshift({when:Date.now(),action,status:'failed',detail:detail+'。日志仅保留到关闭面板。',files:[]})
 }
 async verify(){
  for(const f of this.opened){
   if(f.dirty)throw readOnlyFailure()
   await snapshotOK(f,this.opts.check)
  }
 }
 async stage(selected){
  this.last=null
  const rows=links.prepare(this.idx,this.plan,selected)
  const preview=rows.map(row=>({i:row.i,count:row.items.length,from:this.opened[row.i].digest.slice(0,10),to:digest(row.result).slice(0,10)}))
  const draft=this.opened.some(x=>x.dirty)
  if(!draft)await this.verify()
  if(!rows.every(r=>Buffer.byteLength(r.result)<=MAX))throw problem('invalid','修改后文件超过 4 MiB，请缩小选择。')
  const ticket=randomUUID()
  this.last={ticket,rows,action:'write',draft,files:this.opened}
  return {ticket,preview,draft,count:selected.length}
 }
 async stageUndo(id,i){
  this.last=null
  if(!this.journal)throw readOnlyFailure()
  const record=await this.journal.get(id)
  if(!['write','undo'].includes(record.action))throw problem('review','此日志没有可恢复文件。')
  const item=record.files.find(x=>x.i===i)
  if(!item||digest(item.text)!==item.before)throw problem('backup','未找到完整备份。')
  const now=await read(item.file)
  if(now.digest!==item.after||now.real!==item.real)throw problem('stale','此文件已有新修改，或该次联动已撤回。为保护新内容，未覆盖文件。')
  await this.opts.check?.(now)
  const ticket=randomUUID()
  const items=item.items.map(v=>({...v,value:v.next,next:v.value}))
  this.last={ticket,action:'undo',rows:[{i:0,result:item.text,items}],files:[now]}
  return {ticket,name:item.name,items,preview:[{i:0,count:items.length,from:item.after.slice(0,10),to:item.before.slice(0,10)}]}
 }
 async apply(ticket){
  const plan=this.last
  this.last=null
  if(!plan||!ticket||ticket!==plan.ticket)throw problem('review','请重新勾选并预演，本次没有可用的确认记录。')
  if(plan.draft||!this.journal)throw readOnlyFailure()
  const {action,rows,files}=plan
  const changes=rows.map(row=>{
   const {file,name,real,text,digest:before}=files[row.i]
   return {file,name,real,text,before,after:digest(row.result),i:row.i,count:row.items.length,items:row.items}
  })
  const checkAll=async written=>{
   for(const [i,file] of files.entries()){
    const ready=await snapshotOK(file,this.opts.check,written.get(i))
    if(changes.some(x=>x.i===i)&&!ready.writable)throw readOnlyFailure()
   }
  }
  const done=[],written=new Map()
  await checkAll(written)
  if(this.opts.confirm&&!await this.opts.confirm({action,changes:changes.map(fileInfo)}))return {cancel:true}
  await checkAll(written)
  let rec
  try{rec=await this.journal.record(action,'prepared',changes)}catch{throw problem('backup','本机加密备份不可用，未写入。你仍可手动编辑正文。')}
  const finalize=async(status,detail='')=>{
   try{await this.journal.record('state',status,[],detail,rec.id)}catch{this.notice='已备份，日志状态未能更新。请核对文件。'}
  }
  const write=this.opts.write||replace
  try{
   for(const row of rows){
    const src=files[row.i],after=digest(row.result)
    const verify=async()=>checkAll(written)
    await verify()
    try{await write(src,row.result,verify)}
    catch(e){
     const disk=await read(src.file).catch(()=>null)
     if(disk?.digest===after)done.push({row,src,after})
     throw e
    }
    done.push({row,src,after})
    const now=await read(src.file)
    if(now.digest!==after||now.real!==src.real)throw problem('save','联动后的磁盘内容与预演不同。')
    written.set(row.i,after)
   }
   await checkAll(written)
  }catch(e){
   let failed=0
   for(const {src,after} of [...done].reverse()){
    try{
     const now=await snapshotOK(src,this.opts.check,after)
     await write(now,src.text,()=>snapshotOK(now,this.opts.check))
     if((await read(src.file)).digest!==src.digest)throw stale()
    }catch{failed++}
   }
   const status=failed?'partial':done.length?'reverted':'failed'
   await finalize(status,textOf(e))
   if(failed)throw problem('incomplete','部分文件又有新修改，未强制覆盖。请在联动记录中逐个核对。')
   throw problem(e.kind||'save',textOf(e)+'。'+(done.length?'本次已写入的文件已恢复。':'未写入任何文件。'))
  }
  await finalize('ok')
  try{await this.opts.refresh?.(done.map(x=>({file:x.src.file,before:x.src.text,after:x.row.result,items:x.row.items})),action)}
  catch{this.notice='文件写入和校验已完成。编辑器历史未同步，请重新打开文稿后核对。'}
  this.plan=null;this.idx=null;this.recent={};this.opts.hints=[]
  return {ok:true,id:rec.id,action,changed:changes.map(fileInfo),notice:this.notice||''}
 }
 async handle(m){
  if(!m||typeof m!=='object'||this.busy)throw Error('请等待当前操作完成。')
  this.busy=true
  try{
   const files=this.opened.map(x=>x.file).filter(Boolean)
   switch(m.op){
    case 'init':return await this.load(this.opts.main?[this.opts.main]:[])
    case 'history':return await this.history()
    case 'undo':return await this.stageUndo(m.id,m.i)
    case 'apply':return await this.apply(m.ticket)
    case 'refresh':return await this.load(files)
    case 'add':{
     if(!this.opts.main)throw readOnlyFailure()
     const paths=await this.opts.choose()
     return paths?.length?await this.load(files.concat(paths)):null
    }
    case 'remove':{
     if(!Number.isInteger(m.i)||m.i<=0||m.i>=files.length)throw stale()
     return await this.load(files.filter((_,i)=>m.i!==i))
    }
    case 'jump':{
     if(!this.idx||m.revision!==this.revision||!Number.isInteger(m.file)||!this.idx.lines.some(x=>x.f===m.file&&x.line===m.line))throw stale()
     const entry=this.opened[m.file]
     if(entry.file&&!entry.dirty)await snapshotOK(entry,this.opts.check)
     return this.opts.jump?.(entry,m.line)
    }
   }
   if(!this.idx||m.revision!==this.revision)throw stale()
   if(m.op==='query'){
    this.plan=null;this.last=null
    const pref=links.choices(this.idx,this.focus,this.recent).find(b=>b.key===m.choice&&b.from===m.from)
    const options={focus:this.focus,from:m.from,to:m.to||'',manual:!pref?.to,recent:!!pref?.to,at:pref?.at}
    const plan=links.match(this.idx,options)
    this.plan=plan
    return plan
   }
   if(m.op==='stage')return await this.stage(m.selected)
   throw problem('review','请重新打开联动。')
  }catch(e){
   if(['apply','stage','undo'].includes(m.op))await this.logError(e,m.op==='undo'?'undo-check':'preflight')
   if(e.kind||!e.code)throw e
   throw Error(textOf(e)+'。请检查文稿和记录。')
  }finally{this.busy=false}
 }
}
module.exports={LinkSession,Journal,read,digest,replace,problem,stale}
