'use strict'
const {createHash}=require('node:crypto')
const {validate}=require('./core')
const digest=value=>createHash('sha256').update(value).digest('hex')
const clean=s=>s.trim().replace(/\\?%/g,'\\%')

// Use the author's wording locally. Never trust model-generated Chinese for write-back.
function project(b,terms=[]){
 const saved=b.zh.trim(),note=clean(b.note)
 if(!note)throw Error('中文注释为空')
 const check=value=>{
  if(value===saved)return b.zh
  const candidate=b.zh.slice(0,b.zh.indexOf(saved))+value+b.zh.slice(b.zh.indexOf(saved)+saved.length)
  validate({...b,chineseBatch:true},{en:b.en,zh:candidate},terms)
  return candidate
 }
 if(b.legacyList)throw Error('中文稿仍为单段。请点击「更新中文稿」预览整组编号。')
 if(note===saved)return b.zh
 if(/^\\item\s+/.test(saved)&&!/^\\item\b/.test(note))return check('\\item '+note)
 if(b.abstract&&(b.rewriteAbstract||b.rewriteChinese))return check(note)
 // Captions, titles and headers may be plain text in the comment.
 const wrapper=saved.match(/^(\\(?:caption|title|section|subsection|subsubsection|paragraph|emph|textbf)\*?\{)(.*?)(\}(?:\s*\\label\{[^{}]+\})?)$/u)
 let s=note
 const original=wrapper?wrapper[2]:saved
 for(const [,token,key] of original.matchAll(/(~?\\(?:cite[a-zA-Z]*|[a-zA-Z]*ref)\{([^{}]+)\})/g)){
  if(!s.includes('['+key+']'))continue
  const marker='['+key+']'
  const pos=s.indexOf(marker)
  const left=s.slice(0,pos)
  s=(token.startsWith('~')?left.trimEnd():left)+token+s.slice(pos+marker.length)
 }
 if(wrapper&&!s.startsWith(wrapper[1]))s=wrapper[1]+s+wrapper[3]
 if(/\\(?:input|include|includegraphics|bibliography|begin|end)\b/.test(saved))throw Error('需手动核对文件引用或环境')
 return check(s)
}

// Store only fingerprints, never manuscript text. An entry is acknowledged on Chinese save.
function tracker(state){
 const key=d=>'texBilingual.zh.pending.'+digest(d.uri.toString())
 const cache=new Map()
 function entries(d){
  const k=key(d)
  if(!cache.has(k))cache.set(k,new Map(state.get(k,[])))
  return cache.get(k)
 }
 function mark(d,blocks,ack=false){
  if(!blocks.length)return Promise.resolve()
  const m=entries(d)
  for(const b of blocks){
   if(ack)m.delete(b.index)
   else m.set(b.index,digest(b.note))
  }
  return state.update(key(d),m.size?[...m]:undefined)
 }
 function select(d,blocks,previous){
  const m=entries(d)
  const selected=blocks.map((b,index)=>({...b,index})).filter(b=>
   m.get(b.index)===digest(b.note) ||
   (previous?.length===blocks.length&&previous[b.index]?.note!==b.note))
  const stale=[...m].filter(([i,h])=>!blocks[i]||digest(blocks[i].note)!==h).length
  return {selected,stale}
 }
 return {select,mark}
}
module.exports={project,tracker}
