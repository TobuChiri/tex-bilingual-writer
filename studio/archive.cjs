'use strict'
const path=require('node:path'),fs=require('node:fs/promises')
const z=require('./vendor/fflate.cjs')
const {relativeName}=require('../native/incremental.cjs')
const {createHash}=require('node:crypto')
const {inflateRawSync}=require('node:zlib')
const MiB=1024*1024,limits={zip:96*MiB,expanded:180*MiB,entry:48*MiB,files:1800}
const content=/\.(?:tex|ltx|cls|sty|bst|bib|bbx|cbx|lbx|bbl|cfg|clo|def|fd|pdf|jpe?g|png|eps|svg|tikz|pgf|csv|dat|tsv|otf|ttf|woff2?|map|enc|tfm|pfb|dtx|ins|txt|md)$/i
const special=/(?:^|\/)(?:__MACOSX|node_modules|target|cache|coverage|backup|backups|history|credentials?|api[_-]?keys?|secret|token|password|auth)(?:[./_-]|$)/i
const sha=b=>createHash('sha256').update(b).digest('hex')
const utf8=buf=>new TextDecoder('utf-8',{fatal:true}).decode(buf)
function safe(name){
 return typeof name==='string'&&name===relativeName(name)&&name.length>0&&name.length<245&&!name.split('/').some(x=>x.startsWith('.')||x.normalize('NFC')==='__proto__')&&!special.test(name)&&content.test(name)
}
function checkName(raw){
 const name=raw.replace(/^(?:\.\/)+/,'').replace(/\/$/,'')
 if(!name||name.startsWith('/')||/[\0-\x1f\\:*?"<>|]/.test(name)||name.split('/').some(x=>x==='..'||x==='.'||!x||/[. ]$/.test(x)||/^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(x)))throw Error('压缩包包含不安全路径，未导入。')
 return name
}
const crcTable=Array.from({length:256},(_,c)=>{for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function crc(bytes){let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0}
function unpack(bytes){
 const b=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
 if(b.length<22||b.length>limits.zip)throw Error('请选择不超过 96 MiB 的 ZIP。')
 const end=b.lastIndexOf(Buffer.from([80,75,5,6]))
 const invalid=()=>{throw Error('ZIP 结构、校验码或文件大小不符。请使用完整、未加密的普通 ZIP。')}
 if(end<0||end+22>b.length||b.readUInt16LE(end+4)||b.readUInt16LE(end+6)||b.readUInt16LE(end+8)!==b.readUInt16LE(end+10)||end+22+b.readUInt16LE(end+20)!==b.length)invalid()
 const count=b.readUInt16LE(end+10)
 let off=b.readUInt32LE(end+16),total=0
 if(off+b.readUInt32LE(end+12)!==end||count>limits.files)invalid()
 const seen=new Set(),entries=[],ignored=[]
 for(let i=0;i<count;i++){
  if(off+46>end||b.readUInt32LE(off)!==0x02014b50)invalid()
  const method=b.readUInt16LE(off+10),flags=b.readUInt16LE(off+8)
  const size=b.readUInt32LE(off+24),length=b.readUInt32LE(off+20)
  const n=b.readUInt16LE(off+28),local=b.readUInt32LE(off+42),checksum=b.readUInt32LE(off+16)
  if(flags&1||![0,8].includes(method)||(b.readUInt32LE(off+38)>>>16&0xf000)===0xa000||size>limits.entry||(total+=size)>limits.expanded||off+46+n>end)invalid()
  const nameBuf=b.subarray(off+46,off+46+n)
  let raw
  try{raw=utf8(nameBuf)}catch{throw Error('ZIP 文件名需使用 UTF-8 编码。')}
  if(raw==='./'||raw==='.') {off+=46+n+b.readUInt16LE(off+30)+b.readUInt16LE(off+32);continue}
  const name=checkName(raw),cmp=name.normalize('NFC').toLowerCase()
  if(seen.has(cmp))throw Error('压缩包内有同名文件，无法安全解压。')
  seen.add(cmp)
  if(local+30>b.length||b.readUInt32LE(local)!==0x04034b50||b.readUInt16LE(local+8)!==method||n!==b.readUInt16LE(local+26)||!b.subarray(local+30,local+30+n).equals(nameBuf))invalid()
  const start=local+30+n+b.readUInt16LE(local+28)
  if(start+length>b.readUInt32LE(end+16))invalid()
  off+=46+n+b.readUInt16LE(off+30)+b.readUInt16LE(off+32)
  if(raw.endsWith('/'))continue
  if(!safe(name)){ignored.push(name);continue}
  const compressed=b.subarray(start,start+length)
  let data
  try{data=method===8?inflateRawSync(compressed,{maxOutputLength:Math.max(1,size)}):compressed}catch{invalid()}
  if(data.length!==size||crc(data)!==checksum)invalid()
  entries.push([name,data])
 }
 if(off!==end)invalid()
 const mains=entries.filter(([n,b])=>/\.tex$/i.test(n)&&/^[ \t]*\\(?:documentclass|begin\{document\})/m.test(b.toString('utf8'))).map(([n])=>n)
 if(!mains.length)throw Error('ZIP 中没有可识别的 TeX 主文件。')
 return {entries,mains,ignored}
}
function pack(entries){
 const obj=Object.create(null),seen=new Set()
 let total=0
 if(!entries.length||entries.length>limits.files)throw Error('导出文件数量超过限制。')
 for(const [name,b] of entries){
  const cmp=name.normalize('NFC').toLowerCase()
  if(!safe(name)||seen.has(cmp))throw Error('导出路径无效或冲突，请检查 '+name)
  seen.add(cmp)
  if(b.length>limits.entry||(total+=b.length)>limits.expanded)throw Error('导出数据量过大，请精简相关文件。')
  obj[name]=[new Uint8Array(b),{level:/\.(?:jpe?g|png|pdf)$/i.test(name)?0:5}]
 }
 const zip=Buffer.from(z.zipSync(obj))
 if(zip.length>limits.zip)throw Error('导出包超过 96 MiB，请精简图像。')
 return zip
}
async function unpackFile(file){
 const s=await fs.lstat(file)
 if(!s.isFile()||s.isSymbolicLink()||s.size>limits.zip||!/\.zip$/i.test(file))throw Error('请选择不超过 96 MiB 的本地 ZIP 文件。')
 return unpack(await fs.readFile(file))
}
async function writeNew(dir,name,entries){
 const st=await fs.lstat(dir)
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('请选择普通文件夹。')
 const dest=await fs.mkdtemp(path.join(dir,name.replace(/[^a-z0-9_\-\u4e00-\u9fff]/gi,'-').slice(0,52)+'-'))
 for(const [n,data] of entries){
  if(!safe(n))throw Error('目标文件名无效。')
  const file=path.join(dest,n)
  const parts=n.split('/').slice(0,-1)
  let parent=dest
  for(const part of parts){
   parent=path.join(parent,part)
   try{await fs.mkdir(parent)}catch(e){if(e.code!=='EEXIST')throw e}
   const st=await fs.lstat(parent)
   if(!st.isDirectory()||st.isSymbolicLink())throw Error('解压目录已变化。')
  }
  await fs.writeFile(file,data,{flag:'wx'})
  if(sha(await fs.readFile(file))!==sha(data))throw Error('解压后内容不完整。')
 }
 return dest
}
async function writeZip(file,entries){
 if(!/\.zip$/i.test(file))throw Error('请选择 .zip 文件名。')
 const bytes=pack(entries)
 try{await fs.writeFile(file,bytes,{flag:'wx'})}catch(e){if(e.code==='EEXIST')throw Error('该文件已存在，请选择未使用的新名字。');throw e}
 const hash=sha(bytes)
 if(sha(await fs.readFile(file))!==hash)throw Error('写入校验失败，请检查存储空间。')
 return hash
}
module.exports={limits,safe,sha,unpack,pack,unpackFile,writeNew,writeZip}
