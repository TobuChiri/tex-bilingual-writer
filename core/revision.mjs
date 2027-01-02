import alignment from './align.cjs'
import merge from './merge.cjs'
import science from './science.cjs'
import {countWords, same} from './document.mjs'

const norm=s=>s.replace(/\r\n?/g,'\n')
const compact=s=>norm(s).replace(/\s+/g,'')
const lock=/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|href|includegraphics|input|include|begin|end|bibliography|texttt|verb)\*?(?:\[[^\]\n]*\])*\{(?:[^{}]|\{[^{}]*\})*\}|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])*\$|\\(?:[a-zA-Z@]+\*?|\S| )|[{}%#&_$^~<>|]|[≤≥±×÷−]/gu
const number=/(?<![A-Za-z0-9_.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?(?![A-Za-z0-9_])/g
export const signature=s=>norm(s).match(lock)||[]
// Escaped percent units and typographic spacing are editable in prose.
// Commands enclosing math or references remain indivisible tokens. An
// unescaped percent is a TeX comment marker and remains structural.
function compatible(before,after){
 const prose=new Set(['\\%','~','\\,','\\ ','\\!','\\;','\\:'])
 const tokens=x=>signature(x).filter(t=>!prose.has(t))
 return arraySame(tokens(before),tokens(after))
}
export const quantities=s=>s.match(number)||[]
const arraySame=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const rolePairs=[
  [/训练/i,/\btrain(?:ing|ed|s)?\b/i,'训练'],
  [/评估|评测/i,/\b(?:evalua\w*|assess\w*)\b/i,'评估'],
  [/测试/i,/\btest\w*\b/i,'测试'],
  [/验证/i,/\bvalidat\w*\b/i,'验证'],
  [/去重|重复/i,/\b(?:duplicat\w*|deduplicat\w*)\b/i,'去重'],
  [/抽样|采样|抽取/i,/\b(?:sampl\w*|select\w*|drew|draw\w*)\b/i,'抽样'],
  [/保留|预留|另留/i,/\b(?:reserv\w*|keep|kept|retain\w*)\b/i,'保留'],
  [/保存/i,/\b(?:sav\w*|stor\w*)\b/i,'保存'],
  [/每[一各个]*类/i,/\b(?:per|each)\s+(?:class|category)\b/i,'每类'],
  [/总[共计]|一共/i,/\b(?:in total|overall|total)\b/i,'总量'],
  [/中位/i,/\bmedian\b/i,'中位数'],
  [/均值|平均/i,/\b(?:mean|average)\b/i,'均值'],
  [/准确率/i,/\baccuracy\b/i,'准确率'],
  [/精确率/i,/\bprecision\b/i,'精确率'],
  [/召回/i,/\brecall\b/i,'召回率'],
  [/损失/i,/\bloss\b/i,'损失'],
  [/分别/i,/\brespectively\b/i,'分别'],
  [/时间|耗时/i,/\b(?:time|seconds|minutes|latency)\b/i,'时间'],
  [/随机种子|种子值/i,/\b(?:random|fixed|rng|initialization)\s+seeds?\b/i,'随机种子'],
  [/复现/i,/\breproduc\w*\b/i,'可复现性'],
  [/超参数/i,/\bhyperparameters?\b/i,'超参数'],
  [/学习率/i,/\blearning[- ]rate\b/i,'学习率'],
  [/批量大小|批大小/i,/\bbatch[- ]size\b/i,'批量大小'],
  [/置信区间/i,/\bconfidence[- ]intervals?\b/i,'置信区间'],
  [/原图/i,/\boriginal\w*\b/i,'原图']
]
export function sentences(s,zh=false) {
  const spans=[]
  const opaque=[...s.matchAll(lock)]
  let skip=0, head=0
  const push=end=>{
    const raw=s.slice(head,end),body=raw.trim()
    if(body){const from=head+raw.indexOf(body);spans.push({from,to:from+body.length,text:body})}
    head=end
  }
  for(let i=0;i<s.length;i++){
    if(opaque[skip]?.index===i){i+=opaque[skip++][0].length-1;continue}
    if(zh&&/[。！？]/.test(s[i])){push(i+1);continue}
    if(!/[.?!]/.test(s[i]) || (i+1<s.length&&!/\s/.test(s[i+1])))continue
    if(/(?:\b(?:figs?|dr|mr|sec|tab|eqs?|no|vs|al|prof|ref|approx)|e\.g|i\.e|\b[A-Z])\.$/i.test(s.slice(Math.max(0,i-12),i+1)))continue
    push(i+1)
  }
  push(s.length)
  return spans
}
function delta(a,b) {
  let left=0, right=0
  while(left<a.length&&left<b.length&&a[left].text===b[left].text)left++
  while(right<a.length-left&&right<b.length-left&&a[a.length-right-1].text===b[b.length-right-1].text)right++
  return {left,right,old:a.slice(left,a.length-right),now:b.slice(left,b.length-right)}
}
function score(zh,en) {
  const evidence=[]
  for(const [a,b,label] of rolePairs)if(a.test(zh)&&b.test(en))evidence.push(label)
  for (const k of new Set(zh.match(/[A-Za-z][A-Za-z0-9-]+|[0-9]+(?:\.[0-9]+)?/g)||[])){
    if (/^\d/.test(k)?(en.match(/\d+(?:\.\d+)?/g)||[]).includes(k):en.includes(k))evidence.push(k)
  }
  const a=science.roles(science.terms(zh)),b=science.roles(science.terms(en))
  for(const k of science.common(a,b,['data','metric','rank','stat','setup','method','split'])){
    const word=science.tag(a[k])
    if(!evidence.includes(word))evidence.push(word)
  }
  return evidence
}
export function rangeFor(en,start,end) {
  const spans=sentences(en)
  if(!spans.length || start<0 || end<start || end>=spans.length) throw Error('请重新选择英文范围。')
  return {from:spans[start].from,to:spans[end].to,start,end,why:'作者选择第 '+(start+1)+(start!==end?'–'+(end+1):'')+' 句',type:'manual'}
}
export function locate(ref,p) {
  const a=sentences(ref.note,true), b=sentences(p.note,true), en=sentences(p.en)
  const d=delta(a,b),before=d.old.map(x=>x.text).join(''),after=d.now.map(x=>x.text).join('')
  const candidates=en.map((s,i)=>({...s,i,hits:score(before||after,s.text)}))
  const all={from:0,to:p.en.length,start:0,end:Math.max(0,en.length-1)}
  const result={type:'ambiguous',why:'无法可靠定位。请选择英文范围，或明确选择整段。',candidates,change:{before,after},...all}
  if(!p.en.trim())return {...result,type:'empty',why:'需要英文原文，请先补充正文。'}
  if(ref.unconfirmed)return {...result,why:'两侧的段落来源不确定，请先认可当前配对或手选范围。'}
  if(!before&&!after)return {...result,type:'same',why:'中文与上次确认的内容相同。需要重新翻译时请选择整段。'}
  if(en.length===1)return {...result,type:'single',why:'本段仅有一个英文句子。'}
  const confirmed=ref.window&&ref.en===p.en&&ref.window.zhCount===a.length&&a.length===b.length?ref.window:null
  const window=alignment.align(a,b,en,score,confirmed)
  if(window?.ambiguous)return {...result,why:window.why}
  if(window){
    const {start,end}=window
    return {...result,...rangeFor(p.en,start,end),...window,type:'anchored'}
  }
  if(!before&&after)return {...result,why:'新增中文句子，选择相邻英文句作为插入依据。'}
  const order=[...candidates].sort((x,y)=>y.hits.length-x.hits.length)
  if(d.old.length===1&&order[0].hits.length>order[1].hits.length) {
    const top=order[0]
    return {...result,...rangeFor(p.en,top.i,top.i),type:'anchored',why:'第 '+(top.i+1)+' 句匹配 '+top.hits.join('、')+'。'}
  }
  return {...result,why:d.old.length>1?'中文涉及多句，请手选对应的英文区间。':'候选句证据相近，请选择要修改的英文范围。'}
}
const nouns='sample|image|model|example|row|file|class|batch|group|trial|case|epoch|minute|second|iteration|experiment|item|category|pixel|label|step|frame|layer|parameter|dataset|participant|record|sentence|word|object|video'
const plurals=Object.fromEntries(nouns.split('|').map(s=>[s,s==='category'?'categories':/s$|ch$/.test(s)?s+'es':s+'s']))
const inflect=new RegExp('^(\\s+)('+[...Object.keys(plurals),...Object.values(plurals)].join('|')+')\\b(?:([ \\t]+)(is|are|was|were|has|have)\\b)?','i')
const verbs={is:['is','are'],are:['is','are'],was:['was','were'],were:['was','were'],has:['has','have'],have:['has','have']}
const caseLike=(old,s)=>/^[A-Z]/.test(old)?s[0].toUpperCase()+s.slice(1):s
export function numeric(ref,p,scope) {
  const a=quantities(ref.note), b=quantities(p.note)
  const mask=s=>compact(s.replace(number,'#'))
  if(mask(ref.note)!==mask(p.note)||a.length!==b.length)return
  const changed=a.flatMap((v,i)=>v===b[i]?[]:[i])
  if(changed.length!==1)return
  const i=changed[0],old=a[i],next=b[i],text=p.en.slice(scope.from,scope.to)
  const matches=[...text.matchAll(number)].filter(m=>m[0]===old)
  if(matches.length!==1)return {reason:matches.length?'所选范围内有多个相同数值，请缩小范围或手改英文。':'当前英文范围内找不到原数值，请核对英文独立修改。'}
  const at=matches[0].index, tail=text.slice(at+old.length)
  if(/[-–—−+<>≈±]\s*$/.test(text.slice(0,at))||/^\s*[-–—±]/.test(tail))return {reason:'数值位于范围、比较或带符号的表达式中，请手动确认。'}
  let original=old, replacement=next, label='本地数字替换'
  const singular=Number(next.replaceAll(',',''))===1
  const oldOne=Number(old.replaceAll(',',''))===1
  if (oldOne!==singular&&!/^\s*(?:\\?%|ms\b|kg\b|mm\b|cm\b|s\b|MB\b|GB\b|Hz\b)/.test(tail)) {
    const m=inflect.exec(tail)
    if(!m)return {reason:'数字跨过单复数边界，未识别相邻名词，请核对语法。'}
    const stem=Object.keys(plurals).find(k=>k===m[2].toLowerCase()||plurals[k]===m[2].toLowerCase())
    original+=m[0]
    replacement+=m[1]+caseLike(m[2],singular?stem:plurals[stem])
    if(m[4])replacement+=m[3]+caseLike(m[4],verbs[m[4].toLowerCase()][singular?0:1])
    label='本地数字与单复数'
  }
  const pos=scope.from+at
  return {label,edits:[{from:pos,to:pos+original.length,old:original,new:replacement}]}
}
export function mapEdits(en,scope,rows) {
  if(!Array.isArray(rows)||rows.length>40)throw Error('返回的修改列表无效，请缩小范围重试。')
  const target=en.slice(scope.from,scope.to)
  return rows.map(row=>{
    if(typeof row?.old!=='string'||!row.old.trim()||typeof row.new!=='string'||row.new.includes('\0')||row.new.length>80000)throw Error('每个替换必须提供有效的英文原片段与新片段。')
    const old=norm(row.old), area=norm(target)
    const i=area.indexOf(old)
    if(i===-1)throw Error('原片段与所选范围不一致，建议已失效。请核对英文或缩小选区。')
    if(area.indexOf(old,i+1)!==-1)throw Error('原片段在范围内不唯一，无法判断要改哪一处。请缩小选区。')
    function original(x){
      let pos=0
      for(let n=0;n<x;n++,pos++)if(target[pos]==='\r'&&target[pos+1]==='\n')pos++
      return scope.from+pos
    }
    const from=original(i),to=original(i+old.length)
    const newline=target.match(/\r\n?|\n/)?.[0]||en.match(/\r\n?|\n/)?.[0]||'\n'
    return {from,to,old:en.slice(from,to),new:norm(row.new).replace(/(\d)%/g,'$1\\%').replaceAll('\n',newline)}
  }).filter(e=>e.old!==e.new)
}
export function applyEdits(en,scope,edits) {
  if(!edits.length)throw Error('没有可采纳的变更。当前英文可能已表达中文意思。')
  if(!Number.isInteger(scope.from)||!Number.isInteger(scope.to)||scope.from<0||scope.to>en.length||scope.from>=scope.to)throw Error('英文范围已失效。')
  let head=0, result=''
  for (const e of [...edits].sort((a,b)=>a.from-b.from)) {
    if(!Number.isInteger(e.from)||!Number.isInteger(e.to)||e.from<scope.from||e.to>scope.to||e.to<=e.from||en.slice(e.from,e.to)!==e.old)throw Error('建议超出选区或英文已变化，请重新生成。')
    if(e.from<head)throw Error('建议中的修改互相重叠，请缩小范围重新生成。')
    const old=signature(e.old), now=signature(e.new)
    if(!compatible(e.old,e.new)) {
      const at=Array.from({length:Math.max(old.length,now.length)},(_,i)=>i).find(i=>old[i]!==now[i])
      throw Error('LaTeX 结构不一致。第 '+(at+1)+' 项 “'+(old[at]??'空')+'” 变为 “'+(now[at]??'空')+'”。保留标记后重试，也可手改源文件。')
    }
    result+=en.slice(head,e.from)+e.new
    head=e.to
  }
  result+=en.slice(head)
  if(edits.length===1&&!edits[0].new&&(scope.kind==='remove'||edits[0].from===scope.from&&edits[0].to===scope.to||/[.?!]$/.test(edits[0].old))){
    const e=edits[0],head=en.slice(0,e.from),tail=en.slice(e.to)
    if(!head)result=tail.trimStart()
    else if(!tail)result=head.trimEnd()
    else if(/\s$/.test(head)&&/^\s/.test(tail))result=head+tail.trimStart()
  }
  if(!result.trim()||/\n\s*\n/.test(result))throw Error('建议会清空段落或改变段落边界，请在源文件中明确操作。')
  if(!compatible(en,result))throw Error('公式、命令或引用发生变化，已保留原文。请核对源文件。')
  if(result===en)throw Error('英文没有变化，可直接保留当前版本。')
  return result
}
export function conflicts(ref,p) {
  if(same(ref,p))return []
  const warnings=[]
  if(ref.unconfirmed)warnings.push('此段没有可信的历史配对，请手动核对中英文。')
  if(norm(ref.en)!==norm(p.en)) {
    warnings.push('英文有独立修改，确认是否保留作者新增的信息。')
    if(!arraySame(quantities(ref.en),quantities(p.en))&&!arraySame(quantities(ref.note),quantities(p.note)))warnings.push('两侧都改过数字，核对数量与单位后再采纳。')
    if((/每[个各一]*类/.test(p.note)&&/\bin total\b/i.test(p.en))||(/总共|总计/.test(p.note)&&/\b(?:each|per) class\b/i.test(p.en)))warnings.push('总量与每类数量冲突，请决定统计范围。')
  }
  if(/随机/.test(ref.note)&&!/随机/.test(p.note)&&/random/i.test(p.en))warnings.push('中文省略了“随机”，请确认是否确实要删除英文条件。')
  return warnings
}
// Deliberately small vocabulary. These are review hints, not semantic verification.
export function lostConditions(ref,p,result) {
  const hints=[]
  const terms=[
    [/\bvalidation (?:set|split|data)\b/i,'验证集'],
    [/\btest (?:set|split|data)\b/i,'测试集'],
    [/\blossless(?:ly)?\b/i,'无损'],
    [/\b(?:exclud\w*|remov\w*) (?:the )?duplicates\b|\bdeduplicat\w*/i,'去重'],
    [/\b(?:randomly|random sampling)\b/i,'随机抽样'],
    [/\b(?:keep|retain|preserve|kept|retained) (?:all |the )?originals?\b/i,'保留原始内容']
  ]
  for(const [regex,name] of terms){
    if(regex.test(p.en)&&!regex.test(result)){
      const independent=!regex.test(ref.en)
      hints.push((independent?'英文独立补充的“':'原文的“')+name+'”在建议里未识别到，请确认删除意图。')
    }
  }
  return hints
}
export function checks(ref,p,result,scope,mode='gentle') {
  const before=quantities(p.en), after=quantities(result), cn=quantities(p.note), old=quantities(ref.note)
  const rows=[]
  const kept=arraySame(before,after), changed=!arraySame(cn,old)
  if(before.length||after.length||changed){
    let msg=kept?'数值保留 '+before.join('、'):'数值 '+(before.join('、')||'无')+' → '+(after.join('、')||'无')
    rows.push({text:msg,info:!kept})
  }
  if(scope.kind==='shared')rows.push({text:'此处还包含相邻中文的内容，请核对共用的英文分句。',warn:true})
  rows.push({text:'LaTeX 结构未变'})
  if(scope.from>0||scope.to<p.en.length)rows.push({text:'其他句子未改动'})
  const history=ref.note===p.note&&ref.en===result?{}:{beforeNote:ref.note,beforeEn:ref.en}
  for(const h of science.audit({...history,note:p.note,en:result,mode}))rows.push({text:h.title+' · '+h.text,warn:true,science:true})
  if(/\b(?:they|their|these|those)\b/i.test(p.en.slice(scope.to))&&/\b(?:one|single|1)\s+\w+/i.test(result)&&!/\b(?:one|single|1)\s+\w+/i.test(p.en))rows.push({text:'后句有复数指代，请核对是否需要联动。',warn:true})
  return rows
}
export function review(ref,p,scope,edits,label,advice=[],choices={}) {
  const result=applyEdits(p.en,scope,edits)
  const analysis=merge.analyze(ref,p,choices,scope.type==='whole')
  if(scope.kind==='insert'||scope.kind==='remove'||scope.type==='manual'||scope.kind==='group'||scope.kind==='shared'||scope.type==='anchored'&&scope.start!==scope.left&&scope.left!==undefined){
    analysis.fixed=analysis.fixed.filter(s=>s.to<=scope.from||s.from>=scope.to)
  }
  const blockers=merge.guard(analysis,result)
  if(scope.kind==='shared'){
    const remaining=compact(p.en.slice(0,scope.from)+p.en.slice(scope.to))
    if(compact(result)===remaining)blockers.push({id:'overlap',text:'这两句还对应相邻中文。建议会把两句全部删除，请改为仅删对应分句，或手选范围。'})
  }
  if(scope.kind==='insert'&&!result.includes(p.en.slice(scope.from,scope.to)))blockers.push({id:'anchor',text:'新增句子时改变了原句，请保留原句或指定其他英文范围。'})
  return {ref,p,scope,edits,label,result,analysis,blockers,advice,before:countWords(p.en),after:countWords(result),
    checks:checks(ref,p,result,scope),warnings:[...new Set([...conflicts(ref,p),...lostConditions(ref,p,result),...advice])]}
}
// Memorise only an explicitly selected, confirmed contiguous mapping. Never
// carry a window through a structural change or an English source edit.
export function approval(candidate) {
  const {ref,p,scope,result,analysis}=candidate
  const next=merge.approved(analysis,result)
  if(!['manual','anchored'].includes(scope.type)||scope.type==='anchored'&&scope.kind!=='saved')return next
  const old=sentences(ref.note,true),fresh=sentences(p.note,true)
  const d=delta(old,fresh),a=sentences(p.en),b=sentences(result)
  if(!d.now.length||d.old.length!==d.now.length||a.length!==b.length||scope.end-scope.start>2||!b[scope.end])return next
  if(a.some((s,i)=>(i<scope.start||i>scope.end)&&s.text!==b[i].text))return next
  return {...next,window:{left:d.left,right:d.right,zhCount:fresh.length,start:scope.start,end:scope.end}}
}
export function scopeOf(ref,p,manual) {
  if(manual?.whole)return {from:0,to:p.en.length,type:'whole',why:'作者主动选择整段重译。'}
  if(manual)return rangeFor(p.en,manual.start,manual.end)
  return locate(ref,p)
}
export function localReview(ref,p,manual,choices={}) {
  const scope=scopeOf(ref,p,manual)
  if(['ambiguous','same','empty'].includes(scope.type))throw Error(scope.why)
  const r=numeric(ref,p,scope)
  if(r?.reason)throw Error(r.reason)
  if(!r?.edits)throw Error('本地模式支持明确的单处数字和常见单复数变化。其他改写可手改英文，或在设置中选择模型后再生成。')
  return review(ref,p,scope,r.edits,r.label,[],choices)
}
