'use strict'
const path=require('node:path'),fs=require('node:fs/promises')
const {relativeName}=require('../native/incremental.cjs')
const {stripComments,hasMain,key}=require('../native/project.cjs')
const {collect,localFile,bibs,index}=require('./project-tools.cjs')
const archive=require('./archive.cjs')
const syntax=()=>import('../core/document.mjs')
const plain=s=>s.replace(/^\uFEFF/,'')
function unescaped(s,character){
 const pos=[]
 for(let i=0;i<s.length;i++){
  if(s[i]==='\\'){i++;continue}
  if(s[i]===character)pos.push(i)
 }
 return pos
}
function dropComments(text){
 let verb=null
 const lines=text.match(/[^\r\n]*(?:\r\n?|\n|$)/g)||[]
 return lines.map(s=>{
  if(!s)return ''
  if(!verb&&(/^\s*%\s*!TeX\s+(?:TS-)?program\s*=\s*(?:pdf|xe|lua)latex\s*$/i.test(s)||
    /^\s*%\s*!TeX\s+root\s*=\s*(?![\\/])[\w.\u4e00-\u9fff \-/]+\.tex\s*$/i.test(s)||
    /^\s*%\s*TC:\s*(?:ignore|endignore|macro|envir|group|exclude|include|newcounter)\b/i.test(s)))return s
  if(verb){if(s.includes('\\end{'+verb+'}'))verb=null;return s}
  const begin=s.match(/^\s*\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|filecontents\*?|comment)\}/)
  if(begin){if(!s.includes('\\end{'+begin[1]+'}'))verb=begin[1];return s}
  let i=0
  for(;i<s.length;i++){
   if(s[i]==='\\'){
    const m=/^\\verb\*?([^a-zA-Z\s])/.exec(s.slice(i))
    if(m){const j=s.indexOf(m[1],i+m[0].length);if(j>=0){i=j;continue}}
    i++;continue
   }
   if(s[i]==='%')break
  }
  if(i===s.length)return s
  if(!s.slice(0,i).trim())return ''
  return s.slice(0,i+1)+(s.match(/(?:\r\n|\n|\r)$/)?.[0]||'')
 }).join('')
}
const forbidden=/\\(?:input|include|usepackage|RequirePackage|write\w*|read\w*|newcommand|renewcommand|providecommand|csname|catcode|openin|openout|immediate|directlua|latelua|special|pdf\w+|explsyntax\w*|begin|end|documentclass|def|gdef|edef|xdef|let|scantokens|shipout|url|href|includegraphics)\b/i
function projectNote(b){
 if(!b.note.trim()||b.unsafe)return null
 let s=b.note.trim().replace(/\r?\n/g,' ').replace(/\\?%/g,'\\%')
 const e=b.en.trim()
 if(forbidden.test(s)||forbidden.test(e)||/\^\^|[\0\r]/.test(s))return null
 const wrapper=e.match(/^(\\(?:chapter|title|caption|(?:sub)*section|paragraph|emph|textbf|author|thanks|keywords)\*?(?:\[[^\]]*\])?\{)([\s\S]+)(\}(?:\s*\\label\{[^{}]*\})?)$/)
 if(wrapper&&!s.startsWith(wrapper[1])&&!s.startsWith(wrapper[1].split('{')[0]+'{'))s=wrapper[1]+s+wrapper[3]
 if(/^\\item\b/.test(e)&&!/^\\item\b/.test(s))s='\\item '+s
 for(const [,token,k] of e.matchAll(/(~?\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref)\*?(?:\[[^\]]*\])*\{([^{}]+)\})/g)){
  const mark='['+k+']'
  if(s.includes(mark)){
   const i=s.indexOf(mark)
   s=(token.startsWith('~')?s.slice(0,i).trimEnd():s.slice(0,i))+token+s.slice(i+mark.length)
  }
 }
 for(const [label] of e.matchAll(/\\label\{[^{}]*\}/g))if(!s.includes(label))s+=label
 if(unescaped(e,'&').length&&unescaped(e,'&').length===s.split('｜').length-1)s=s.replaceAll('｜','&')
 if(unescaped(s,'&').length!==unescaped(e,'&').length)return null
 if(/\\\\(?:\[[^\]]+\])?$/.test(e)&&!/\\\\(?:\[[^\]]+\])?$/.test(s))s+=e.match(/\\\\(?:\[[^\]]+\])?$/)[0]
 if(unescaped(s,'$').length%2||unescaped(s,'{').length!==unescaped(s,'}').length||unescaped(s,'#').length!==unescaped(e,'#').length)return null
 if(!/^\s*\\(?:item|title|emph|caption|textbf|section|paragraph|subsection|subsubsection)/.test(e)&&/^\\(?:item|title|caption|section)\b/.test(s))return null
 return b.en.match(/^\s*/)[0]+s+b.en.match(/\s*$/)[0]
}
async function unpaired(text,mode,info){
 const {linesOf}=await syntax(),lines=linesOf(text)
 let verb='',out=''
 for(let i=0;i<lines.length;i++){
  const {raw,eol}=lines[i]
  if(verb){if(raw.includes('\\end{'+verb+'}'))verb='';out+=raw+eol;continue}
  const v=raw.match(/^\s*\\begin\{(verbatim\*?|Verbatim|minted|lstlisting|comment|filecontents\*?)\}/)
  if(v)verb=v[1]
  const m=/^\s*%\s*中文对照(?:[\s:：]+(.*))?$/.exec(raw)
  if(!m){out+=raw+eol;continue}
  const parts=[m[1]||'']
  while(/^\s*%(?!\s*(?:中文对照|!|TC:))/.test(lines[i+1]?.raw||''))parts.push(lines[++i].raw.replace(/^\s*%\s*/,''))
  if(mode!=='zh'||!info)continue
  const next=lines[i+1],file=parts.join('').match(/\\includegraphics(?:\[[^\]]*\])?\{([^{}]+)\}/)?.[1]
  const original=next?.raw.match(/\\includegraphics(?:\[[^\]]*\])?\{([^{}]+)\}/)?.[1]
  if(file&&original&&file===original.replace(/(\.[^.]+)$/, '_zh$1')&&await localFile(info,file,archive.limits.entry)){
   out+=next.raw.replace('{'+original+'}','{'+file+'}')+next.eol
   i++
  }
 }
 return out
}
async function convert(source,mode,root,issues,info){
 if(mode==='full')return source.text
 const doc=(await syntax()).parse(source.text)
 let text=doc.src,count=0
 for(const b of [...doc.blocks].reverse()){
  let content=b.en
  if(mode==='zh'){
   const zh=projectNote(b)
   if(zh){content=zh;count++}
   else issues.push({level:'warning',name:source.name,line:b.line+1,message:'此段结构复杂或缺少中文，副本保留英文。'})
  }
  text=text.slice(0,b.from)+content+text.slice(b.to)
 }
 text=await unpaired(text,mode,info)
 if(mode==='zh'){
  if(root){
   const cn=/\\documentclass(?:\[[^\]]+\])?\{ctex|\\usepackage(?:\[[^\]]+\])?\{(?:xeCJK|ctex)\}|\\input\{zh-format/.test(text)
   if(!cn){
    const cjk=['\\usepackage[no-math]{fontspec}','\\usepackage{xeCJK}',
     '\\setCJKmainfont{FandolSong-Regular.otf}[BoldFont=FandolSong-Bold.otf,ItalicFont=FandolKai-Regular.otf]',
     '\\setCJKsansfont{FandolHei-Regular.otf}[BoldFont=FandolHei-Bold.otf]','\\setCJKmonofont{FandolFang-Regular.otf}']
    const fonts=['\\DeclareFontFamily{TU}{ptm}{}',...['m/n/regular','m/it/italic','bx/n/bold','bx/it/bolditalic'].map(x=>{
     const [series,shape,n]=x.split('/')
     return '\\DeclareFontShape{TU}{ptm}{'+series+'}{'+shape+'}{<-> "[texgyretermes-'+n+'.otf]:mapping=tex-text;"}{}'
    })]
    if(/\\documentclass[^\n]*\{ieeeconf\}/i.test(text)){
     text=fonts.join(doc.eol)+doc.eol+text
     cjk.push('\\setmainfont{texgyretermes-regular.otf}[BoldFont=texgyretermes-bold.otf,ItalicFont=texgyretermes-italic.otf,BoldItalicFont=texgyretermes-bolditalic.otf]')
    }
    text=text.replace(/\\begin\s*\{document\}/,()=>cjk.join(doc.eol)+doc.eol+'\\begin{document}')
   }
   text='% !TeX program = xelatex'+doc.eol+text.replace(/^[ \t]*%\s*!TeX\s+(?:TS-)?program\s*=.*$/gim,'')
  }
  if(!count&&root)issues.push({level:'warning',message:'主文件中没有可转为中文的对照段，请查看各章节。'})
 }
 if(mode==='clean')text=dropComments(text)
 return doc.bom+text
}
const secrets=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[._ -]?key|access[._ -]?token|authorization|client[._ -]?secret|password)\s*[:=]\s*['"]?(?:bearer\s+)?[a-zA-Z0-9./_+=-]{12,}|\bsk-[\w-]{22,}|\bgh[pousr]_[a-zA-Z0-9]{26,})/i
// A local path needs a path boundary. Neither the 's:/' of an HTTPS URL
// nor 'b:\ ' in a TeX set expression identifies a drive.
function localPath(line){
 const s=line.replace(/\b(?:https?|ftp):\/\/[^\s<>{}]+/ig,'')
 return /(?:^|[^\w.\/\\])(?:[a-z]:[\\/](?![\\/\s])|\/(?:home|Users)\/|\\\\[a-z0-9._-]+\\[^\\\s])/i.test(s) || /\bfile:\/{2,3}(?:[a-z]:[\\/]|(?:home|Users)\/)/i.test(s)
}
function checks(name,body,issues){
 let n=0
 for(const [i,l] of body.split(/\r?\n/).entries()){
  const message=secrets.test(l)?'疑似私密配置，不写入压缩包':/\\(?:author|thanks|email|affiliation|institute|address)\b|\b[\w.+-]+@[\w-]+\.[\w.-]+|\\(?:section|paragraph)\*?\{(?:Acknowledg|致谢)/i.test(l)?'请检查署名、致谢或联系方式是否符合匿名要求':/\b(?:TODO|FIXME|XXX|TBD|placeholder)\b|待补|待核对|待修改/.test(l)?'待办或占位符':localPath(l)?'疑似本机路径':null
  if(message&&(n++<20||secrets.test(l)))issues.push({name,line:i+1,level:secrets.test(l)?'error':'warning',message})
 }
}
function refs(text){
 const s=stripComments(text),out=[]
 for(const b of bibs(s))out.push({options:[b],required:true})
 const gp=['']
 for(const item of s.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]+\}\s*)+)\}/g))for(const m of item[1].matchAll(/\{([^{}]+)\}/g))gp.push(m[1])
 for(const m of s.matchAll(/\\(includegraphics|includepdf|documentclass|LoadClass|usepackage|RequirePackage|bibliographystyle|lstinputlisting|verbatiminput|pgfplotstableread)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}/g)){
  const ext=({documentclass:'.cls',LoadClass:'.cls',usepackage:'.sty',RequirePackage:'.sty',bibliographystyle:'.bst'})[m[1]]
  for(let name of m[2].split(ext?',':'\0')){
   name=name.trim().replace(/^"(.+)"$/,'$1')
   const fig=m[1]==='includegraphics'||m[1]==='includepdf'
   const options=fig?gp.flatMap(p=>(path.extname(name)?['']:['.pdf','.png','.jpg','.jpeg','.eps']).map(x=>p+name+x)):[name+(ext||'')]
   out.push({options,required:!ext})
  }
 }
 return out
}
async function exportPlan(ctx,mode='clean'){
 if(!['en','zh','full','clean'].includes(mode))throw Error('请选择导出类型。')
 const info=await collect(ctx)
 if(!hasMain(info.root.text))throw Error('请先选定含文档类的主文件。')
 const db=await index(info),issues=[...db.problems]
 const files=new Map(),seen=new Set(),queue=[]
 let size=0
 function add(name,buf){
  if(files.has(name))return
  if(!archive.safe(name)){issues.push({message:'路径不适合打包 · '+name,level:'error'});return}
  if((size+=buf.length)>archive.limits.expanded||files.size>=archive.limits.files)throw Error('工程体积或文件数量超出 ZIP 上限。')
  if(!/\.(?:pdf|jpe?g|png|otf|ttf|pfb|woff2?)$/i.test(name)&&secrets.test(buf.toString('utf8')))throw Error('发现疑似密钥或口令，已停止导出。请检查 '+name)
  files.set(name,buf)
 }
 for(const source of info.sources.values()){
  const content=await convert(source,mode,source===info.root,issues,info)
  checks(source.name,content,issues)
  if((mode==='en'||mode==='clean')&&/^\s*%\s*中文对照/m.test(content))issues.push({level:'warning',name:source.name,message:'存在未配对的中文对照标记，请检查孤立注释。'})
  add(source.name,Buffer.from(content))
  queue.push(...refs(content))
 }
 while(queue.length){
  const {options,required}=queue.shift()
  const id=options.join('|')
  if(seen.has(id))continue
  if(seen.size>3500)throw Error('依赖项过多。')
  seen.add(id)
  let found=false
  for(const raw of options){
   const name=relativeName(raw)
   if(!name||!archive.safe(name))continue
   if(files.has(name)){found=true;break}
   const record=await localFile(info,name,archive.limits.entry)
   if(!record)continue
   add(name,record.data)
   if(/\.(?:sty|cls)$/i.test(name))queue.push(...refs(record.data.toString('utf8')))
   found=true;break
  }
  if(!found&&required)issues.push({level:'warning',message:'未找到或依赖宏展开，请手工核对 · '+options[0]})
 }
 const entries=[...files.entries()]
 const fingerprint=archive.sha(JSON.stringify(entries.map(([n,b])=>[n,archive.sha(b)])))
 return {entries,summary:{main:info.root.name,mode,bytes:size,files:entries.map(([name,data])=>({name,bytes:data.length})),issues:issues.slice(0,180),fingerprint}}
}
const templates={
 article:['基础论文','\\documentclass[11pt]{article}','\\usepackage{amsmath,graphicx}'],
 report:['长文档','\\documentclass[11pt]{report}','\\usepackage{amsmath,graphicx}'],
 slides:['报告幻灯','\\documentclass{beamer}','\\usetheme{default}']
}
const trialNames=['main.tex','sections/methods.tex','sections/results.tex','sections/details/conditions.tex','sources.bib','runs.csv','试用说明.txt']
function starter(kind){
 if(kind==='trial'){
  const entries=trialNames.map(n=>[n,require('node:fs').readFileSync(path.join(__dirname,'..','example','trial',n))])
  return {title:'双语修订与实验联动练习',entries,mains:['main.tex'],ignored:[]}
 }
 if(!Object.hasOwn(templates,kind))throw Error('请选择内置模板。')
 const [title,cls,preamble]=templates[kind]
 const section=kind==='report'?'chapter':'section'
 const list=[cls,preamble,'% 中文对照','% \\title{研究笔记}','\\title{Research Notes}','\\author{}','\\date{}','\\begin{document}',kind==='slides'?'\\frame{\\titlepage}':'\\maketitle','\\input{sections/introduction}','\\end{document}','']
 const source=['% !TeX root = ../main.tex','% 中文对照','% \\'+section+'{引言}','\\'+section+'{Introduction}',kind==='slides'?'\\begin{frame}{Introduction}':'','% 中文对照','% 我们先去除重复记录，再分别抽样。','We remove duplicates before sampling each group.',kind==='slides'?'\\end{frame}':'','']
 return {title,entries:[['main.tex',Buffer.from(list.join('\n'))],['sections/introduction.tex',Buffer.from(source.join('\n'))]],mains:['main.tex'],ignored:[]}
}
module.exports={dropComments,convert,projectNote,checks,exportPlan,starter,templates,secrets}
