'use strict'
const {validate,signature,location}=require('./core')

// Retain offsets so spaces and every unselected byte survive reconstruction.
function split(text,en){
 const pieces=[]
 let start=0
 const ends=en?/[.?!](?=\s|$)/gu:/[。！？]/gu
 for(const m of text.matchAll(ends)){
  const end=m.index+1
  if(en&&/(?:\b(?:figs?|eqs?|sec|tab|dr|mr|mrs|prof|al|etc|vs|no|approx)|\b[A-Z]|(?:\b\w\.)+\w)\.$/i.test(text.slice(start,end)))continue
  const prefix=text.slice(start,end).match(/^\s*/)[0].length
  pieces.push({start:start+prefix,end,text:text.slice(start+prefix,end)})
  start=end
 }
 if(text.slice(start).trim())return []
 return pieces
}
const plain=s=>!/[\\{}[\]$&#^_~|%]/.test(s.replace(/\\%/g,''))
const normalized=s=>s.replace(/\\%/g,'%').trim()
const numbers=s=>JSON.stringify(normalized(s).match(/[+-]?\d+(?:[.,]\d+)*/g)||[])

function targets(b){
 if(!b.previous||b.previous===b.note)return
 const [before,notes,zh,en]=[b.previous,b.note,b.zh,b.en].map((t,i)=>split(t,i===3))
 if(!en.length||[before,notes,zh].some(x=>x.length!==en.length))return
 if(b.editWindow&&(b.editWindow.start!==b.editWindow.end||before[b.editWindow.start]?.text===notes[b.editWindow.start]?.text))return
 const selected=[]
 for(let i=0;i<en.length;i++){
  if(before[i].text!==notes[i].text){
   if(![before[i],notes[i],zh[i],en[i]].every(x=>plain(x.text))||
      normalized(before[i].text)!==normalized(zh[i].text)||
      numbers(before[i].text)!==numbers(notes[i].text)||
      numbers(en[i].text)!==numbers(zh[i].text))return
   selected.push({en:en[i],zh:zh[i],item:{index:b.index,span:en[i],parent:{en:b.en,previous:b.previous,note:b.note},line:b.line,start:b.start,sourceName:b.sourceName,validationMode:b.validationMode,englishOnly:b.englishOnly,previous:before[i].text,
    note:notes[i].text,en:en[i].text,zh:zh[i].text}})
  }
 }
 if(selected.length)return selected
}
function plan(items,first=true){
 const units=[],groups=[]
 let sentences=0,paragraphs=0
 for(const b of items){
  const selected=first&&!b.merge&&!b.rewriteAbstract&&targets(b.previous?b:{...b,previous:b.zh})
  if(!selected){
   groups.push({id:units.push(b)-1})
   paragraphs++
  }else{
   sentences+=selected.length
   groups.push({parts:selected.map(p=>({...p,id:units.push(p.item)-1}))})
  }
 }
 return {items,groups,units,sentences,paragraphs}
}
// A sentence request may come back wrapped in its parent paragraph. Only
// extract the edit when all neighboring text matches the original anchors.
function unwrap(b,value){
 if(!b.span||!b.parent)return value
 const {start,end}=b.span,source=b.parent.en,reply=value.trim()
 const left=source.slice(0,start),right=source.slice(end)
 if(!left&&!right)return value
 if(reply.startsWith(left)&&reply.endsWith(right)&&reply.length>left.length+right.length)
  return reply.slice(left.length,reply.length-right.length).trim()
 const outside=split(source,true).filter(s=>s.start!==start)
 if(outside.some(s=>s.text!==b.en&&reply.includes(s.text)))
  throw Error('模型返回了目标句以外的原句，无法安全拆分。请重试或在设置中关闭句子优先后整段预览。')
 return value
}
function verify(items,rows,terms){
 if(!Array.isArray(rows)||rows.length!==items.length)
  throw Error('模型返回数量异常。请求 '+items.length+' 项，收到 '+(Array.isArray(rows)?rows.length:'无法识别的格式')+'。为避免错配，本次未写入。请减少选区后重试。')
 if(new Set(rows.map(r=>r?.id)).size!==items.length)throw Error('模型返回重复的条目编号，无法确定段落对应关系。请缩小选区后重试。')
 return items.map((b,id)=>{
  try{
  const a=rows.find(row=>row?.id===id)
  const missing=['en','conflict',...(b.englishOnly?[]:['zh'])].filter(field=>typeof a?.[field]!=='string')
  if(missing.length)throw Error(location(b,'en')+' · 模型回复缺少'+(!a?'编号 '+id+' 的条目':'有效字段 '+missing.join('、'))+'。请重新同步该段。')
  if(b.englishOnly){
   let en
   try{en=b.operation?require('./delta').splice(b,a.en):unwrap(b,a.en)}
   catch(e){return {...b,blocked:location(b,'en')+' · '+e.message}}
   try{require('./ranges').outside(b,en)}catch(e){return {...b,blocked:location(b,'en')+' · '+e.message}}
   return validate(b,{...a,en,zh:b.zh},terms)
  }
  const literal=b.note.replace(/\\?%/g,'\\%')
  const zh=plain(b.note)&&plain(b.zh)&&signature(literal,terms)===signature(b.zh,terms)?literal:a.zh
  const result=validate(b,{...a,zh},terms)
  if(b.previous&&normalized(b.previous)!==normalized(b.note)&&b.en.trim()===a.en.trim())
   throw Error('第 '+(b.line+1)+' 行的英文未更新，已停止写回。请核对后重试或使用 Codex 润色。')
  return result
  }catch(e){
   if(b.validationMode!=='review'||!b.englishOnly||!e.reason)throw e
   return {...b,blocked:e.message}
  }
 })
}
function restore(job,rows,terms){
 const edits=verify(job.units,rows,terms)
 return job.items.map((item,i)=>{
  const group=job.groups[i]
  if(!group.parts)return edits[group.id]
  const pieces=group.parts.map(part=>edits[part.id])
  const blocked=pieces.find(x=>x.blocked)
  if(blocked)return {...item,blocked:blocked.blocked}
  const result={zh:item.zh}
  for(const key of (item.englishOnly?['en']:['en','zh'])){
   let line=item[key]
   for(const part of [...group.parts].reverse()){
    const {start,end}=part[key]
    const replacement=edits[part.id][key==='en'?'nextEn':'nextZh'].trim()
    line=line.slice(0,start)+replacement+line.slice(end)
   }
   result[key]=line
  }
  try{
   const checked=validate(item,result,terms)
   const notes=pieces.flatMap(e=>e.warnings||[]).filter(s=>s.includes('模型提示')||s.includes('转义为'))
   checked.warnings.push(...notes)
   return checked
  }catch(e){
   if(item.validationMode!=='review'||!item.englishOnly||!e.reason)throw e
   return {...item,blocked:e.message}
  }
 })
}
module.exports={plan,restore,verify,split}
