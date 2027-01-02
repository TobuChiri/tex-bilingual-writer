'use strict'
const {parse,split}=require('./core')
const {createHash}=require('node:crypto')
const modes={full:'全文',smart:'智能',quick:'快速'}
const digest=value=>createHash('sha256').update(value).digest('hex')

// Only manuscript lines and explicitly paired Chinese notes. Ignore ordinary
// comments (including editorial TODOs) and never follow arbitrary TeX paths.
function manuscript(file,text){
 const blocks=parse(text),byLine=new Map(blocks.map((b,index)=>[b.line,{...b,index}]))
 const rows=[]
 let section='front'
 for(const [i,line] of split(text).entries()){
  const body=line.replace(/(?<!\\)(?:\\\\)*%.*/,'').trim()
  if(!body)continue
  if(/^\\(?:end\{document\}|begin\{thebibliography\}|bibliography\b)/.test(body))break
  if(/^(?:\\section\*?\{|\\begin\{abstract\})/.test(body))section=body
  const b=byLine.get(i)
  if(b)rows.push({file,index:b.index,section,abstract:b.abstract,zh:b.note,en:body})
  else if((file==='comparison.tex'||rows.length)&&!/^\\(?:usepackage|newcommand|input|include|documentclass|author)\b/.test(body))
   rows.push({file,section,en:body})
 }
 return rows
}
function reference(mode,files,selected){
 if(mode==='quick')return
 const name=Object.keys(files).find(n=>n!=='comparison.tex')||'main.tex'
 const main=manuscript(name,files[name]||'')
 const extra=manuscript('comparison.tex',files['comparison.tex']||'')
 const all=main.concat(extra)
 const targets=all.filter(r=>selected.some(b=>r.file===b.sourceName&&r.index===b.index))
 const section=new Set(targets.map(t=>t.section))
 const sides=new Set(targets.flatMap(t=>{const i=all.indexOf(t);return all.slice(Math.max(i-2,0),i+3)}))
 const rows=all.filter(r=>mode==='full'||r.abstract||/^\\(?:title|section)\b/.test(r.en)||section.has(r.section)||sides.has(r))
 const result=rows.map(r=>{
  const id=r.index===undefined?null:r.file+'#'+r.index
  const target=targets.includes(r)&&selected.find(b=>b.index===r.index&&b.sourceName===r.file)
  if(target?.rewriteAbstract)return [id,'(see current abstract)']
  if(target)return [id,target.previous||r.zh,r.en]
  return r.zh?[id,r.zh,r.en]:[null,null,r.en]
 })
 return {mode,columns:['id','zh','en'],rows:result}
}

// Retain the last confirmed bilingual pair across English-only saves, without
// treating an unconfirmed edit as the next baseline. Old hash-only rows remain valid.
const merge=require('./merge.cjs')
function archive(state){
 const id=d=>'texBilingual.delta.'+digest(d.uri.toString())
 const cache=new Map()
 function entries(d){
  const k=id(d)
  if(!cache.has(k))cache.set(k,new Map(state.get(k,[])))
  return cache.get(k)
 }
 function persist(d){
  const map=entries(d)
  return state.update(id(d),map.size?[...map]:undefined)
 }
 function lookup(d,index,en){
  const row=entries(d).get(index)
  return row&&row.hash===digest(en)?row:undefined
 }
 function base(d,index,b,prior=b){
  const r=lookup(d,index,prior.en)
  if(r)return {note:r.note,en:r.original??prior.en,authored:r.authored,decisions:r.decisions,...(r.window?{window:r.window}:{})}
  // The current in-memory snapshot predates any unsaved edits. Never
  // transfer a row solely because another paragraph now has its old index.
  return {note:prior.note,en:prior.en}
 }
 function saved(d,old,now,linked=false){
  const map=entries(d),next=new Map()
  const unique=(rows,get)=>{
   const out=new Map()
   rows.forEach((r,i)=>{const k=get(r);if(k)out.set(k,out.has(k)?-1:i)})
   return out
  }
  const keys=[r=>r.en,r=>r.note,r=>JSON.stringify([r.en,r.note])]
  const before=keys.map(k=>unique(old,k)),after=keys.map(k=>unique(now,k))
  now.forEach((b,i)=>{
   const anchors=keys.map((k,j)=>after[j].get(k(b))===i?before[j].get(k(b)):undefined)
   const sameIndex=old.length===now.length&&old[i]&&(old[i].note===b.note||old[i].en===b.en)
   const uniqueSides=[...new Set(anchors.slice(0,2).filter(x=>x>=0))]
   const j=anchors[2]>=0?anchors[2]:sameIndex?i:uniqueSides.length===1?uniqueSides[0]:
    old.length===now.length&&uniqueSides.length===0?i:-1
   if(j<0||!old[j])return
   const prior=old[j],current=lookup(d,j,prior.en)
   if(prior.en===b.en&&prior.note===b.note){if(current)next.set(i,current);return}
   const previous=base(d,j,b,prior)
   const ref=linked?require('./science.cjs').linked(previous,prior,b):previous
   if(ref.en===b.en&&ref.note===b.note&&!ref.authored?.length&&!ref.window&&!ref.decisions&&!current?.undo)return
   next.set(i,{hash:digest(b.en),note:ref.note,original:ref.en!==b.en?ref.en:undefined,
     authored:ref.authored,decisions:ref.decisions,
     ...(ref.window&&prior.en===b.en?{window:ref.window}:{}),
     undo:current&&prior.en===b.en?current.undo:undefined})
  })
  map.clear()
  for(const [i,row] of next)map.set(i,row)
  return persist(d)
 }
 function accepted(d,items){
  for(const b of items)if(b.nextEn!==b.en||b.confirmPair){
   const ref=b.rollback?.ref??(b.merge?merge.approved(b.merge,b.nextEn):{note:b.note,en:b.nextEn})
   const rollback=b.merge?{ref:b.merge.source,en:b.en,note:b.note}:undefined
   entries(d).set(b.index,{hash:digest(b.nextEn),note:ref.note,original:ref.en!==b.nextEn?ref.en:undefined,
    authored:ref.authored,decisions:ref.decisions,rollback,
    undo:!b.rollback&&b.previous&&b.nextEn!==b.en?{before:b.previous,after:b.note,en:b.nextEn,original:b.en}:undefined})
  }
  return persist(d)
 }
 function importRows(d,blocks,refs){
  for(let i=0;i<blocks.length;i++){
   const b=blocks[i],ref=refs[i]
   if(!ref||ref.unconfirmed)continue
   const old=lookup(d,i,b.en)
   const note=ref.note.replace(/\r?\n/g,'')
   if(old&&old.note===note&&(old.original??b.en)===ref.en&&JSON.stringify([old.authored,old.decisions,old.window])===JSON.stringify([ref.authored,ref.decisions,ref.window]))continue
   if(note===b.note&&ref.en===b.en&&!ref.authored?.length&&!ref.decisions&&!ref.window){entries(d).delete(i);continue}
   entries(d).set(i,{hash:digest(b.en),note,original:ref.en===b.en?undefined:ref.en,authored:ref.authored,decisions:ref.decisions,...(ref.window?{window:ref.window}:{})})
  }
  return persist(d)
 }
 return {lookup,base,saved,accepted,importRows}
}
// Workspace mementos can be ephemeral in an extension test host. Keep this
// small journal inside the extension's storage, never in the manuscript tree.
async function storage(ctx,warn=()=>{}){
 const dir=ctx.storageUri||ctx.globalStorageUri
 if(!dir||dir.scheme!=='file')return ctx.workspaceState
 const fs=require('node:fs'),path=require('node:path')
 const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto')
 const keyId='texBilingual.pairHistoryKey.v1'
 const name=k=>path.join(dir.fsPath,k+'.json')
 const unreadable=new Set()
 let key
 try{
  let secret=await ctx.secrets.get(keyId)
  if(!secret){
   await ctx.secrets.store(keyId,randomBytes(32).toString('base64'))
   secret=await ctx.secrets.get(keyId)
  }
  key=Buffer.from(secret,'base64')
  if(key.length!==32)throw Error('no local key')
 }catch{
  warn('系统凭据存储不可用。双语基准仅在本次运行中保留，关闭前请核对。')
  return {get:()=>[],update:async()=>{}}
 }
 const purpose=Buffer.from('linked revisions v1')
 const codec={
  seal(text){
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
   cipher.setAAD(purpose)
   const bytes=Buffer.concat([cipher.update(text,'utf8'),cipher.final()])
   return Buffer.concat([iv,cipher.getAuthTag(),bytes])
  },
  open(buf){
   const data=Buffer.from(buf),decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
   decipher.setAAD(purpose);decipher.setAuthTag(data.subarray(12,28))
   return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8')
  }
 }
 return {
  codec,
  get(k){
   try{
    const file=JSON.parse(fs.readFileSync(name(k),'utf8'))
    let rows=file
    // Old hash/note journals are upgraded on their next change.
    if(!Array.isArray(file)){
     if(file.version!==1)throw Error('unsupported format')
     const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(file.iv,'base64'))
     decipher.setAAD(Buffer.from(k));decipher.setAuthTag(Buffer.from(file.tag,'base64'))
     rows=JSON.parse(Buffer.concat([decipher.update(Buffer.from(file.data,'base64')),decipher.final()]).toString('utf8'))
    }
    if(!Array.isArray(rows)||!rows.every(x=>Array.isArray(x)&&Number.isInteger(x[0])&&typeof x[1]?.note==='string'))throw Error('invalid history')
    return rows
   }catch(e){
    if(e.code!=='ENOENT'){
     unreadable.add(k)
     warn('未能验证本地双语基准。原记录未覆盖，本次修改只在内存中跟踪。')
    }
    return []
   }
  },
  async update(k,rows){
   const dest=name(k)
   if(unreadable.has(k)||(!rows&&!fs.existsSync(dest)))return
   fs.mkdirSync(dir.fsPath,{recursive:true})
   const tmp=dest+'.'+process.pid+'.tmp',iv=randomBytes(12)
   const cipher=createCipheriv('aes-256-gcm',key,iv)
   cipher.setAAD(Buffer.from(k))
   const data=Buffer.concat([cipher.update(JSON.stringify(rows||[]),'utf8'),cipher.final()])
   const sealed=JSON.stringify({version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')})
   fs.writeFileSync(tmp,sealed,{mode:0o600})
   fs.renameSync(tmp,dest)
  }
 }
}
module.exports={modes,reference,archive,storage}
