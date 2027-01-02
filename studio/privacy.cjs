'use strict'
// Machine-user settings live outside manuscripts and VS Code workspace settings.
// Nothing in this module uploads, launches, unpacks, or trusts an update file.
const path=require('node:path'),fs=require('node:fs'),fsp=fs.promises
const {createHash}=require('node:crypto')
const {rootDir,fileKey,atomic,serial}=require('./vault.cjs')
const packageInfo=require('../package.json')
// Use only bundled metadata. Neither a manuscript nor a workspace setting can choose the release host.
const endpoint=packageInfo.name==='tex-bilingual-desktop'
 ? 'https://github.com/TobuChiri/tex-bilingual-writer-desktop/releases'
 : 'https://github.com/TobuChiri/tex-bilingual-writer/releases'
const FLAG='pause-models'
const groups={draft:'本文件的自动草稿',pairs:'本文件的跨端保存记录',runs:'本工程的实验绑定',evidence:'本工程的数值联动备份'}
function paused(root=rootDir()){
 try{fs.lstatSync(path.join(root,FLAG));return true}
 catch(e){if(e.code==='ENOENT')return false;throw Error('无法读取模型开关，已暂停本次请求。')}
}
function guard(root){
 if(paused(root))throw Error('两端的模型调用已暂停。可在写作室的“隐私与更新”中恢复。')
}
async function pause(root,value){
 const flag=path.join(root,FLAG)
 await serial(flag,async()=>{
  if(value)await atomic(flag,'1\n')
  else await fsp.unlink(flag).catch(e=>{if(e.code!=='ENOENT')throw e})
 })
 if(paused(root)!==value)throw Error('隐私设置已被其他窗口更改，请刷新。')
}
function destination(options={}){
 const provider=options.provider||options.source
 if(provider==='local'||!provider)return '仅本机编辑'
 if(provider==='codex')return '当前设备登录的 Codex CLI 服务'
 if(provider==='dsh'||options.keySource==='dsh')return 'OpenCode Go · opencode.ai'
 try{const u=new URL(options.base||options.apiBaseUrl)
  if(['http:','https:'].includes(u.protocol))return 'API · '+u.origin
 }catch{}
 return '自定义 API · 请核对设置'
}
const safeId=/^\d{13}-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.bin$/
async function managed(root,scope,file,main){
 if(!Object.hasOwn(groups,scope)||!file||!main)throw Error('请选择当前稿件的一种数据类型。')
 const parent=path.join(root,scope),key=fileKey(['runs','evidence'].includes(scope)?main:file)
 const dir=path.join(parent,key)
 for(const candidate of [root,parent,dir]){
  const st=await fsp.lstat(candidate).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!st)return []
  if(!st.isDirectory()||st.isSymbolicLink())throw Error('记录目录无效，已停止操作。')
 }
 const files=[]
 for(const name of await fsp.readdir(dir)){
  if(scope==='runs'?name!=='record.bin':!safeId.test(name))continue
  const disk=path.join(dir,name)
  const st=await fsp.lstat(disk).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(st?.isFile()&&!st.isSymbolicLink())files.push({disk,bytes:st.size,time:st.mtimeMs,ino:st.ino})
 }
 return files.sort((a,b)=>a.disk.localeCompare(b.disk))
}
async function verify(file,expected){
 if(!file||!path.isAbsolute(file)||!/\.(?:vsix|exe|zip)$/i.test(file)||file.startsWith('\\\\'))throw Error('请选择本机的安装程序、便携包或 VSIX。')
 const token=String(expected||'').trim().toLowerCase()
 if(token&&!/^[a-f0-9]{64}$/.test(token))throw Error('请核对完整的 64 位 SHA-256。')
 const stat=await fsp.lstat(file)
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>700*1024*1024)throw Error('仅支持 700 MiB 以内的常规文件。')
 const hash=createHash('sha256')
 let length=0
 for await(const chunk of fs.createReadStream(file,{end:stat.size-1})){length+=chunk.length;hash.update(chunk)}
 const now=await fsp.lstat(file)
 if(length!==stat.size||stat.mtimeMs!==now.mtimeMs||stat.ino!==now.ino||now.size!==stat.size)throw Error('文件已更改，请重新选择。')
 const value=hash.digest('hex')
 return {name:path.basename(file),value,length,match:token?value===token:null}
}
async function execute(vault,ctx,req){
 const root=vault.root,file=ctx.file,main=ctx.main||file
 if(req.op==='probe'){
  guard(root)
  if(!ctx.provider||ctx.provider.source==='local')throw Error('当前只做本机编辑，请先在模型设置中选择来源。')
  return require('./connection.cjs').probe(ctx.ask)
 }
 if(req.op==='pause'){
  if(typeof req.value!=='boolean')throw Error('模型开关无效。')
  if(!req.value&&!await ctx.confirm('恢复两端的模型调用？','恢复已有 API 和 CLI 设置。自动建议仍按各自设置触发。','恢复调用'))return {cancel:true}
  await pause(root,req.value)
 }else if(req.op==='purge'){
  const {scope}=req,selected=await managed(root,scope,file,main)
  if(!selected.length)throw Error('本项没有可清除的记录。')
  if(!await ctx.confirm('永久清除'+groups[scope]+'？',selected.length+' 份本机记录将无法恢复。不会删除稿件、实验数据文件、密钥或其他工程。'+(scope==='evidence'?'已写入的数值将保留，之后无法用此历史撤回。':'')+'若保留自动记录设置，后续编辑可能重新生成记录。','仅清除所选记录'))return {cancel:true}
  const fresh=await managed(root,scope,file,main)
  if(JSON.stringify(fresh)!==JSON.stringify(selected))throw Error('记录已更新，未清除。请重新确认。')
  for(const item of fresh)await fsp.unlink(item.disk)
 }else if(req.op==='verify'){
  const choice=await ctx.pick('release','选择本机的安装包或 VSIX · 仅读取校验')
  return choice?{verification:await verify(choice,req.expected)}:{cancel:true}
 }else if(req.op==='release'){
  if(!ctx.openReleases||!await ctx.confirm('在外部浏览器查看发布页？',endpoint+'\n只打开固定地址，不传递论文和设置，不自动下载安装。','打开发布页'))return {cancel:true}
  await ctx.openReleases(endpoint)
  return {openedBrowser:true}
 }else if(req.op!=='status')throw Error('隐私操作无效。')
 const usage=[]
 if(file&&main)for(const [scope,label] of Object.entries(groups)){
  const rows=await managed(root,scope,file,main)
  usage.push({scope,label,count:rows.length,bytes:rows.reduce((s,r)=>s+r.bytes,0)})
 }
 return {paused:paused(root),version:packageInfo.version,canProbe:!!ctx.provider&&ctx.provider.source!=='local',sample:require('./connection.cjs').sample,client:vault.client,target:destination(ctx.provider),usage,endpoint}
}
module.exports={guard,paused,pause,destination,execute,managed,verify}
