'use strict'
const {structuralTokens}=require('./core')
const {split}=require('./sentences')
const clean=s=>s.replace(/\\?[%％]/g,'%')
const tokens=s=>[...s.matchAll(/[A-Za-z]+(?:[-_][A-Za-z]+)*|[+-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?%?/g)].map(m=>m[0])
function literal(b){
 if(!b.previous||b.rewriteAbstract||b.validationMode!=='review')return
 const before=clean(b.previous),after=clean(b.note)
 const old=tokens(before),now=tokens(after)
 if(old.length!==now.length)return
 const i=old.findIndex((x,i)=>x!==now[i])
 if(i<0)return
 const from=old[i],to=now[i],number=/\d/.test(from)
 if(number!==/\d/.test(to)||from.endsWith('%')!==to.endsWith('%'))return
 if(!number&&(!/[A-Z]/.test(from)||!/^[a-zA-Z][a-zA-Z-]*$/.test(to)))return
 if(before.replaceAll(from,to)!==after)return
 const n=old.filter(t=>t===from).length
 if(number&&n!==1||before.split(from).length-1!==n)return
 const en=clean(b.en)
 if(tokens(en).filter(t=>t===from).length!==n||en.split(from).length-1!==n)return
 if(!number&&new RegExp('(?:[a-zA-Z0-9_-]'+from+'|'+from+'[a-zA-Z0-9_-])').test(en))return
 if(number&&new RegExp('[a-zA-Z0-9_.+-]'+from.replace(/[.+]/g,'\\$&')+'(?![0-9])').test(en))return
 const next=b.en.replaceAll(from.replace('%','\\%'),to.replace('%','\\%'))
 if(next===b.en||JSON.stringify(structuralTokens(next))!==JSON.stringify(structuralTokens(b.en)))return
 return next
}

// Only handle whole sentence insertions and deletions. If sentence alignment
// is uncertain, let the model identify the exact source span for deletion.
function operation(b){
 if(!b.previous||b.previous===b.note||!b.englishOnly||b.rewriteAbstract||/^\s*\\item\b/.test(b.en))return
 const old=split(b.previous,false),next=split(b.note,false),en=split(b.en,true)
 if(!old.length||!next.length||!en.length||old.length===next.length)return
 const add=next.length>old.length
 const [long,short]=add?[next,old]:[old,next]
 let i=0
 while(i<short.length&&long[i].text===short[i].text)i++
 const diff=long.length-short.length
 if(short.slice(i).some((s,j)=>s.text!==long[i+diff+j].text))return
 const delta=long.slice(i,i+diff).map(t=>t.text).join('')
 if(/[\\{}$&~]/.test(delta.replace(/\\%/g,'')))return
 const w=b.editWindow
 if(w?.kind==='shared')return
 if(w?.kind==='insert'&&add)return {kind:'insert',delta,at:w.side==='before'?w.from:w.to}
 if(w?.kind==='remove'&&!add&&en[w.start]?.start===w.from&&en[w.end]?.end===w.to){
  return {kind:'remove',delta,first:w.start===0,last:w.end===en.length-1,aligned:{start:w.start,count:w.end-w.start+1}}
 }
 if(add){
  if(i>0&&i!==old.length&&en.length!==old.length)return
  return {kind:'insert',delta,at:i===old.length?b.en.length:en[i].start}
 }
 return {kind:'remove',delta,first:i===0,last:i+diff===old.length,
  aligned:old.length===en.length?{start:i,count:diff}:undefined}
}
function splice(b,answer){
 const op=b.operation
 if(!op||!answer.trim())return answer
 const s=answer.trim()
 if(op.kind==='insert'){
  const left=b.en.slice(0,op.at).trimEnd(),right=b.en.slice(op.at).trimStart()
  if((!left||s.startsWith(left+' '))&&(!right||s.endsWith(' '+right)))return s
  if(s.includes(b.en.trim()))throw Error('新增句的建议重复了原文，请重试。')
  return [left,s,right].filter(Boolean).join(' ')
 }
 const en=split(b.en,true)
 for(let i=0;i<en.length;i++){
  for(let j=i;j<en.length;j++){
   const exact=b.en.slice(en[i].start,en[j].end)
   const kept=[b.en.slice(0,en[i].start).trimEnd(),b.en.slice(en[j].end).trimStart()].filter(Boolean).join(' ')
   if(!kept||op.first!==(i===0)||op.last!==(j===en.length-1))continue
   if(op.aligned&&(i!==op.aligned.start||j-i+1!==op.aligned.count))continue
   // Accept either response convention only if it yields the same
   // position-checked deletion. Never delete a returned retained prefix.
   if((s===exact||s===kept)&&b.en.indexOf(exact)===b.en.lastIndexOf(exact))return kept
  }
 }
 throw Error('未能在原英文中唯一定位应删除的整句。请选中该段重试，或关闭句子优先后按段同步。')
}
module.exports={literal,operation,splice}
