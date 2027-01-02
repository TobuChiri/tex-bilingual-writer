'use strict'
const path = require('node:path')
const marker = /^\s*%\s*中文对照(?:[\s：:]+|$)(.*)$/u
const peerName = file => ({'main.tex':'chinese.tex', 'comparison.tex':'comparison_zh.tex'})[path.basename(file)]
const split = t => t.replace(/^\uFEFF/,'').split(/\r?\n/)
function parse(text) {
  const lines=split(text), blocks=[]
  let abstract=false
  for (let i=0;i<lines.length;i++) {
    if(/^\s*\\begin\{abstract\}/.test(lines[i]))abstract=true
    if(/^\s*\\end\{abstract\}/.test(lines[i]))abstract=false
    const start=i, m=marker.exec(lines[i])
    if(!m) continue
    const note=[m[1].trim()]
    while (/^\s*%(?!\s*(?:中文对照|!))/.test(lines[i+1]||'')) {
      note.push(lines[++i].replace(/^\s*%\s*/, '').trim())
    }
    const en=lines[i+1]
    if (!en || !en.trim() || /^\s*(?:%|\\(?:begin|end|input|bibliography|bibitem|newcommand)\b)/.test(en)) continue
    blocks.push({start,line:i+1,note:note.join(''),parts:note.filter(Boolean),abstract,en})
  }
  return blocks
}
function classify(s){
  const h=s.match(/^\s*\\(?:section\*?|subsection|subsubsection|paragraph|title|caption|begin\{.*?\}|end\{.*?\}|input|bibliography(?:style)?)/u)
  return (h?h[0].trim():s.includes('&')?'cell':'text')+'|'+(s.match(/\\label\{[^}]+\}/g)||[]).join(',')
}
function rows(text,main){
  const lines=split(text)
  const start=main?lines.findIndex(l=>/^\s*\\title\{/.test(l)):0
  if (start<0) return []
  return lines.map((value,index)=>({value,index})).filter(r=>r.index>=start && r.value.trim()&&!/^\s*(%|\\IEEEtriggeratref\b)/.test(r.value))
}
function alignment(en,zh,file){
  const main=path.basename(file)==='main.tex'
  const a=rows(en,main), b=rows(zh,main)
  if(a.length>b.length){
    const listMap=require('./lists').bridge(a,b,en,classify)
    if(listMap)return listMap
  }
  const i=a.findIndex((r,j)=>!b[j]||classify(r.value)!==classify(b[j].value))
  if(!a.length||a.length!==b.length||i>=0){
    const at=i<0?a.length:i
    const describe=(name,r)=>name+(r?' 第 '+(r.index+1)+' 行「'+r.value.trim().slice(0,60)+'」':' 已无对应行')
    throw Error('中英文有效行无法对齐（英文 '+a.length+' 行，中文 '+b.length+' 行）。首个结构差异在 '+describe(path.basename(file),a[at])+' 和 '+describe(peerName(file),b[at])+'。请检查该处及前面的段落拆分、章节或标签。')
  }
  return new Map(a.map((r,i)=>[r.index,b[i]]))
}
function pair(text,zh,file,selected){
  const map=alignment(text,zh,file)
  return selected.map(b=>{
    const target=map.get(b.line)
    if(!target||!b.note.trim()||!b.en.trim()) throw Error('所选段落缺少中文或英文，未调用模型。')
    return {...b,zh:target.value,zhLine:target.index,...(target.list?{legacyList:target.list}:{})}
  })
}
// Both layouts parse identically. Keep author-chosen breaks, even across long comments.
function noteLines(b){
  return ['% 中文对照',...(b.parts||[b.note]).map(line=>'% '+line)]
}
function formatted(text){
  const eol=text.includes('\r\n')?'\r\n':'\n',lines=split(text)
  for(const b of parse(text).reverse()){
    if(!b.note)continue
    lines.splice(b.start,b.line-b.start,...noteLines(b))
  }
  const next=(text.startsWith('\uFEFF')?'\uFEFF':'')+lines.join(eol)
  const contents=t=>JSON.stringify(parse(t).map(b=>[b.note,b.en]))
  if(contents(text)!==contents(next))throw Error('分组发生变化，已取消注释排版。')
  return next
}
// Compare immutable TeX tokens in order, including labels and math.
// Project-specific names belong in author settings and the local glossary.
function termList(terms=[]){return [...new Set([...terms,'DDIM','LDPC','CRC','BER','FID','KID','AUC','AES-GCM','PNG','Reed--Solomon'])].filter(Boolean)}
function signature(s, terms=[]){
  const pattern=/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|includegraphics|input|include|begin|end|bibliography|texttt|verb)\*?(?:\[[^\]\n]*\])*\{[^{}\n]*\}|\\\(.+?\\\)|\\\[.+?\\\]|\$\$.*?\$\$|\$(?:\\.|[^$\\])*\$|\\(?:[a-zA-Z@]+\*?|.)|[+-]?(?:\d[\d,]*\d|\d)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}%#&_$^~<>|]|[≤≥±×÷−]/gu
  const locked=termList(terms)
  return JSON.stringify([s.match(pattern)||[],locked.filter(t=>t).map(t=>s.split(t).length-1)])
}
// In a prose-only abstract, a deliberate rewrite may change the reported metrics.
function prose(s){
  return !/[\\{}$&#_^<>|]/u.test(s.replace(/\\[% ,]/g,''))&&!/\[[^\]]+\]/u.test(s)
}
function facts(s){
  return s.replace(/\\%/g,'%').match(/[+-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?(?:\s*%)?/g)?.map(x=>x.replace(/\s/g,''))||[]
}
function abstractKey(s,terms=[]){
  const clean=s.replace(/\\?%/g,'\\%').replace(/\\[, ]|~/g,' ')
  return JSON.stringify([facts(clean),signature(clean,terms)])
}
function useAbstract(b,terms=[],force=false){
  if(!b.abstract)return false
  if(!prose(b.en)||!prose(b.note)||!/\p{Script=Han}/u.test(b.note)){
    if(force)throw Error('此摘要含复杂 TeX 或缺少中文，请使用普通同步并核对公式、引用。')
    return false
  }
  return force||abstractKey(b.note,terms)!==abstractKey(b.en,terms)
}
const short=s=>String(s).replace(/[\r\n\t]+/g,' ').slice(0,160)
const shown=a=>a.length?a.join('、'):'无'
const changed=(a,b)=>JSON.stringify(a)!==JSON.stringify(b)
function location(b,key){
  const zh=key==='zh'
  const n=zh?b.zhLine:b.line
  const where=(zh?b.zhName:b.sourceName)||(zh?'中文稿':'英文稿')
  return where+(Number.isInteger(n)?' 第 '+(n+1)+' 行':'')+
    (Number.isInteger(b.start)?'（注释第 '+(b.start+1)+(b.line>b.start+1?'–'+b.line:'')+' 行）':'')
}
function fail(b,key,text){
  const error=Error(location(b,key)+' · '+text)
  error.sourceLine=b.start??b.line
  error.reason=text
  throw error
}
// Compare structure separately so values inside math, citations and labels stay protected.
const numeric=t=>/^[+-]?\d[\d,]*(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t)
const softToken=t=>numeric(t)||['\\%','~','\\,','\\ ','\\!','\\;','\\:','<','>','≤','≥','±','×','÷','−','|'].includes(t)
// A numeric percent at the end of English prose is often an unescaped
// percentage. Never unhide TeX commands or a real trailing comment.
function percentages(s){
  if(!s||/[%％].*\\(?!%)/.test(s))return s
  return s.replace(/(\d)[ \t]*[%％](?=$|[.,;:!?)，。；：！？]|[ \t]+(?:and|or|of|in|to|on|for|with|vs\.?|at|from|than|while|whereas|respectively)\b)/gi,'$1\\%')
}
function structuralTokens(s){
  return JSON.parse(signature(s))[0].filter(t=>!softToken(t))
}
function structureIssue(a,b){
  const old=structuralTokens(a),next=structuralTokens(b)
  if(!changed(old,next))return ''
  const i=Array.from({length:Math.max(old.length,next.length)},(_,j)=>j).find(j=>old[j]!==next[j])
  const x=old[i],y=next[i],sample=(x||'')+' '+(y||'')
  const type=/\\(?:[a-zA-Z]*cite|[a-zA-Z]*ref|label)/.test(sample)?'引用或标签':
    /(\$|\\[(\[])/.test(sample)?'公式':sample.includes('&')?'表格分隔符':'LaTeX 命令或结构'
  const show=t=>t===undefined?'无':'「'+short(t)+'」'
  return type+'发生变化，第 '+(i+1)+' 个结构标记从 '+show(x)+' 变为 '+show(y)+'。请保留原标记后重试，需要改动时在源文件中单独编辑。'
}
function editDetails(b,key,s,terms=[]){
  const old=b[key],note=b.note||'',out=[]
  const from=facts(old),to=facts(s),target=facts(note)
  const revised=b.previous!==undefined&&changed(facts(b.previous),target)
  const mismatch=key==='en'&&note&&(revised||b.rewriteAbstract||changed(from,to))&&changed(target,to)
  if(changed(from,to)||mismatch||revised&&key==='en'){
    const unexpected=to.filter(t=>!from.includes(t)&&!target.includes(t))
    const prefix=unexpected.length?'特别核对，建议新增了注释和原文中没有的数值 '+shown([...new Set(unexpected)])+'。':
      mismatch?'请核对，建议与注释中的数字或顺序不同。':''
    out.push(prefix+'数字与百分比 · 原文 '+shown(from)+(note?' → 中文注释 '+shown(target):'')+' → 建议 '+shown(to))
  }
  const names=termList(terms)
  const count=(str,t)=>str.split(t).length-1
  const deltas=names.filter(t=>count(old,t)!==count(s,t)).map(t=>t+' '+count(old,t)+'→'+count(s,t)+' 次')
  if(deltas.length)out.push('术语 · '+shown(deltas))
  if(key==='en'&&b.rewriteAbstract){
    const diff=names.filter(t=>count(note,t)!==count(s,t)).map(t=>t+' '+count(note,t)+'→'+count(s,t)+' 次')
    if(diff.length)out.push('摘要术语 · 中文注释与建议不一致，'+shown(diff))
  }
  const signs=t=>t.match(/[<>≤≥±×÷−|]/g)||[]
  if(changed(signs(old),signs(s)))out.push('符号 · '+shown(signs(old))+' → '+shown(signs(s)))
  return out.map(t=>location(b,key)+' · '+t)
}
function validate(item,answer,terms=[]){
  const review=item.validationMode==='review',warnings=[]
  if(!answer||typeof answer.en!=='string'||typeof answer.zh!=='string')
    fail(item,'en','返回内容缺少文本字段。请重新同步该段。')
  if(answer.conflict){
    const msg='模型提示「'+short(answer.conflict)+'」。请核对中文注释和原句。'
    if(!review||!answer.en.trim()||answer.en.trim()===item.en.trim())fail(item,'en',msg)
    warnings.push(location(item,'en')+' · '+msg)
  }
  const output={en:answer.en,zh:answer.zh}
  for(const key of (item.englishOnly?['en']:['en','zh'])){
    const orig=item[key]
    let s=output[key]
    if(!s.trim())fail(item,key,'建议为空，无法替换原段落。请补充注释并重试。')
    const source=review&&key==='en'?percentages(orig):orig
    if(source!==orig){
      if(s===orig)s=output[key]=source
      warnings.push(location(item,key)+' · 原英文中的数值百分号未转义，已按 \\% 校验。请核对百分比。')
    }
    if(s===orig&&source===orig&&!(key==='en'&&item.rewriteAbstract&&!item.chineseBatch))continue
    if(/[\r\n]/.test(s))fail(item,key,'建议包含换行，会拆开一组对照。请保持每组正文一行，多段说明可放在多行 % 注释中。')
    if(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|\x60{3}|\^\^/u.test(s))
      fail(item,key,'发现控制字符、代码围栏或 TeX 转义序列。请使用纯 LaTeX 文本重试。')
    if(/^\s*%/.test(s))fail(item,key,'建议以 % 开头，会把正文变为注释。请去掉开头的注释标记。')
    if(key==='en'&&/\p{Script=Han}/u.test(s))fail(item,key,'英文建议残留中文「'+s.match(/\p{Script=Han}+/u)[0].slice(0,18)+'」。请核对术语后重试。')
    if(key==='zh'&&/\p{Script=Han}/u.test(orig)&&!/\p{Script=Han}/u.test(s))fail(item,key,'中文建议没有中文字符。请检查对应注释是否完整。')
    if(review&&key==='en'){
      const prefix=orig.match(/^\s*\\item[ \t]+/)?.[0]
      if(prefix&&!/\\item\b/.test(s)){
        s=output[key]=prefix+s.trimStart()
        warnings.push(location(item,key)+' · 已恢复原有的列表命令 \\item。')
      }
      const escaped=s.replace(/(\d)\s*[%％]/g,'$1\\%')
      if(escaped!==s){
        warnings.push(location(item,key)+' · 已将数值后的百分号转义为 \\%，避免注释掉后续正文。')
        s=output[key]=escaped
      }
    }
    if(/(^|[^\\])%/u.test(s)&&!/(^|[^\\])%/u.test(source))
      fail(item,key,'未转义的 % 会注释掉后续正文。请把文字中的百分号写成 \\%。')
    const issue=structureIssue(source,s)
    if(issue)fail(item,key,issue)
    const abstract=item.abstract&&(key==='en'?item.rewriteAbstract&&!item.chineseBatch:item.rewriteChinese||item.rewriteAbstract)
    if(abstract&&(!prose(orig)||!prose(item.note)||!prose(s)||/(^|[^\\])%/u.test(s)))
      fail(item,key,'摘要含复杂 TeX 或未转义的百分号。请保留原命令或改用普通同步。')
    if(abstract&&key==='zh'&&s.trim()!==item.note.replace(/\\?%/g,'\\%').trim())
      fail(item,key,'中文摘要与注释不一致。请重新从注释生成。')
    const details=editDetails(item,key,s,terms)
    if(!review&&(abstract?abstractKey(s,terms)!==abstractKey(item.note,terms):signature(orig,terms)!==signature(s,terms))){
      const why=details.length?details.join('。'):'排版标记变化，原文 '+shown(JSON.parse(signature(orig))[0])+' → 建议 '+shown(JSON.parse(signature(s))[0])
      fail(item,key,'严格校验未通过。'+why+'。如果是有意修改，可在设置中选择「预览确认」。')
    }
    warnings.push(...details)
  }
  return {...item,nextEn:output.en,nextZh:output.zh,warnings}
}
module.exports={percentages,structuralTokens,location,editDetails,formatted,noteLines,useAbstract,abstractKey,facts,parse,peerName,pair,signature,validate,alignment,split}
