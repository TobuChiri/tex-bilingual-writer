'use strict'
// Local, position-preserving TeX concordance. Every suggestion has an exact span.
// Positions are UTF-16 code units in the original file including any BOM.
const s=require('./science.cjs')
const uniq=xs=>[...new Set(xs)]
const blank=x=>' '.repeat(x.length)
const marker=/^\s*%\s*中文对照(?:(?:[\s：:]+)(.*)|$)/
const opaque=/\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|filecontents\*?|comment|thebibliography|(?:align|aligned|eqnarray|equation|gather|multline|tikzpicture|picture|algorithmic|python|luacode)\*?)\}/
const ignore=/^\s*\\(?:usepackage|documentclass|includegraphics|centering|setlength|renewcommand|newcommand|providecommand|DeclareMathOperator|def|author|affil|bibliography|bibliographystyle|maketitle|input|include|bibitem|printbibliography|vspace|hspace|newtheorem|hypersetup|patchcmd|makeatletter|makeatother|includeonly|cline|cmidrule|addlinespace)\b/
const controls=/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|href|includegraphics|input|include|begin|end|bibliography|bibitem|texttt|verb|vspace|hspace|rule|color|definecolor|setlength|smallskip|pagestyle|newcommand|newtheorem|ensuremath|resizebox)\*?(?:\[[^\]]*\])*\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:[a-zA-Z@]+\*?)(?:\[[^\]]*\])?|\[(?:tab|fig|sec|eq):[^\]]+\]/g
// Multiline arguments are opaque too. These often contain path names,
// reference IDs or arbitrary definitions which are not editable prose.
const hiddenArg=/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|href|path|includegraphics|graphicspath|input|include|includeonly|bibliography|bibliographystyle|addbibresource|bibitem|lstinputlisting|subfile|texttt|detokenize|newlabel|ensuremath|definecolor|color)\*?(?:\s*\[[^\]]*\])*\s*\{/g
function argumentMask(raw,state){
 let text='',start=0,i=0
 const scan=new RegExp(hiddenArg)
 while(i<raw.length){
  if(!state.depth){
   scan.lastIndex=i
   const m=scan.exec(raw)
   if(!m)break
   text+=raw.slice(start,m.index);start=m.index;i=scan.lastIndex
   state.depth=1
  }
  while(i<raw.length&&state.depth){
   const c=raw[i++]
   if(c==='\\'){if(i<raw.length)i++;continue}
   if(c==='{')state.depth++
   if(c==='}')state.depth--
  }
  text+=blank(raw.slice(start,i));start=i
 }
 return text+raw.slice(start)
}
const refs=/\\(?:[a-zA-Z]*ref|label)\*?\{([^{}]+)\}|\[((?:fig|tab|eq|sec):[^\]]+)\]/g
const keys=x=>uniq([...x.matchAll(refs)].flatMap(v=>(v[1]||v[2]).split(',').map(a=>a.trim())))
function comment(str){
 for(let i=0;i<str.length;i++){
  if(str[i]==='\\'){i++;continue}
  if(str[i]==='%')return i
 }
 return str.length
}
// Do not expose identifiers, math, graphics paths, layout widths or verbatim
// arguments as editable words. Keep formatting wrappers around plain prose.
function clean(raw){
 return raw.replace(/\\verb\*?([^a-zA-Z\s])[^]*?\1/g,blank)
  .replace(/\\multicolumn\{\d+\}\{[^{}]*\}|\\multirow\{\d+\}\{[^{}]*\}|\\(?:href|textcolor)\{[^{}]*\}/g,blank)
  .replace(controls,blank).replace(/\\(?:\\|&|#|_|~|\$)/g,blank).replace(/[{}]/g,' ')
}
function rowParts(raw){
 const a=[]
 let k=0
 for(const m of raw.matchAll(/(?<!\\)&/g)){
  a.push({at:k,text:raw.slice(k,m.index)})
  k=m.index+1
 }
 a.push({at:k,text:raw.slice(k)})
 return a
}
function mathMask(text,state){
 let out='',start=0
 for(const m of text.matchAll(/\\[()[\]]|\\[$\\]|\$\$?/g)){
  if(m[0]==='\\$'||m[0]==='\\\\')continue
  if(state.end){
   if(state.end!==m[0])continue
   out+=blank(text.slice(start,m.index+m[0].length))
   start=m.index+m[0].length
   state.end=''
  }else{
   const end={'\\(':'\\)','\\[':'\\]','$':'$','$$':'$$'}[m[0]]
   if(!end)continue
   out+=text.slice(start,m.index);start=m.index;state.end=end
  }
 }
 return out+(state.end?blank(text.slice(start)):text.slice(start))
}
const rolesOf=x=>s.roles(s.terms(x))
function mergeRole(a,b){
 const r={...a,...b}
 // Labelled predicates in tables often span multiple words. A row/column with
 // conflicting metadata stays informational rather than guessing an axis.
 for(const k of ['data','cohort','fold','split','metric','rank','stat','method','scope','setup'])if(a[k]&&b[k]&&a[k]!==b[k])r.ambiguous=true
 return r
}
const typeName={abstract:'摘要',body:'正文',end:'结论',table:'表格',caption:'图注',tableCaption:'表注',heading:'标题'}
function index(files){
 const locations=[],anchors=new Map(),lines=[],termCounts=new Map(),allWords=new Map(),labels=new Map(),mentions=new Map()
 let paired=0,skipped=0
 for(let f=0;f<files.length;f++){
  const raw=files[f].text
  if(typeof raw!=='string'||raw.length>4*1024*1024)throw Error('请使用 4 MiB 以内的 TeX 文稿。')
  let section='文稿开头',area='body',topic='',skip='',table=null,figure=null,queue=null,number=0,math={},argsState={depth:0},capturing=false
  const grouped=[]
  function add(line,body,offset,zh,kind,group,meta,indexable=body){
   const masked=clean(zh?argumentMask(mathMask(body,{}),{}):indexable)
   const chunks=kind==='table'?rowParts(masked):[{text:masked,at:0}]
   const rowRole=kind==='table'?rolesOf(chunks[0].text):{}
   const rowLabel=kind==='table'?chunks[0].text.trim().slice(0,64):''
   const entry={f,line:line.no,offset,body,masked,zh,kind,group,section,area,metadata:meta,values:[],refs:keys(body),start:line.start,example:body.trim().slice(0,130)}
   lines.push(entry)
   if(!zh)grouped.push(entry)
   const prefix=kind==='table'&&table
   const hasRow=prefix&&chunks.length>1
   if(hasRow&&!zh&&!table.header)table.header=chunks.map(c=>c.text.trim())
   for(const [column,chunk] of chunks.entries()){
    if(!chunk.text.trim())continue
    const header=hasRow&&column>0?table.header?.[column]||'':''
    const col=rolesOf(header)
    for(const part of s.segments(chunk.text)){
     if(part.s.length>12000){skipped++;continue}
     const profile=s.profile(part.s)
     const ctx=s.roles(profile.tags)
     const pos=offset+chunk.at+part.at
     const axis=hasRow?mergeRole(rowRole,col):{}
     const ids=key=>new Set(profile.tags.filter(x=>x.field===key).map(x=>x.id)).size
     const multi=['data','split','metric','method','cohort','fold','stat','scope'].filter(key=>ids(key)>1)
     const loc={f,line:line.no,kind,zh,group,section,area,topic,pos,text:part.s,ctx:{...axis,...ctx},axis,rowLabel,header,labels:entry.refs,meta,values:[],entry}
     locations.push(loc)
     for(const t of profile.tags){
      if(!['method','data','metric','rank','split','stat','setup'].includes(t.field))continue
      if(t.raw.length>=2)termCounts.set(t.raw,(termCounts.get(t.raw)||0)+1)
     }
     for(const w of part.s.matchAll(/\b[A-Za-z][A-Za-z0-9]+(?:-[a-zA-Z0-9]+)*\b/g)){
      const word=w[0]
      if(word.length>=2&&word.length<=42&&/[A-Z][A-Z0-9]|[a-z][A-Z]/.test(word))allWords.set(word,(allWords.get(word)||0)+1)
     }
     for(const n of profile.ns){
      const from=pos+n.at
      const context={...axis,...n.context}
      if(multi.some(k=>!context[k]))context.ambiguous=true
      const value={...n,from,to:from+n.raw.length,ctx:context,loc}
      if(hasRow&&/\b(?:pp|percentage points)\b|百分点/i.test(header+' '+rowLabel)&&!n.unit)value.unit='pp'
      if(hasRow&&!n.unit&&/(?:\\?%|％)/.test(header+' '+rowLabel))value.unit='percent'
      if(hasRow&&!n.unit&&/\bbpp\b/i.test(header+' '+rowLabel))value.unit='bpp'
      loc.values.push(value);entry.values.push(value)
     }
    }
   }
   const key=f+':'+group
   if(!anchors.has(key))anchors.set(key,[])
   anchors.get(key).push(entry)
   return entry
  }
  for(const m of raw.matchAll(/([^\r\n]*)(?:\r\n|\n|\r|$)/g)){
   if(!m[0])break
   const line={start:m.index,no:++number}
   let a=m[1]
   if(lines.length>50000||locations.length>90000||number>100000)throw Error('本轮索引内容过多，请减少关联文件。')
   if(a.length>30000){queue=null;skipped++;continue}
   if(skip){if(a.includes('\\end{'+skip+'}'))skip='';continue}
   const mark=a.match(marker)
   if(mark){
    queue={items:[],start:number}
    if(mark[1])queue.items.push([line,mark[1],line.start+a.length-mark[1].length])
    continue
   }
   const commentOnly=a.match(/^\s*%\s*(.*)$/)
   if(commentOnly){
    if(queue&&!/^(?:!|arara:|TC:|region\b|endregion\b)/i.test(commentOnly[1]))
     queue.items.push([line,commentOnly[1],line.start+a.length-commentOnly[1].length])
    else queue=null
    continue
   }
   const notes=queue;queue=null
   a=a.slice(0,comment(a))
   if(/\\end\{document\}|\\begin\{thebibliography\}|\\printbibliography/.test(a))break
   const bad=a.match(opaque)
   if(bad){if(!a.includes('\\end{'+bad[1]+'}'))skip=bad[1];continue}
   const body=mathMask(a,math)
   const scrub=argumentMask(body,argsState)
   if(!body.trim()||ignore.test(body))continue
   if(/\\begin\{abstract\}/.test(body)){section='Abstract';area='abstract'}
   if(/\\end\{abstract\}/.test(body)){area='body';section='正文'}
   const h=body.match(/\\((?:sub){0,2}section|chapter)\*?(?:\[[^\]]*\])?\{([^{}]*)\}/)
   if(h){
    section=h[2]
    if(h[1]==='section'||h[1]==='chapter'){topic=section;area=/conclu|summary|总结|结论/i.test(section)?'end':'body'}
   }
   if(/\\begin\{table\*?\}/.test(body))table={keys:[],caption:'',header:null}
   if(/\\begin\{figure\*?\}/.test(body))figure={keys:[],caption:''}
   if(/\\end\{table\*?\}/.test(body)){table=null;capturing=false;continue}
   if(/\\end\{figure\*?\}/.test(body)){figure=null;capturing=false;continue}
   const meta=table||figure
   if(meta)meta.keys.push(...[...body.matchAll(/\\label\{([^{}]+)\}/g)].map(m=>m[1]))
   const caption=/\\caption(?:of)?\*?(?:\[[^\]]*\])?\s*\{/.test(body)
   if(caption&&meta)meta.caption=body
   if(caption)capturing=true
   if(/^\s*\\(?:begin|end)\{(?:tabular\*?|tabularx|longtable|array|document)\}/.test(body))continue
   if(/^\s*\\(?:toprule|midrule|bottomrule|hline|footnotesize|scriptsize|small|resizebox|scalebox|vskip|noindent)\b[^&]*$/.test(body)&&!caption)continue
   const kind=capturing?(table?'tableCaption':'caption'):h?'heading':/(?:^|[^\\])&/.test(body)?'table':area
   if(capturing&&body.includes('}'))capturing=false
   if(!clean(scrub).trim()&&!keys(body).length)continue
   if(notes?.items.length){
    paired++
    for(const args of notes.items)add(...args,true,kind,number,meta)
   }
   add(line,a,line.start,false,kind,number,meta,scrub)
  }
  for(const row of grouped){
   const ids=uniq([...(row.metadata?.keys||[]),...row.refs])
   for(const key of ids){
    const store=row.metadata?.keys.includes(key)||row.body.includes('\\label{'+key+'}')?labels:mentions
    if(!store.has(key))store.set(key,[])
    if(!row.metadata||row.kind!=='table'||store!==labels||!store.get(key).length)store.get(key).push(row)
   }
  }
 }
 const terms=[...new Map([...allWords,...termCounts])].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,80).map(([term,count])=>({term,count}))
 return {files,lines,locations,terms,anchors,mentions,labels,paired,skipped,values:locations.flatMap(l=>l.values)}
}
function summarize(idx){
 return {files:idx.files.map((x,i)=>({id:i,name:x.name,stamp:x.digest?.slice(0,10),dirty:!!x.dirty})),paired:idx.paired,counts:idx.values.length,terms:idx.terms,skipped:idx.skipped,refs:idx.mentions.size}
}
function bounds(text,query){
 const found=[]
 const letter=x=>!!x&&/[a-zA-Z0-9_]/.test(x)
 for(let at=0;at<=text.length-query.length;){
  const i=text.indexOf(query,at)
  if(i<0)break
  at=i+query.length
  if((letter(query[0])&&letter(text[i-1]))||(letter(query.at(-1))&&letter(text[at])))continue
  found.push(i)
 }
 return found
}
const codes=['data','cohort','fold','split','metric','stat','rank','setup','method','object','scope','condition']
function allKeys(loc){return uniq([...(loc.meta?.keys||[]),...(loc.labels||[])])}
function conditions(loc){
 const out={}
 const raw=loc.text
 for(const m of raw.matchAll(/\b([a-z]{1,2}|seed|rounds?|folds?|epochs?|batch size|budget|noise|threshold|size|step|sigma|lambda)\s*[=:]\s*([+\-]?\d+(?:\.\d+)?)/gi))out[m[1].toLowerCase()]=m[2]
 const opt=/\b(?:without|with|using|no)\s+(?:the\s+)?(augmentation|noise|dropout|compression|fine[- ]tuning|pretraining|correction|retraining|filtering|deduplication)\b/i
 const m=opt.exec(raw)
 if(m)out[m[1].toLowerCase()]=/^(?:no|without)/i.test(m[0])?'off':'on'
 return out
}
function makeAnchor(idx,focus,old,next,options={}){
 const group=idx.anchors.get('0:'+focus)||[]
 const rows=group.length?group:idx.lines.filter(r=>r.f===0&&r.line===focus)
 const slots=rows.filter(r=>!r.zh).flatMap(r=>r.values)
 const seek=raw=>slots.filter(n=>n.raw===raw)
 const direct=seek(next),prev=seek(old)
 const targets=options.manual?prev:direct
 const chosen=Number.isInteger(options.at)?targets.find(n=>n.from-n.loc.entry.offset===options.at):null
 const n=chosen??(options.manual&&prev.length===1?prev[0]:direct.length===1?direct[0]:prev.length===1?prev[0]:null)
 const fallback=rows.find(r=>!r.zh)
 const loc=n?.loc||idx.locations.find(l=>l.entry===fallback&&((next&&l.text.includes(next))||l.text.includes(old)))||idx.locations.find(l=>l.entry===fallback)
 return {focus,ctx:n?.ctx||loc?.ctx||{},unit:n?.unit||'',scale:n?.scale||1,how:n?.delta.how,bound:n?.bound,ambiguous:!n&&!!slots.length&&direct.length+prev.length>1,
   keys:loc?allKeys(loc):[],conditions:loc?conditions(loc):{},source:fallback?.body,sourceNo:fallback?.group||focus}
}
function choices(idx,focus,recent={}){
 const group=idx.anchors.get('0:'+focus)||[]
 const line=group.find(l=>!l.zh)||idx.lines.find(l=>l.f===0&&l.line===focus)
 const current=line?.body||''
 const inferred=recent.after&&recent.after.trim()===current.trim()?s.changes(recent.before,current):[]
 const numbers=(line?.values||[]).map(n=>({from:n.raw,to:'',at:n.from-line.offset,numeric:true,unit:n.unit,context:s.contextText(n.ctx)}))
 return [...inferred,...numbers].slice(0,50).map((t,i)=>({...t,key:i,label:(t.to?'最近修改　'+t.from+' → '+t.to:'本段数值　'+t.from)+(t.unit?' · '+s.tag(t.unit):'')+(t.context?' · '+t.context:'')}))
}

const stripUnit=t=>t.unit==='percent'?'%':t.unit==='pp'?'pp':t.unit
function decide(anchor,t,numeric,manual){
 const loc=t.loc, a=anchor.ctx,b=t.ctx
 const sameKey=anchor.keys.filter(k=>allKeys(loc).includes(k))
 const competing=anchor.keys.some(key=>allKeys(loc).some(k=>k.split(':')[0]===key.split(':')[0]&&key!==k))
 const negative=s.conflicts(a,b,codes)
 const shared=s.common(a,b,codes)
 const strong=shared.filter(k=>!['condition','object','stat','scope'].includes(k))
 const other=conditions(loc)
 if(negative.length||competing&&!sameKey.length||Object.keys(anchor.conditions).some(k=>other[k]&&anchor.conditions[k]!==other[k]))return {skip:true}
 const reason=[...shared.map(k=>s.tag(b[k])),...sameKey.map(k=>'同一标签 '+k)]
 if(t.ctx.ambiguous||anchor.ctx.ambiguous||anchor.ambiguous)return {why:'同一行有多个可能的实验对象，请手动核对。'}
 if(numeric){
  if(anchor.unit&&t.unit&&anchor.unit!==t.unit)return {skip:true}
  if(anchor.bound&&t.bound&&anchor.bound!==t.bound)return {skip:true}
  if(anchor.how&&t.delta.how&&anchor.how!==t.delta.how)return {skip:true}
  if(anchor.unit&&t.unit&&t.scale!==anchor.scale)return {why:'对应单位不同，请先换算再修改。'}
  if(anchor.unit&&!t.unit&&!sameKey.length)return {why:'这里没有明确单位，无法确认数值含义。'}
  if(anchor.unit&&t.unit)reason.push('单位 '+stripUnit(t))
  const lack=Object.keys(anchor.conditions).some(k=>!other[k])||Object.keys(other).some(k=>!anchor.conditions[k])
  if(lack&&!sameKey.length)return {why:'缺少相同的实验条件，请手动比对。'}
  if(!sameKey.length){
   const axisLost=['data','cohort','fold','split','rank'].some(k=>a[k]&&!b[k])
   const missingMetric=a.metric&&!b.metric
   if(['scope','stat'].some(k=>a[k]&&!b[k])&&loc.kind!=='table')return {why:'此处没有明确相同的统计口径，请手动核对。'}
   if(axisLost||(missingMetric&&!shared.includes('method')))return {why:'数据集、指标或划分证据不足，未建议写入。'}
   if(!strong.length&&!(shared.includes('object')&&shared.includes('scope')))return {why:'只发现相同数值，缺少可区分实验的依据。'}
   if(loc.kind==='table'&&loc.header&&/^[\d.]+$/.test(loc.header)&&!shared.includes('data')&&!shared.includes('method'))return {why:'此列可能属于另一种参数配置。'}
  }

 }else{
  reason.push('完整术语相同')
 }
 return {reason:uniq(reason)}
}
function match(idx,request){
 const {focus=1,from='',to='',manual=false}=request
 if(!s.validTerm(from)||to&&!s.validTerm(to))throw Error('请输入普通数值或术语，不含 LaTeX 命令。百分数只填数值，原有单位会保留。')
 const numeric=s.numbers(from).some(t=>t.raw===from)
 if(to&&numeric!==s.numbers(to).some(t=>t.raw===to))throw Error('为避免改变单位，请填入同类的数值或文字。')
 if(to&&!numeric&&!/[\p{L}]/u.test(to))throw Error('普通术语请使用文字。')
 if(to&&from===to)throw Error('新旧内容相同，请调整新值，或留空查看索引。')
 const a=makeAnchor(idx,focus,from,to,request)
 const all=[],excluded=[],watch=[],keys=new Set(a.keys),seen=new Set()
 const termFields=numeric?[]:s.terms(from).map(x=>x.field)
 const statistical=termFields.some(f=>['stat','scope','rank'].includes(f))
 const termAnchor=statistical?{...a,ctx:Object.fromEntries(Object.entries(a.ctx).filter(([k])=>!termFields.includes(k)))}:null
 const suggest=(loc,at,n)=>{
   if(idx.files[loc.f].text.slice(at,at+from.length)!==from)return
   const row=loc.entry
   const current=loc.f===0&&loc.group===a.sourceNo
   if(current&&to&&request.recent&&!loc.zh)return
   const t=n||{loc,ctx:loc.ctx}
   const match=numeric?decide(a,t,true,manual):statistical?decide(termAnchor,t,false,manual):{reason:['完整术语相同']}
   const k=loc.f+':'+at
   if(seen.has(k))return
   seen.add(k)
   if(match.skip){excluded.push(k);return}
   const pos=at-row.offset
   const data={file:loc.f,line:loc.line,kind:typeName[loc.kind],section:loc.section,zh:loc.zh,group:loc.group,
    before:row.body.slice(Math.max(0,pos-74),pos),after:row.body.slice(pos+from.length,pos+from.length+86),value:from,
    cut:pos>74,tail:row.body.length>pos+from.length+86}
   if(match.why){
    if(!loc.zh)watch.push({...data,why:match.why,kind:typeName[loc.kind]+' · 待核对'})
    return
   }
   if(!loc.zh)for(const key of allKeys(loc))keys.add(key)
   const reason=match.reason.slice(0,6)
   if(loc.kind==='table'&&loc.header)reason.push('列 '+loc.header.slice(0,40))
   if(current)reason.unshift('当前段落')
   if(loc.zh)reason.unshift('中文注释')
   const plural=numeric&&to&&(Number(to)===1)!==(Number(from)===1)
   if(plural)reason.push('请核对单复数')
   if(all.length>=1800)throw Error('相关位置超过 1800 个，请改用更具体的术语或减少关联文件。')
   all.push({...data,id:k,at,next:to,why:uniq(reason).join(' · ')})
 }
 if(numeric){
  for(const n of idx.values)if(n.raw===from)suggest(n.loc,n.from,n)
 }else {
  for(const loc of idx.locations)for(const at of bounds(loc.text,from))suggest(loc,loc.pos+at)
 }
 // Cross-references are navigation clues, never a request to edit label keys.
 const protect=new Set()
 const related=(row,kind,why)=>{
  const id=row.f+':'+row.line+':'+kind
  if(protect.has(id)||row.zh)return
  protect.add(id)
  watch.push({file:row.f,line:row.line,kind,section:row.section,value:row.example,before:'',after:'',why})
 }
 for(const key of keys){
  for(const row of idx.mentions.get(key)||[])related(row,'引用','引用 '+key+'，请核对附近文字。标签键保持原样。')
  for(const row of (idx.labels.get(key)||[]).slice(0,1))related(row,'标签','对应 '+key+'，标签键保持原样。')
 }
 if(to&&numeric&&(Number(to)===1)!==(Number(from)===1)){
  const hits=new Set(all.map(x=>x.file+':'+x.group))
  if(a.sourceNo)hits.add('0:'+a.sourceNo)
  let prev=null
  for(const row of idx.lines){
   if(row.zh)continue
   const here=hits.has(row.f+':'+row.group)
   if(here||prev&&prev.f===row.f&&prev.section===row.section&&hits.has(prev.f+':'+prev.group)&&row.line-prev.line<8){
    if(/\b(?:they|them|their|these|those|its|it|this)\b/i.test(row.body))related(row,'代词','数量跨过单复数边界，请核对指代与谓语。')
   }
   prev=row
  }
 }
 all.sort((x,y)=>x.file-y.file||x.group-y.group||Number(x.zh)-Number(y.zh)||x.at-y.at)
 return {from,to,focus,items:all,watch:watch.slice(0,200),more:Math.max(0,watch.length-200),excluded:excluded.length,role:uniq(codes.filter(k=>k!=='condition').map(k=>s.tag(a.ctx[k])).filter(Boolean)),source:a.source?.trim().slice(0,2000)||''}
}
function prepare(idx,plan,selected){
 if(!plan?.to||!Array.isArray(selected)||selected.length<1)throw Error('请填写新值并逐项勾选要修改的位置。')
 const ids=new Set(selected)
 if(ids.size!==selected.length)throw Error('同一位置被重复勾选。')
 const all=plan.items.filter(x=>ids.has(x.id))
 if(all.length!==ids.size)throw Error('所选位置已过期，请重新核对。')
 return idx.files.flatMap((file,i)=>{
  const items=all.filter(x=>x.file===i).sort((a,b)=>a.at-b.at)
  if(!items.length)return []
  let cursor=0,result=''
  for(const x of items){
   if(x.at<cursor||x.next!==plan.to||file.text.slice(x.at,x.at+x.value.length)!==x.value)throw Error('有位置重叠或原文已变，请重新核对。')
   result+=file.text.slice(cursor,x.at)+x.next
   cursor=x.at+x.value.length
  }
  result+=file.text.slice(cursor)
  return [{i,items,result}]
 })
}
module.exports={index,summarize,match,choices,prepare,clean,mathMask,makeAnchor}
