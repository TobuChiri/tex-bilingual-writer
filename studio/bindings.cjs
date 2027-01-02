'use strict'
// Native-only project bindings. Only opaque ids and file-relative display names
// cross the UI boundary. Source sheets never flow into model prompts.
const path=require('node:path'),fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {LinkSession,read,stale}=require('../native/link-session.cjs')
const {key,member}=require('../native/project.cjs')
const {normal,fileKey}=require('./vault.cjs')
const {collect}=require('./project-tools.cjs')
const records=require('./records.cjs'),ev=require('./evidence.cjs')
const science=require('../core/science.cjs')
const equal=(a,b)=>normal(a)===normal(b)
const sha=records.hash
async function spreadsheet(file){
 if(!file||!path.isAbsolute(file)||!/\.(?:csv|json)$/i.test(file)||file.startsWith('\\\\'))throw Error('请从本机选择 CSV 或 JSON 文件。')
 const stat=await fs.lstat(file)
 if(stat.isSymbolicLink()||!stat.isFile()||stat.size>5*1024*1024)throw Error('请选择 5 MiB 以内的常规数据文件。')
 const buf=await fs.readFile(file)
 if(buf.length>5*1024*1024)throw Error('数据文件过大。')
 const text=new TextDecoder('utf-8',{fatal:true}).decode(buf)
 return {name:path.basename(file),file,digest:sha(buf),table:records.read(text,/\.json$/i.test(file)?'json':'csv')}
}
const isIndependent=name=>/(?:^|[./_-])(?:chinese|zh|cn|中文稿?)\.tex$/i.test(name)
function decisions(sheet,config={}){
 const table=sheet.table
 const profile={name:sheet.name,hash:sheet.digest,total:table.items.length,headers:table.headers,mapping:config.mapping||table.mapping,names:table.names,units:records.units,
  forced:config.forced||'auto',roles:config.roles||{},aliases:config.aliases||''}
 let db
 try{db=records.ingest(table,profile.mapping,profile.forced)}catch(e){return {profile:{...profile,invalid:e.message}}}
 const {revisions}=db,from=revisions.includes(config.from)?config.from:revisions[0],to=revisions.includes(config.to)?config.to:revisions.at(-1)
 const changes=records.compare(db,from,to)
 const selected=changes.find(c=>c.id===config.choice)||changes[0]
 const runs=[...new Set(db.records.map(x=>x.run).filter(Boolean))]
 return {db,changes,selected,profile:{...profile,runs,mapping:db.mapping,revisions,from,to,choice:selected.id,changed:changes.filter(r=>r.changed).length,
  skipped:db.skipped,warnings:db.warnings.slice(0,35),items:changes.map(r=>({id:r.id,title:r.title,a:r.old.raw,b:r.next.raw,changed:r.changed,issue:r.reason}))}}
}
function bindingsFrom(p){
 return {roles:p.roles,aliases:p.aliases,from:p.from,to:p.to,choice:p.choice,mapping:p.mapping,forced:p.forced}
}
async function loadProject(ctx){
 const project=await collect(ctx)
 const files=[...project.sources.values()].filter(f=>!isIndependent(f.name))
 if(!files.length||files.length>160)throw Error('请打开带有英文主稿的工程。')
 return {project,files}
}
function displayChange(c){
 const view=r=>({revision:r.revision,raw:r.raw,unit:r.unit.label,source:r.source,denominator:r.denominator,numerator:r.numerator,baseline:r.baseline==null?null:records.fixed(r.baseline/r.unit.factor),synthetic:r.synthetic})
 return {title:c.title,old:view(c.old),next:view(c.next),reason:c.reason,sources:c.sources,delta:c.delta,changed:c.changed}
}
function signature(files){
 return sha(JSON.stringify(files.map(f=>[f.name,sha(f.text)])))
}
function fields(req,prev,sources){
 const raw=req.config||{}
 if(JSON.stringify(raw).length>64000)throw Error('条件或别名过长。')
 const clean={...prev}
 if(raw.mapping){
  if(typeof raw.mapping!=='object'||Array.isArray(raw.mapping))throw Error('字段映射无效。')
  clean.mapping=Object.fromEntries(Object.entries(raw.mapping).filter(([k,v])=>Object.hasOwn(records.fields,k)&&typeof v==='string'))
 }
 if(raw.roles){
  const allowed=new Set(sources.map(x=>x.name))
  clean.roles=Object.fromEntries(Object.entries(raw.roles).filter(([k,v])=>allowed.has(k)&&typeof v==='string'&&v.length<=180))
 }
 for(const k of ['from','to','forced','choice','aliases'])if(typeof raw[k]==='string')clean[k]=raw[k]
 ev.dictionary(clean.aliases)
 return clean
}
class Bindings{
 constructor(vault){this.vault=vault;this.windows=new Map()}
 async execute(ctx,req){
  const {main}=ctx
  if(!main||isIndependent(main))throw Error('请选择英文主稿。')
  const {files}=await loadProject(ctx)
  const vault=this.vault,id=ctx.id||fileKey(ctx.file)
  const session=new LinkSession({dir:path.join(vault.root,'evidence'),codec:vault.codec('evidence'),main})
  const list=async()=>(await session.history()).map(h=>({...h,action:h.action==='undo'?'撤回':'联动'}))
  if(req.op==='detach'){
   if(!await ctx.confirm('解除本工程的数据绑定？','保留原 CSV、JSON 和稿件，本机加密联动记录仍可撤回。','解除绑定'))return {cancel:true}
   await vault.clearEntry(main,'runs');this.windows.delete(id)
   return {history:await list(),unbound:true}
  }
  let saved=(await vault.read(main,'runs'))?.binding
  const state=this.windows.get(id)
  if(req.op==='undo'||req.op==='preview'||req.op==='apply')return this.write(ctx,req,files,state,saved,session,id)
  if(!['import','status','refresh','map','scan'].includes(req.op))throw Error('实验数据操作无效。')
  let sheet,config=saved||{}
  if(req.op==='import'){
   const file=await ctx.pick('data','选择实验记录 · 仅在本机读取')
   if(!file)return {cancel:true}
   sheet=await spreadsheet(file)
   if(!saved||key(saved.file)!==key(file))config={}
  }else{
   if(!saved)return {unbound:true,history:await list()}
   try{sheet=await spreadsheet(saved.file)}catch(e){
    if(req.op==='status')return {unbound:true,invalid:'原数据文件无法读取，请重新选择。',history:await list()}
    throw Error('来源不可用，请重新选择 CSV 或 JSON。')
   }
   if(sheet.digest!==saved.hash){
    if(req.op!=='refresh')return {modified:true,name:sheet.name,history:await list()}
    if(!await ctx.confirm('记录文件已更新','继续会丢弃未确认的旧候选，按新文件重新核对。','重新载入'))return {cancel:true}
    config={...config,choice:''}
   }
  }
  if(['map','scan'].includes(req.op))config=fields(req,config,files)
  const {db,selected,profile}=decisions(sheet,config)
  if(req.op==='scan'&&!db)throw Error(profile.invalid)
  const result={profile,history:await list(),files:files.map(x=>x.name)}
  if(!db&&req.op==='map')throw Error(profile.invalid)
  if(req.op!=='status'){
   const binding={...bindingsFrom(profile),file:sheet.file,hash:sheet.digest}
   await vault.write(main,'runs','record',{binding})
   saved=binding
  }
  this.windows.delete(id)
  while(this.windows.size>10)this.windows.delete(this.windows.keys().next().value)
  if(req.op==='scan'){
   const scan=ev.inspect(files,db,selected,profile)
   const ref={name:sheet.name,hash:sheet.digest,revision:profile.from+' → '+profile.to,source:selected.sources,title:selected.title,field:profile.mapping.value}
   const token=randomUUID()
   const snapshot=signature(files)
   this.windows.set(id,{token,snapshot,ref,main,scan,source:saved.hash,bindings:sha(JSON.stringify(saved)),time:Date.now()})
   const items=scan.items.map(({from,to,prior,context,...others})=>others)
   Object.assign(result,{scan:{...scan,items,change:displayChange(selected),token,ref}})
  }
  return result
 }
 async write(ctx,req,files,state,saved,session,id){
  const {main}=ctx,vault=this.vault
  if(req.op==='undo'){
   if(!/^\d{13}-[a-f0-9-]{36}$/.test(req.record||''))throw Error('请选择本工程中的一次有效联动。')
   const record=await session.journal.get(req.record)
   const changes=record.files
   if(!changes.length||!['write','undo'].includes(record.action))throw Error('找不到可撤回的版本。')
   const rows=[],actual=[]
   for(const r of changes){
    const f=files.find(x=>key(x.file)===key(r.file))
    if(!f||sha(r.text)!==r.before)throw stale()
    const now=await read(f.file)
    if(now.digest!==r.after||now.real!==r.real||!equal(now.text,f.text))throw stale()
    now.name=f.name
    actual.push(now);rows.push({i:actual.length-1,result:r.text,items:r.items.map(item=>({...item,value:item.next,next:item.value}))})
   }
   const ticket=randomUUID()
   const detail=rows.flatMap(row=>row.items.map(it=>({...it,file:actual[row.i].name})))
   const x={ticket,action:'undo',files:actual,rows}
   this.windows.set(id,{main,time:Date.now(),plan:x})
   return {preview:{ticket,undo:true,items:detail}}
  }
  if(!state||key(state.main)!==key(main)||Date.now()-state.time>30*60*1000)throw stale()
  const sourceOK=async()=>{
   if(!state.source)return
   const link=(await vault.read(main,'runs'))?.binding
   if(!link||sha(JSON.stringify(link))!==state.bindings||(await spreadsheet(link.file)).digest!==state.source)throw Error('实验记录或绑定已有变化，请刷新后重新核对。')
  }
  if(req.op==='preview'){
   if(!state.scan||req.token!==state.token||signature(files)!==state.snapshot)throw stale()
   await sourceOK()
   const actual=[]
   for(const f of files){
    const disk=await read(f.file)
    if(!equal(disk.text,f.text))throw Error('工程存在未保存的编辑。可先核对候选，再保存并刷新预演。')
    disk.name=f.name;actual.push(disk)
   }
   const rows=ev.plan(files,state.scan.items,req.selected)
   const ticket=randomUUID()
   for(const r of rows){
    if(actual[r.i].text!==files[r.i].text)r.result=(actual[r.i].text.startsWith('\uFEFF')?'\uFEFF':'')+normal(r.result).replace(/\n/g,actual[r.i].text.includes('\r\n')?'\r\n':'\n')
    if(Buffer.byteLength(r.result)>4194304)throw Error('文件过大，请拆分工程后重试。')
    r.items=r.items.map(x=>({...x,ref:state.ref}))
   }
   state.plan={ticket,rows,action:'write',files:actual}
   const detail=rows.flatMap(row=>row.items.map(it=>({...it,file:actual[row.i].name})))
   return {preview:{ticket,items:detail}}
  }
  const plan=state.plan
  if(!plan||plan.ticket!==req.ticket)throw stale()
  this.windows.delete(id)
  session.last=plan
  const tx=ctx.transaction||{}
  const refresh=async done=>{
   const doc=await import('../core/document.mjs')
   const enabled=(await vault.settings(main)).sharing!==false
   for(const x of done){
    const previous=doc.pairs(doc.parse(x.before)),next=doc.pairs(doc.parse(x.after))
    const old=await tx.refs?.(x.file,x.before)??(enabled?(await vault.latest(x.file,x.before))?.refs:null)??previous
    const refs=previous.length===next.length&&old.length===previous.length?next.map((p,i)=>science.linked(old[i],previous[i],p)):doc.remap(previous,old,next)
    x.refs=refs
    if(enabled)await vault.publish(x.file,x.after,refs)
   }
   await tx.refresh?.(done)
  }
  Object.assign(session.opts,{refresh,check:tx.check,write:tx.write,
   confirm:async({action,changes})=>{
    const ok=await ctx.confirm(action==='undo'?'确认撤回所选联动？':'确认写入已勾选数值？',
     changes.map(c=>c.name+' · '+c.count+' 处').join('\n')+'\n先加密备份，写入前和完成后重新核验文件。独立中文稿不会更新。',action==='undo'?'确认撤回':'备份并写入')
    if(ok)await sourceOK()
    return ok
   }})
  const execute=async()=>{
   await sourceOK()
   return session.apply(plan.ticket)
  }
  const result=await (tx.run?tx.run(plan.files,execute):execute())
  if(result.cancel)return {cancel:true}
  return {...result,notice:result.notice||((result.action==='undo'?'已撤回':'已更新')+' · '+result.changed.length+' 个文件，重开写作室可查看记录。'),...tx.result?.()}
 }
}
module.exports={Bindings,spreadsheet,decisions,signature,loadProject}
