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
  else if((file!=='main.tex'||rows.length)&&!/^\\(?:usepackage|newcommand|input|include|documentclass|author)\b/.test(body))
   rows.push({file,section,en:body})
 }
 return rows
}
function reference(mode,files,selected){
 if(mode==='quick')return
 const main=manuscript('main.tex',files['main.tex']||'')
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

// Save one baseline and at most one inverse edit per touched paragraph.
// A different file, reordered paragraph or manual English change invalidates it.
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
 function saved(d,old,now){
  const map=entries(d)
  if(old.length!==now.length){map.clear();return persist(d)}
  now.forEach((b,i)=>{
   if(old[i].en!==b.en)map.delete(i)
   else if(old[i].note!==b.note&&!lookup(d,i,b.en))map.set(i,{hash:digest(b.en),note:old[i].note})
  })
  return persist(d)
 }
 function accepted(d,items){
  for(const b of items)if(b.nextEn!==b.en){
   entries(d).set(b.index,{hash:digest(b.nextEn),note:b.note,
    undo:b.previous?{before:b.previous,after:b.note,en:b.nextEn,original:b.en}:undefined})
  }
  return persist(d)
 }
 return {lookup,saved,accepted}
}
// Workspace mementos can be ephemeral in an extension test host. Keep this
// small journal inside the extension's storage, never in the manuscript tree.
function storage(ctx){
 const dir=ctx.storageUri||ctx.globalStorageUri
 if(!dir||dir.scheme!=='file')return ctx.workspaceState
 const fs=require('node:fs'),path=require('node:path')
 const name=k=>path.join(dir.fsPath,k+'.json')
 return {
  get(k){
   try{
    const rows=JSON.parse(fs.readFileSync(name(k),'utf8'))
    if(Array.isArray(rows)&&rows.every(x=>Array.isArray(x)&&Number.isInteger(x[0])&&typeof x[1]?.note==='string'))return rows
   }catch(e){if(e.code!=='ENOENT')console.warn('TeX: 无法读取本地同步历史，请核对预览。')}
   return []
  },
  async update(k,rows){
   const dest=name(k)
   if(!rows&&!fs.existsSync(dest))return
   fs.mkdirSync(dir.fsPath,{recursive:true})
   const tmp=dest+'.'+process.pid+'.tmp'
   fs.writeFileSync(tmp,JSON.stringify(rows||[]),{mode:0o600})
   fs.renameSync(tmp,dest)
  }
 }
}
module.exports={modes,reference,archive,storage}
