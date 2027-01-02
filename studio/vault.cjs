'use strict'
// Per-user, shared only across local clients. Protect a random data key with
// Windows CurrentUser, never put text, credentials or path names in filenames.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv}=require('node:crypto')
const {spawn}=require('node:child_process')
const sum=s=>createHash('sha256').update(s).digest('hex')
const normal=s=>s.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
const fileKey=f=>sum(process.platform==='win32'?path.resolve(f).toLowerCase():path.resolve(f))
const rootDir=()=>process.env.TBW_STUDIO_HOME||path.join(process.env.LOCALAPPDATA||os.homedir(),'TeX-Bilingual-Writer','local-1')
const now=()=>Date.now()+'-'+randomUUID()
const keys=new Map(), queues=new Map()
function protect(b,read){
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
 const op=read?'Unprotect':'Protect'
 const ps="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $x=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::"+op+"($x, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)))"
 return new Promise((resolve,reject)=>{
  const child=spawn(exe,['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',ps],{windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false})
  const timer=setTimeout(()=>child.kill(),15000)
  const fail=()=>{clearTimeout(timer);reject(Error('无法使用 Windows 用户加密。请检查本机凭据，原文件不受影响。'))}
  let result=''
  child.on('error',fail);child.stdin.on('error',fail)
  child.stdout.on('data',chunk=>{result+=chunk;if(result.length>16384)child.kill()})
  child.on('close',n=>{clearTimeout(timer);if(n||!result)return fail();resolve(Buffer.from(result,'base64'))})
  child.stdin.end(b.toString('base64'))
 })
}
async function atomic(file,content,exclusive=false){
 await fs.mkdir(path.dirname(file),{recursive:true})
 const other=file+'.'+randomUUID()+'.tmp'
 try{
  const fh=await fs.open(other,'wx',0o600)
  try{await fh.writeFile(content);await fh.sync()}finally{await fh.close()}
  if(exclusive)await fs.link(other,file)
  else await fs.rename(other,file)
 }finally{await fs.unlink(other).catch(()=>{})}
}
async function dataKey(root){
 if(process.platform!=='win32')throw Error('跨端加密历史目前依赖 Windows 同一用户。')
 const file=path.join(root,'profile.protected')
 let stored=await fs.readFile(file).catch(e=>{if(e.code!=='ENOENT')throw e})
 if(!stored){
  const key=randomBytes(32),sealed=await protect(key,false)
  try{await atomic(file,sealed,true);return key}catch(e){if(e.code!=='EEXIST')throw e}
  stored=await fs.readFile(file)
 }
 const key=await protect(stored,true)
 if(key.length!==32)throw Error('共享修订记录不可用。')
 return key
}
function serial(id,fn){
 const op=(queues.get(id)||Promise.resolve()).catch(()=>{}).then(fn)
 queues.set(id,op)
 const done=()=>{if(queues.get(id)===op)queues.delete(id)}
 op.then(done,done)
 return op
}
const valid=id=>/^\d{13}-[a-f0-9-]{36}$/.test(id)
class StudioVault{
 constructor(client,root=rootDir(),getKey=dataKey){
  this.client=client;this.root=root;this.instance=now()
  this.key=()=>{if(!keys.has(root))keys.set(root,getKey(root).catch(e=>{keys.delete(root);throw e}));return keys.get(root)}
 }
 path(f,type,id='record'){
  if(!f||!['draft','pairs','prefs','runs','terms'].includes(type)||id!=='record'&&!valid(id))throw Error('记录标识无效。')
  return path.join(this.root,type,fileKey(f),id+'.bin')
 }
 codec(purpose){
  const key=this.key,aad=Buffer.from('tex-writer/v1/'+purpose)
  return {
   async seal(text){
    const iv=randomBytes(12),enc=createCipheriv('aes-256-gcm',await key(),iv)
    enc.setAAD(aad)
    const bytes=Buffer.concat([enc.update(text,'utf8'),enc.final()])
    return Buffer.concat([iv,enc.getAuthTag(),bytes])
   },
   async open(data){
    if(data.length<29||data.length>96*1024*1024)throw Error('加密记录大小不正确。')
    const dec=createDecipheriv('aes-256-gcm',await key(),data.subarray(0,12))
    dec.setAAD(aad);dec.setAuthTag(data.subarray(12,28))
    return Buffer.concat([dec.update(data.subarray(28)),dec.final()]).toString('utf8')
   }
  }
 }
 async clearEntry(file,type){
  if(!['runs','prefs','terms'].includes(type))throw Error('设置类型无效。')
  await fs.unlink(this.path(file,type)).catch(e=>{if(e.code!=='ENOENT')throw e})
 }
 async write(f,type,id,v){
  const dest=this.path(f,type,id)
  const src=Buffer.from(JSON.stringify({...v,client:this.client,at:Date.now()}))
  if(src.length>25000000)throw Error('记录过大，请分段处理。')
  const key=await this.key(),iv=randomBytes(12),enc=createCipheriv('aes-256-gcm',key,iv)
  enc.setAAD(Buffer.from(path.relative(this.root,dest)))
  const data=Buffer.concat([enc.update(src),enc.final()])
  await atomic(dest,Buffer.concat([iv,enc.getAuthTag(),data]))
 }
 async read(f,type,id='record'){
  return this.readSealed(this.path(f,type,id))
 }
 async readSealed(src){
  let buf
  try{
   const st=await fs.lstat(src);if(!st.isFile()||st.size>25000100)throw Error()
   buf=await fs.readFile(src)
  }catch(e){if(e.code==='ENOENT')return null;throw Error('共享历史不可读。')}
  const dec=createDecipheriv('aes-256-gcm',await this.key(),buf.subarray(0,12))
  dec.setAAD(Buffer.from(path.relative(this.root,src)));dec.setAuthTag(buf.subarray(12,28))
  try{return JSON.parse(Buffer.concat([dec.update(buf.subarray(28)),dec.final()]).toString('utf8'))}catch{throw Error('本机记录无法验证，原文件已保留。')}
 }
 async list(f,type){
  const folder=path.dirname(this.path(f,type))
  const ls=await fs.readdir(folder).catch(e=>{if(e.code==='ENOENT')return [];throw e})
  const arr=await Promise.all(ls.filter(n=>n.endsWith('.bin')&&valid(n.slice(0,-4))).map(async n=>{
   const stat=await fs.lstat(path.join(folder,n)).catch(()=>null)
   return stat?.isFile()?{id:n.slice(0,-4),time:stat.mtimeMs,bytes:stat.size}:null
  }))
  return arr.filter(Boolean).sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id))
 }
 async trim(f,type,count,bytes){
  let sum=0
  for(const [i,it] of (await this.list(f,type)).entries()){
   sum+=it.bytes
   if(i>=count||i>0&&sum>bytes)await this.remove(f,type,it.id)
  }
 }
 async remove(f,type,id){
  if(!valid(id))throw Error('历史记录选择无效。')
  await fs.unlink(this.path(f,type,id)).catch(e=>{if(e.code!=='ENOENT')throw e})
 }
 draft(f,base,text,refs,slot=this.instance){
  if(!f)return Promise.resolve()
  return serial(this.path(f,'draft',slot),async()=>{
   if(text===base)return this.remove(f,'draft',slot)
   if(Buffer.byteLength(text)>4194304||typeof base!=='string')throw Error('草稿超出本机容量限制。')
   await this.write(f,'draft',slot,{text,refs,base,hash:sum(normal(base))})
   await this.trim(f,'draft',8,48000000)
  })
 }
 async history(f,type,text,ignoreSelf=false){
  const items=[]
  for(const {id} of await this.list(f,type)){
   if(ignoreSelf&&id===this.instance)continue
   const v=await this.read(f,type,id)
   if(!v||type==='draft'&&normal(v.text)===normal(text))continue
   items.push({type,id,canUndo:type==='pairs'&&v.baseline===true&&!!v.undo?.length,client:v.client,at:v.at,length:v.text?.length||0,exact:sum(normal(text))===v.hash})
  }
  return items
 }
 publish(file,text,refs){
  if(!file||!Array.isArray(refs)||!refs.length||!/\.tex$/i.test(file))return Promise.resolve()
  return serial(this.path(file,'pairs'),async()=>{
   const hash=sum(normal(text)),latest=(await this.list(file,'pairs'))[0]
   const prev=latest&&await this.read(file,'pairs',latest.id)
   if(prev&&prev.hash===hash&&JSON.stringify(prev.refs)===JSON.stringify(refs))return
   await this.write(file,'pairs',now(),{hash,text,refs})
   await this.trim(file,'pairs',20,60000000)
  })
 }
 async latest(file,text){
  const list=await this.list(file,'pairs')
  if(!list.length)return null
  const last=await this.read(file,'pairs',list[0].id)
  if(!last||last.hash!==sum(normal(text))||!Array.isArray(last.refs))return null
  return last
 }
 // Explicit user request only. Look at the latest record for each other
 // location. Never expose unrelated names, plaintext or other drafts.
 async findMoved(file,text){
  const dir=path.join(this.root,'pairs'),current=fileKey(file)
  const hash=sum(normal(text))
  const locs=await fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})
  const picks=[]
  for(const d of locs){
   if(d.name===current||!d.isDirectory()||d.isSymbolicLink()||!/^[a-f0-9]{64}$/.test(d.name))continue
   const loc=path.join(dir,d.name)
   const st=await fs.lstat(loc).catch(()=>null)
   if(st?.isDirectory())picks.push({loc,at:st.mtimeMs})
  }
  let budget=48*1024*1024,omitted=Math.max(0,picks.length-80)
  const hits=[],seen=new Set()
  for(const {loc} of picks.sort((a,b)=>b.at-a.at).slice(0,80)){
   const n=(await fs.readdir(loc).catch(()=>[])).filter(n=>n.endsWith('.bin')&&valid(n.slice(0,-4))).sort().at(-1)
   if(!n)continue
   const src=path.join(loc,n),st=await fs.lstat(src).catch(()=>null)
   if(!st?.isFile()||st.size>budget){omitted++;continue}
   budget-=st.size
   const v=await this.readSealed(src).catch(()=>null)
   if(!v){omitted++;continue}
   if(v.hash!==hash||typeof v.text!=='string'||normal(v.text)!==normal(text)||!Array.isArray(v.refs))continue
   const key=sum(JSON.stringify(v.refs))
   if(seen.has(key))continue
   seen.add(key)
   hits.push({src,v})
   if(hits.length===5)break
  }
  return {hits,omitted}
 }
 async head(file){
  const k=(await this.list(file,'pairs'))[0]?.id
  return k?{id:k,value:await this.read(file,'pairs',k)}:{id:null,value:null}
 }
 async commitBaseline(file,text,refs,expected,undo,check){
  return serial(this.path(file,'pairs'),async()=>{
   await check()
   const before=await this.head(file)
   if(before.id!==expected)throw Error('另一窗口已更新双语记录，请重新打开稿件。')
   const id=now()
   await this.write(file,'pairs',id,{hash:sum(normal(text)),text,refs,baseline:true,undo})
   await this.trim(file,'pairs',20,60000000).catch(()=>{})
   return id
  })
 }
 async settings(project){
  const v=project&&await this.read(project,'prefs')
  return v?.value||{}
 }
 async configure(project,patch){
  if(!project)throw Error('请先保存为本地文件。')
  return serial(this.path(project,'prefs'),async()=>{
   const value={...await this.settings(project),...patch}
   await this.write(project,'prefs','record',{value})
   return value
  })
 }
}
module.exports={rootDir,StudioVault,normal,sum,now,atomic,serial,fileKey}
