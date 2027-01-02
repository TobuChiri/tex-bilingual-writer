'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {TextDecoder}=require('node:util')
const hash=s=>createHash('sha256').update(s).digest('hex')
const max=4*1024*1024
function validate(body) {
  if(typeof body!=='string'||body.includes('\0')||!body.isWellFormed()||Buffer.byteLength(body)>max)throw Error('仅支持 4 MiB 以内的 UTF-8 文本。')
}
const editable=file=>/\.(?:tex|bib|bst|sty|cls)$/i.test(file)
async function snapshot(file) {
  if(!editable(file))throw Error('文件后缀应为 .tex、.bib、.bst、.sty 或 .cls。')
  const st=await fs.lstat(file)
  if(!st.isFile()||st.isSymbolicLink()||st.size>max)throw Error('仅支持 4 MiB 以内的常规工程文本文件，不直接编辑链接。')
  const data=await fs.readFile(file)
  let text
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data)}catch{throw Error('文件不是有效 UTF-8，请先在原编辑器另存为 UTF-8。')}
  validate(text)
  return {text,digest:hash(data),mode:st.mode}
}
async function tempWrite(file,data) {
  const tmp=path.join(path.dirname(file),'.tbw-'+randomUUID()+'.tmp')
  const handle=await fs.open(tmp,'wx',0o600)
  try{await handle.writeFile(data);await handle.sync()}
  catch(err){await handle.close();await fs.unlink(tmp).catch(()=>{});throw err}
  await handle.close()
  return tmp
}
async function createOnly(file,text) {
  // Exclusive creation prevents silent replacement even after a save dialog.
  const f=await fs.open(file,'wx',0o600)
  try{await f.writeFile(text,'utf8');await f.sync()}
  catch(err){await f.close();await fs.unlink(file).catch(()=>{});throw err}
  await f.close()
}
function verifyRefs(x) {
  const good=Array.isArray(x)&&x.length<30000&&x.every(p=>typeof p?.note==='string'&&typeof p?.en==='string')
  if(!good||JSON.stringify(x).length>8*1024*1024)throw Error('双语历史异常，请另存并重新打开。')
}
class Vault{
  constructor(root,codec){this.root=root; this.codec=codec}
  location(file){return path.join(this.root,hash(path.resolve(file).toLowerCase()))}
  async save(file,id,obj){
    const dir=this.location(file)
    await fs.mkdir(dir,{recursive:true})
    const dest=path.join(dir,id+'.bin')
    const data=await this.codec.seal(JSON.stringify(obj))
    const tmp=await tempWrite(dest,data)
    try{
      const check=JSON.parse(await this.codec.open(await fs.readFile(tmp)))
      if(check.digest!==obj.digest||check.text!==obj.text)throw Error('备份校验失败，原稿未动。')
      await fs.rename(tmp,dest)
    }finally{await fs.unlink(tmp).catch(()=>{})}
  }
  async load(file,id){
    if(!/^(?:state|\d{13}-[a-f0-9-]{36})$/.test(id))throw Error('无效的历史版本。')
    const data=await fs.readFile(path.join(this.location(file),id+'.bin'))
    const obj=JSON.parse(await this.codec.open(data))
    if(hash(obj.text)!==obj.digest)throw Error('历史版本校验失败。')
    return obj
  }
  async ids(file) {
    let names
    try{names=await fs.readdir(this.location(file))}catch(e){if(e.code==='ENOENT')return [];throw e}
    return names.filter(n=>/^\d{13}-[a-f0-9-]{36}\.bin$/.test(n)).sort().reverse().map(n=>n.slice(0,-4))
  }
  async backup(file,entry){
    await this.save(file,Date.now()+'-'+randomUUID(),entry)
    // A bounded set of app-owned encrypted snapshots, never the author's files.
    const ids=await this.ids(file)
    for(const id of ids.slice(30))await fs.unlink(path.join(this.location(file),id+'.bin')).catch(()=>{})
  }
}
class FileSession {
  constructor(vault){this.vault=vault;this.file=null;this.current=null;this.known=null;this.rev=randomUUID()}
  async open(file){
    const data=await snapshot(file)
    let known=null,notice=''
    try{known=await this.vault.load(file,'state');verifyRefs(known.refs)}
    catch(e){known=null;if(e.code!=='ENOENT')notice='未能读取上次的双语基准，请核对当前内容。'}
    this.file=file; this.current=data;this.known=known;this.rev=randomUUID()
    return {name:path.basename(file),text:data.text,rev:this.rev,notice,
      previous:known?{text:known.text,refs:known.refs,external:known.digest!==data.digest}:null}
  }
  assertRevision(rev){if(this.rev!==rev)throw Error('文稿已切换，已丢弃过时操作。')}
  async comparison(rev){
    this.assertRevision(rev)
    if(!this.file)return null
    const disk=await snapshot(this.file)
    this.assertRevision(rev)
    if(disk.digest===this.current.digest)return null
    return {base:this.current.text,disk:disk.text,digest:disk.digest}
  }
  async rebase(rev,digest){
    // Never write in this step. A second explicit Save goes through the
    // ordinary backup, digest check and atomic replacement path.
    this.assertRevision(rev)
    const disk=await snapshot(this.file)
    this.assertRevision(rev)
    if(disk.digest!==digest)throw Error('磁盘文件再次变化，请取消后重新保存并比较。')
    this.current=disk;this.rev=randomUUID()
    return {rev:this.rev}
  }
  async save(text,refs,copy,rev){
    validate(text);verifyRefs(refs);this.assertRevision(rev)
    const dest=copy||this.file
    const ext=this.file?path.extname(this.file).toLowerCase():'.tex'
    if(!dest||!editable(dest)||path.extname(dest).toLowerCase()!==ext)throw Error('请使用 '+ext+' 文件名。')
    const expected=hash(text)
    if(copy) {
      try{await createOnly(dest,text)}catch(e){if(e.code==='EEXIST')throw Error('目标已存在。请使用新文件名另存，不会覆盖已有文件。');throw e}
    }else{
      const check=async()=>{
        let disk
        try{disk=await snapshot(dest)}catch{throw Error('原稿已移动、删除或无法读取。请另存副本。')}
        if(disk.digest!==this.current.digest)throw Error('磁盘文件已被其他程序修改。为保留双方改动，已停止覆盖。请另存副本后再合并。')
        return disk
      }
      const before=await check()
      if(expected!==before.digest){
        if(!(before.mode & 0o200))throw Error('原稿为只读，请另存副本。')
        let oldReferences=this.known?.digest===before.digest?this.known.refs:undefined
        try{await this.vault.backup(dest,{...before,refs:oldReferences})}
        catch{throw Error('无法创建并校验加密备份，原稿未变。请另存副本。')}
        const tmp=await tempWrite(dest,text)
        try {
          if(hash(await fs.readFile(tmp))!==expected)throw Error('临时文件校验未通过。')
          await check()
          await fs.rename(tmp,dest)
        }finally{await fs.unlink(tmp).catch(()=>{})}
      }
    }
    const written=await snapshot(dest)
    if(written.digest!==expected)throw Error('保存后校验失败，请保留窗口并另存副本。')
    this.file=dest;this.current=written;this.rev=randomUUID()
    const obj={text,digest:expected,refs}
    let notice=''
    try{await this.vault.save(dest,'state',obj)}
    catch{notice='文稿已保存，但双语基准未能保存到本机。'}
    this.known=obj
    return {name:path.basename(dest),rev:this.rev,notice}
  }
  async history(){
    if(!this.file)return []
    return (await this.vault.ids(this.file)).map(id=>({id,when:Number(id.split('-')[0])}))
  }
  async restore(id,rev){
    this.assertRevision(rev)
    if(!this.file||!(await this.vault.ids(this.file)).includes(id))throw Error('历史版本不可用。')
    const v=await this.vault.load(this.file,id)
    this.assertRevision(rev)
    return {text:v.text,refs:v.refs}
  }
}
module.exports={FileSession,Vault,snapshot,hash,validate,tempWrite,editable,createOnly}
