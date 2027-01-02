'use strict'
const {unit,numeric,fixed,hash,dimensions,normalize}=require('./records.cjs')
const aliases=[
 ['accuracy','准确率','准确度','正确率','acc'],['recall','召回率','查全率'],['precision','精确率','查准率'],
 ['test','test set','testing','测试集','测试'],['validation','validation set','val','验证集'],['train','training','训练集','训练'],
 ['development','dev','开发集'],['primary','main experiment','主实验'],['separate','separate experiment','单独试验','独立试验','单独实验','独立实验'],
 ['runtime','time','duration','elapsed time','耗时','总时间','用时','运行时间'],['latency','延迟','时延'],
 ['recovery','recovery rate','完整恢复率','整消息恢复率','恢复率','exact recovery','full recovery','file recovery'],
 ['ber','bit error rate','误码率'],['fid','fréchet inception distance'],['auc','roc auc','auroc'],
 ['payload','effective payload','载荷','有效载荷'],['throughput','净吞吐','吞吐量'],['delivery rate','交付率'],
 ['mean','average','平均值','均值'],['median','中位数'],['baseline','基线'],['ours','本文方法','本方法']
]
function dictionary(input=''){
 if(typeof input!=='string'||input.length>18000)throw Error('别名表过长。')
 const rows=[]
 for(const [i,s] of input.split(/\r?\n/).entries()){
  if(!s.trim())continue
  const list=s.split(/\s*(?:=>|=|→|\||,|，|\t)\s*/u).map(normalize).filter(Boolean)
  if(list.length<2||list.some(x=>x.length>100)||list.length>32)throw Error('别名表第 '+(i+1)+' 行请写为“原名 = 缩写 | 中文名称”。')
  if(rows.some(r=>r.some(x=>list.includes(x))))throw Error('别名重复，请合并同一组名称。')
  rows.push(list)
 }
 return [...rows,...aliases]
}
function wordsFor(s,dict){
 const n=normalize(s),row=dict.find(x=>x.includes(n))
 return [...new Set([n,...(row||[])])].filter(Boolean)
}
function has(hay,term){
 if(!term)return false
 let i=-1
 while((i=hay.indexOf(term,i+1))>=0){
  if(/[a-z0-9_]/.test(term[0])&&/[a-z0-9_]/.test(hay[i-1]||''))continue
  if(/[a-z0-9_]/.test(term.at(-1))&&/[a-z0-9_]/.test(hay[i+term.length]||''))continue
  return true
 }
 return false
}
function wordIndex(db,dict,old){
 const map={}
 for(const k of dimensions){
  const values=new Set(db.records.map(r=>normalize(r[k])).filter(Boolean))
  if(k==='split')for(const x of ['test','train','validation','development'])if(![...values].some(t=>wordsFor(x,dict).includes(t)))values.add(x)
  if(values.size>500)throw Error('实验维度过多，请缩小记录集。')
  map[k]=[...values].map(v=>({v,tokens:wordsFor(v,dict)}))
 }
 return map
}
function flags(old,map,src,role,aliases){
 const ctx=normalize(src.replace(/\\(?:textbf|emph|textit|underline)\{([^{}]+)\}/g,'$1').replace(/(?<!\\)~/g,' '))
 const evidence=[],missing=[],wrong=[],multi=[]
 const title={run:'实验',collection:'数据集',metric:'指标',split:'划分',condition:'条件',method:'方法'}
 for(const k of dimensions){
  let options=map[k]
  const want=normalize(old[k])
  if(!want)continue
  let mentions=options.flatMap(({v,tokens})=>tokens.some(t=>has(ctx,t))?[v]:[])
  if(k==='run'&&role){
   const id=normalize(role)
   if(!mentions.includes(id))mentions.push(id)
   if(mentions.length>1&&id===want&&mentions.some(x=>x!==want))wrong.push('段内实验与文件绑定不符')
  }
  if(!mentions.length)missing.push(title[k])
  else if(!mentions.includes(want))wrong.push(title[k])
  else if(mentions.length>1)multi.push(title[k])
  else evidence.push(old[k])
 }
 if(old.denominator){
  const targets=[...ctx.matchAll(/(?:\/|\bout of\b|分母(?:为|是)?|(?:\bn)\s*=)\s*(\d[\d,]*)/g)]
  if(targets.length&&targets.some(m=>Number(m[1].replaceAll(',',''))!==old.denominator))wrong.push('分母')
  else if(targets.length)evidence.push('分母 '+old.denominator)
 }
 return {evidence,missing,wrong,multi,ctx}
}
const tokenPattern=/(?<![a-zA-Z0-9_.])([+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))(?!\d)(?:[ \t~\u00a0]*(\\?%|％|百分点|percentage points?\b|p\.p\.|pp\b|milliseconds?\b|seconds?\b|minutes?\b|hours?\b|msecs?\b|secs?\b|μs\b|µs\b|us\b|ms\b|s\b|min\b|h\b|毫秒|微秒|秒|分钟|小时|(?:bits? per pixel|bits?\/pixel|bpp|dB|fps|px|pixels?|kbits?|mbits?|bits?|bytes?|kB|MB)\b|位\/像素|比特\/像素|比特|位|千比特|兆比特|字节|像素|张|次|行|批|份|个))?/giu
function number(raw,suffix,expected){
 const v=numeric(raw),places=(raw.split('.')[1]||'').length
 const suffix2=suffix?.replace(/^msecs$/i,'ms')
 let u
 try{u=unit(suffix2||'')}catch{return null}
 if(!suffix&&expected.dim==='ratio'&&raw.includes('.')&&Math.abs(v)<=1)u=unit('ratio')
 if(!suffix&&expected.dim==='count'&&Number.isInteger(v))u=unit('count')
 return {raw,suffix,v,unit:u,places}
}
function round(n,places){
 const k=10**places
 return Math.sign(n)*Math.round(Math.abs(n)*k+1e-9)/k
}
function fits(v,t){
 return Math.abs(round(v/t.unit.factor,t.places)-t.v)<=Math.pow(10,-t.places)*1e-5
}
function format(v,t){
 const shown=round(v/t.unit.factor,t.places)
 let s=Math.abs(shown).toFixed(t.places)
 if(t.raw.includes(','))s=s.replace(/^\d+/,x=>x.replace(/\B(?=(\d{3})+(?!\d))/g,','))
 if(/^[+−-]?\./.test(t.raw))s=s.replace(/^0\./,'.')
 return (shown<0?t.raw.startsWith('−')?'−':'-':t.raw.startsWith('+')?'+':'')+s
}
function values(a,b,t,context,prior){
 const point=t.unit.dim==='point'
 const rel=/(?:相对|relative\w*)[^。.!?]{0,36}(?:增加|升|降|提高|改善|变化|增幅|降低|gain|change|increas|reduc|decreas)|(?:relative(?:ly)?|相对)[^。.!?]{0,35}$/i.test(prior)
 const diff=/(?:提升|提高|增加|下降|减少|降低|改善|上升|降低了|增幅|降幅|(?:increase[ds]?|reduce[ds]?|decrease[ds]?|grew|improve[ds]?|by|rose|fell|gain)\s*(?:by)?)\s*(?:了|约|近|about|approximately|of)?\s*$/i.test(prior)&&!/(?:到|至|\bto)\s*$/i.test(prior)
 const decrease=/降低|下降|减少|降幅|reduc|decreas|fell/i.test(prior)
 if(point&&a.unit.dim==='point'&&!rel&&!diff)return {x:a.value,y:b.value,calc:'记录原值（百分点）'}
 if(point||rel||diff){
  if(a.baseline==null||b.baseline==null)return {review:'文中表示增减量，原始记录没有可验证的基线。'}
  const sign=decrease?-1:1,delta=r=>sign*(r.value-r.baseline)
  if(point&&a.unit.dim==='ratio')return {x:delta(a)*100,y:delta(b)*100,calc:'与记录基线之差 × 100（百分点）'}
  if(rel&&t.unit.dim==='ratio'&&(!(a.baseline>0)||!(b.baseline>0)))return {review:'基线非正，无法判断相对变化。' }
  if(rel&&t.unit.dim==='ratio'&&a.baseline>0&&b.baseline>0)return {x:delta(a)/a.baseline,y:delta(b)/b.baseline,calc:'与基线之差 ÷ 基线（相对变化）'}
  if(a.unit.dim==='ratio'&&diff&&!point)return {review:'未说明是百分点还是相对变化，请手工核对。'}
  if(a.unit.dim===t.unit.dim)return {x:delta(a),y:delta(b),calc:'与基线的绝对差'}
 }
 if(t.unit.dim!==a.unit.dim)return {review:'单位不匹配'}
 return {x:a.value,y:b.value,calc:a.unit.id===t.unit.id?'记录原值':'单位换算 · '+a.unit.label+' → '+t.unit.label}
}
function scrub(text){
 return text.replace(/\\(?:cite\w*|\w*ref|label|input|include|addbibresource|bibliography|includegraphics|begin|end|url|href|hspace|vspace)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{[^{}]*\}|\$[^$\n]*\$|\\\(.+?\\\)|\\verb(.).*?\1/g,m=>' '.repeat(m.length))
}
function cut(s){
 for(let j=0;j<s.length;j++){
  if(s[j]==='\\'){j++;continue}
  if(s[j]==='%')return s.slice(0,j)
 }
 return s
}
function positions(text){
 const out=[]
 let verb='',table=false,head=null,zh=false,zone='正文',ln=0
 for(const row of text.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)){
  const body=row[1],line=++ln
  if(!row[0])continue
  if(verb){if(body.includes('\\end{'+verb+'}'))verb='';continue}
  const skip=body.match(/^\s*\\begin\{(equation\*?|align\*?|gather\*?|verbatim\*?|minted|comment|lstlisting|filecontents\*?|thebibliography)\}/)
  if(skip){verb=body.includes('\\end{'+skip[1]+'}')?'':skip[1];continue}
  if(/^\s*\\begin\{abstract\}/.test(body))zone='摘要'
  if(/^\s*\\end\{abstract\}/.test(body))zone='正文'
  const section=body.match(/^\s*\\(?:chapter|(?:sub)*section)\*?\{([^{}]+)\}/)
  if(section)zone=section[1].slice(0,68)
  if(/\\begin\{(?:tabular\*?|tabularx|longtable)\}/.test(body)){table=true;head=null;continue}
  if(/\\end\{(?:tabular\*?|tabularx|longtable)\}/.test(body)){table=false;head=null;continue}
  let start=0
  if(/^\s*%/.test(body)){
   if(/^\s*%\s*中文对照/.test(body))zh=true
   else if(/^\s*%\s*(?:!|TC:)/.test(body))zh=false
   if(!zh)continue
   start=body.match(/^\s*%\s*(?:中文对照[：:\s]*)?/)[0].length
  }else zh=false
  const s=zh?body.slice(start):cut(body)
  if(!s.trim())continue
  const emit=(phrase,offset,ctx,kind)=>{
   const clean=scrub(phrase)
   for(const m of clean.matchAll(tokenPattern)){
    if(/[A-Za-z_]/.test(clean[m.index+m[0].length]||'')&&!m[2])continue
    if(/[A-Za-z_][A-Za-z_0-9]*[-.]$/.test(clean.slice(0,m.index)))continue
    const from=row.index+start+offset+m.index
    const prior=clean.slice(0,m.index).trim().slice(-88)
    if(/\b(?:fig|figure|table|sec|section|eq|equation|ref)\.?\s*$/i.test(prior))continue
    out.push({kind,zone,zh,line,from,to:from+m[1].length,raw:m[1],suffix:m[2]||'',display:m[0],prior,
     context:ctx||clean.slice(Math.max(0,m.index-250),m.index+240),snippet:body.trim().slice(0,430),column:start+offset+m.index+1})
   }
  }
  const cells=table&&s.includes('&')?[...s.matchAll(/(?:^|(?<!\\)&)((?:\\&|[^&])*)/g)]:null
  if(cells?.length>1){
   const values=cells.map(x=>x[1].replace(/\\\\\s*$/,'').trim())
   if(!head&&values.slice(1).some(x=>/[A-Za-z\u4e00-\u9fff]/.test(x)&&!/^[+−-]?\d/.test(x))){head=values;if(!zh)continue}
   for(let j=1;j<cells.length;j++){
    const cell=cells[j],context=[values[0],head?.[j],cell[1]].filter(Boolean).join(' ')
    emit(cell[1],cell.index+1,context,'表格')
   }
  }else{
   for(const m of s.matchAll(/.+?(?:[。！？；;]|[.!?](?=\s|$)|$)/g))emit(m[0],m.index,'',/\\caption\*?\{/.test(s)?'图表标题':zh?'中文注释':'正文')
  }
  if(out.length>30000)throw Error('数字过多，请先缩小项目。')
 }
 return out
}
function inspect(files,db,change,{roles={},aliases:input=''}={}){
 const old=change.old,next=change.next,dict=dictionary(input)
 const map=wordIndex(db,dict,old),all=[]
 let checked=0
 for(const f of files){
  const role=roles[f.name]||''
  for(const pos of positions(f.text)){
   if(++checked>50000)throw Error('项目中的数字过多，请按章节拆分。')
   const t=number(pos.raw,pos.suffix,old.unit)
   if(!t||t.places>12)continue
   const val=values(old,next,t,pos.context,pos.prior)
   const relevant=t.unit.dim===old.unit.dim||t.unit.dim==='point'&&old.unit.dim==='ratio'
   if(!relevant)continue
   const same=val.x!=null&&fits(val.x,t),fresh=val.y!=null&&fits(val.y,t)
   const evidence=flags(old,map,pos.context,role,dict)
   const {wrong,multi,missing}=evidence
   if(!same&&!fresh&&(wrong.length||missing.includes('指标')||missing.includes('数据集')))continue
   if(!same&&!fresh&&old.denominator===t.v&&t.unit.dim!=='ratio')continue
   const notes=[]
   const wording=change.changed&&same&&wrong.length&&pos.prior.match(/(?:同样|同为|一样|相同|保持一致|\balso\b|\blikewise\b|\bthe same\b|\bequally\b)/i)?.[0]
   if(wording)notes.push('该数值需保持原样，更新其他项后请检查“'+wording+'”是否仍然成立')
   let status='match',reason=''
   const output=val.y!=null?format(val.y,t):null
   if(wrong.length){status='other';reason='其他'+wrong.join('、')}
   else if(change.reason){status='review';reason=change.reason}
   else if(multi.length||missing.length){status='review';reason=[multi.length?'同一句有多项'+multi.join('、'):'',missing.length?'缺少'+missing.join('、'):''].filter(Boolean).join('。')}
   else if(val.review){status='review';reason=val.review}
   else if(same&&fresh&&change.changed){status='review';reason='保留原小数位后两个值相同。'}
   else if(fresh){status='current';reason='与目标记录一致'}
   else if(!same){status='mismatch';reason='与所选记录不符，请核对数值含义。'}
   else if(!change.changed){status='current';reason='与记录一致'}
   if(val.y!=null&&Math.abs(round(val.y/t.unit.factor,t.places)-val.y/t.unit.factor)>1e-8)notes.push('按原文保留 '+t.places+' 位小数')
   if(pos.kind==='表格'&&/\\(?:multicolumn|multirow|numrange)\b/.test(pos.context)){status='review';reason='复杂表格列须手工核对。'}
   if(status==='match'&&val.calc&&val.y<0&&/增|升|降|rise|reduc|decreas|increase/i.test(pos.prior)){status='review';reason='变化方向翻转，还需要改动文字。'}
   const id=hash(JSON.stringify([f.name,pos.from,pos.raw,output,change.id])).slice(0,24)
   all.push({...pos,id,file:f.name,status,reason,notes,next:output,calc:val.calc,proof:evidence.evidence,
    wording:wording||null,trace:{source:change.sources,field:db.mapping.value,from:old.raw,to:next.raw}})
   if(all.length>2000)throw Error('相关数字超过 2,000 处，请缩小记录范围。')
  }
 }
 return {items:all,checked,counts:Object.fromEntries(['match','current','review','mismatch','other'].map(k=>[k,all.filter(r=>r.status===k).length]))}
}
function plan(files,items,selected){
 if(!Array.isArray(selected)||!selected.length||selected.length>500||new Set(selected).size!==selected.length)throw Error('请选择 1 至 500 个不重复的位置。')
 const kept=items.filter(r=>selected.includes(r.id))
 if(kept.length!==selected.length||kept.some(r=>r.status!=='match'||r.next==null))throw Error('只能选择当前已匹配、可更新的数值。')
 const rows=[]
 for(const [i,f] of files.entries()){
  const list=kept.filter(x=>x.file===f.name).sort((a,b)=>b.from-a.from)
  if(!list.length)continue
  let result=f.text,last=result.length
  for(const r of list){
   if(result.slice(r.from,r.to)!==r.raw||r.to>last||!/^[+\-−]?(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)$/.test(r.next))throw Error('位置已变化或数字无效，请重新预演。')
   result=result.slice(0,r.from)+r.next+result.slice(r.to);last=r.from
  }
  rows.push({i,result,items:list.map(r=>({line:r.line,column:r.column,value:r.raw,next:r.next,trace:r.trace,calc:r.calc,proof:r.proof,kind:r.kind}))})
 }
 if(rows.reduce((n,r)=>n+r.items.length,0)!==selected.length)throw Error('文件已变化。')
 return rows
}
module.exports={dictionary,flags,positions,inspect,plan,values,format,number}
