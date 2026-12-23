'use strict'
// A numbered Chinese block may be one old paragraph. Only split at a
// complete ordered sequence of markers, never at decimal points.
const numbered=/^(?:[(（](\d+)[)）]|(\d+)(?:[、)）]|[.．](?!\d)))\s*(.+)$/u
function detect(b){
 if(b.abstract||!b.parts||/^\s*\\item\b/.test(b.en))return
 const lead=[],items=[]
 for(const part of b.parts){
  const match=part.match(numbered)
  if(!match){
   if(items.length)items[items.length-1]+=part
   else lead.push(part)
  }else{
   if(Number(match[1]||match[2])!==items.length+1)return
   items.push(match[3])
  }
 }
 if(items.length>=2&&items.length<=8)return {lead:lead.join(''),items}
}
const intro=/^(?:the (?:main )?contributions of this (?:paper|work) are(?: as follows)?|our (?:main )?contributions are(?: as follows)?|we make (?:two|three|four|five|six|seven|eight|the following) (?:main )?contributions)[.:]?$/i
const ordinals='first second third fourth fifth sixth seventh eighth'.split(' ')
function separate(b,layout){
 let en=require('./core').percentages(b.en.trim())
 if(/(^|[^\\])%|\\(?:begin|end|item)\b/.test(en))throw Error('请先核对本段中的 LaTeX 注释或列表环境。')
 // Remove the redundant English lead only for the exact repeated construction.
 en=en.replace(/^the (?:main )?contributions of this paper are:\s*(?=we make (?:two|three|four|five|six|seven|eight) contributions[.:])/i,'')
 const marks=[...en.matchAll(/(?:^|(?<=[.:;!?])\s+)(?:(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth)(?:ly)?,\s+|\((\d+)\)\s*|(\d+)[.)]\s+)/gi)]
 if(!marks.length&&intro.test(en)&&layout.lead&&/贡献/.test(layout.lead))return {lead:en}
 if(marks.length!==layout.items.length||marks.some((m,i)=>m[1]?m[1].toLowerCase()!==ordinals[i]:Number(m[2]||m[3])!==i+1))
  throw Error('未能一一对应中英文编号。请核对 First, Second, Third, 或 1. 2. 3. 等英文分项，已有英文将保留。')
 const lead=en.slice(0,marks[0].index).trim()
 if(!!lead!==!!layout.lead)throw Error('请核对列表前的中英文引导句。')
 const items=marks.map((m,i)=>{
  const s=en.slice(m.index+m[0].length,marks[i+1]?.index).trim()
  if(!s)throw Error('英文分项为空，请核对。')
  return s.replace(/^(we|our|the|for|on|in|with|this|a|an|to|under|by|it|these)\b/,w=>w[0].toUpperCase()+w.slice(1))
 })
 return {lead,items}
}
// Only allow prose, percentages and simple inline math in freshly generated
// list bodies. TeX commands in a note never become executable by copying it.
function safe(s){
 const clean=s.replace(/(\d)\s*\\?[%％]/g,'$1\\%')
 const plain=clean.replace(/\\%|\\\([A-Za-z0-9 +*/=.,()_-]+\\\)|\$[A-Za-z0-9 +*/=.,()_-]+\$/gu,'')
 if(!s.trim()||/[\\%{}$#&_^~\x00-\x1f]/u.test(plain))throw Error('列表含复杂命令或非数值百分号，请单独核对后再拆分。')
 return clean
}
function tasks(layout,b){
 return layout.items.map((note,index)=>({index,note,en:safe(note),zh:note,englishOnly:true,
  start:b.start,line:b.line,validationMode:'review',translateList:true}))
}
function bodies(ask,results){
 const {facts,structuralTokens}=require('./core')
 return ask.map((b,i)=>{
  const r=results[i]
  if(r?.blocked)throw Error(r.blocked)
  const en=safe(r?.nextEn||'')
  const values=s=>JSON.stringify(facts(s).sort())
  if(/\p{Script=Han}/u.test(en)||!/[A-Za-z]/.test(en)||numbered.test(en)||
     values(en)!==values(b.en)||JSON.stringify(structuralTokens(en))!==JSON.stringify(structuralTokens(b.en)))
   throw Error('第 '+(i+1)+' 条的语言、编号、公式或数字与注释不符，请核对。')
  return en
 })
}
function assemble(layout,english,eol){
 const lines=[]
 if(layout.lead)lines.push('% 中文对照','% '+layout.lead,english.lead)
 lines.push('\\begin{enumerate}')
 layout.items.forEach((note,i)=>lines.push('% 中文对照','% '+note,'\\item '+english.items[i]))
 lines.push('\\end{enumerate}')
 return lines.join(eol)
}
// A legacy Chinese manuscript may still have one paragraph where the
// English manuscript now has a lead and a numbered list. Match only an
// unambiguous list followed by the same structural anchor in both files.
function bridge(a,b,en,classify){
 const {parse}=require('./core')
 const blocks=parse(en),byLine=new Map(blocks.map((x,index)=>[x.line,{...x,index}]))
 const aligned=[]
 for(let i=0;i<a.length;i++){
  const j=aligned.length,old=b[j]
  if(!old)return
  if(intro.test(a[i].value.trim())&&a[i+1]?.value.trim()==='\\begin{enumerate}'&&
     b[j+1]?.value.trim()!=='\\begin{enumerate}'&&/^\s*[\p{Script=Han}]/u.test(old.value)&&!/[\\%{}$#&^_]/.test(old.value)){
   let k=i+2
   while(/^\s*\\item\s+/.test(a[k]?.value||''))k++
   if(k-i<4||k-i>10||a[k]?.value.trim()!=='\\end{enumerate}')return
   if(!a[k+1]||!b[j+1]||!/^\\(?:begin|section|subsection|end)\b/.test(a[k+1].value.trim())||classify(a[k+1].value)!==classify(b[j+1].value))return
   const list=[a[i],...a.slice(i+2,k)].map(r=>byLine.get(r.index))
   if(list.some(x=>!x?.note)||!/贡献/.test(list[0].note))return
   aligned.push({...a[i],list})
   i=k
  }else aligned.push(a[i])
 }
 if(aligned.length!==b.length||aligned.some((r,i)=>classify(r.value)!==classify(b[i].value)))return
 const map=new Map()
 aligned.forEach((r,i)=>{
  if(r.list)for(const x of r.list)map.set(x.line,{...b[i],list:r.list})
  else map.set(r.index,b[i])
 })
 return map
}
function chinese(list,eol){
 return [safe(list[0].note),'\\begin{enumerate}',...list.slice(1).map(b=>'\\item '+safe(b.note)),'\\end{enumerate}'].join(eol)
}
module.exports={detect,separate,tasks,bodies,assemble,bridge,chinese}
