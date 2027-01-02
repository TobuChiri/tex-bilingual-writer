'use strict'
// All paths originate in a native file picker or an already selected project.
// Relative names are never accepted as unrestricted paths from a renderer.
const path=require('node:path')
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {snapshot,editable,hash}=require('./files.cjs')
const {relativeName}=require('./incremental.cjs')
const key=f=>process.platform==='win32'?path.resolve(f).toLowerCase():path.resolve(f)
const same=(a,b)=>!!a&&!!b&&key(a)===key(b)
const isTex=f=>/\.tex$/i.test(f)
const asset=f=>/\.(?:pdf|png|jpeg|jpg|webp)$/i.test(f)
const limit=16*1024*1024
function relative(base,file){
  const name=path.relative(base,file).split(path.sep).join('/')
  return relativeName(name)===name&&name&&!name.split('/').some(x=>x.startsWith('.'))?name:''
}
async function member(base,name,kind='file'){
  if(!name||relativeName(name)!==name||name.split('/').some(s=>s.startsWith('.')))return null
  const parts=name.split('/')
  let target=base
  for(const [i,p] of parts.entries()){
    target=path.join(target,p)
    const st=await fs.lstat(target).catch(()=>null)
    if(!st||st.isSymbolicLink()||(i+1<parts.length||kind==='dir'?!st.isDirectory():!st.isFile()))return null
  }
  return target
}
function stripComments(s){
  let verb='',skip=0
  return s.split(/\r\n|\r|\n/).map(row=>{
    // Avoid reading example snippets or commands hidden in comments.
    if(verb){if(row.includes('\\end{'+verb+'}'))verb='';return ''}
    let end=row.length
    for(let i=0;i<row.length;i++){
      if(row[i]==='\\'){i++;continue}
      if(row[i]==='%'){end=i;break}
    }
    let line=row.slice(0,end).replace(/\\verb\*?([^a-zA-Z\s]).*?\1/g,'')
    const v=line.match(/\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)\}/)
    if(v){if(!line.includes('\\end{'+v[1]+'}'))verb=v[1];line=line.slice(0,v.index)}
    if(skip){if(/\\if\w*\b/.test(line))skip++;if(/\\fi\b/.test(line))skip--;return ''}
    if(/\\iffalse\b/.test(line)){if(!/\\fi\b/.test(line))skip++;line=line.split('\\iffalse')[0]}
    return line
  }).join('\n').split(/\\end\s*\{document\}|\\endinput\b/)[0]
}
const hasMain=text=>/\\documentclass\b|\\begin\s*\{document\}/.test(stripComments(text))
function inputs(text){
  const src=stripComments(text),events=[]
  const pattern=/\\(?:input|include|subfile)(?![a-zA-Z@])\s*(?:\{([^{}%\n]+)\}|([A-Za-z0-9_./-]+))/g
  let m,last=0,line=0
  while((m=pattern.exec(src))&&events.length<1024){
    line+=src.slice(last,m.index).split('\n').length-1;last=m.index
    const part=(m[1]||m[2]).trim().replace(/^"([^"]+)"$/,'$1')
    if(!part||part.includes('\\')||part.startsWith('.')&&!part.startsWith('./'))continue
    const name=relativeName(/\.tex$/i.test(part)?part:part+'.tex')
    if(name&&!name.split('/').some(p=>p.startsWith('.')))events.push({name,line})
  }
  return events
}
function hintOf(text){
  const head=text.slice(0,4096)
  const raw=head.match(/^[ \t]*%[ \t]*!TeX\s+root\s*=\s*([^\r\n]+)/im)?.[1]??
    stripComments(head).match(/\\documentclass\s*\[([^\]\r\n]+)\]\s*\{subfiles\}/)?.[1]
  const hint=raw?.trim().replace(/^["'](.+)["']$/,'$1')
  if(!hint||!isTex(hint)||path.isAbsolute(hint)||hint.includes(':'))return null
  return hint.replaceAll('\\','/')
}
async function graph(main,changes=new Map(),{maxFiles=160,maxBytes=limit}={}){
  const base=path.dirname(main),sources=new Map(),seen=new Set(),missing=[]
  let total=0
  async function visit(file,depth){
    const id=key(file)
    if(seen.has(id))return
    if(seen.size>=maxFiles||depth>18)throw Error('引用层级或 TeX 文件数量超出工程读取范围。')
    seen.add(id)
    const name=relative(base,file)
    if(!name)throw Error('项目文件名含不支持的路径字符。')
    const location=await member(base,name)
    if(!location){missing.push(name);return}
    const raw=changes.has(id)?changes.get(id):(await snapshot(location)).text
    total+=Buffer.byteLength(raw)
    if(total>maxBytes)throw Error('工程的 TeX 文本总量过大，请缩小工程范围。')
    const record={name,file:location,text:raw,digest:hash(raw),children:inputs(raw)}
    sources.set(id,record)
    for(const child of record.children)await visit(path.join(base,child.name),depth+1)
  }
  await visit(main,0)
  const root=sources.get(key(main))
  if(!root)throw Error('没有找到主文件，请在文件树中重新指定。')
  return {main,base,root,sources,missing:[...new Set(missing)]}
}
function refersTo(text,base,file){
  const ext=path.extname(file).toLowerCase()
  const pattern=({'.bib':/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g,
    '.bst':/\\bibliographystyle\s*\{([^{}]+)\}/g,
    '.cls':/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g,
    '.sty':/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g})[ext]
  if(!pattern)return false
  for(const match of stripComments(text).matchAll(pattern)){
    for(const raw of match[1].split(',')){
      const value=raw.trim().replace(/^"([^"]+)"$/,'$1')
      const part=relativeName(value.toLowerCase().endsWith(ext)?value:value+ext)
      if(part&&same(path.join(base,part),file))return true
    }
  }
  return false
}
// Include the contents of literal preamble inputs in engine selection and
// build-cache validation, while keeping the original TeX source untouched.
function configText(info){
  if(!info)return ''
  const seen=new Set(),dependencies=[]
  const visit=source=>{
    if(!source||seen.has(key(source.file)))return
    seen.add(key(source.file))
    const head=stripComments(source.text).split(/\\begin\s*\{document\}/)[0]
    if(source!==info.root)dependencies.push(source.name+'\n'+head)
    for(const child of inputs(head))visit(info.sources.get(key(path.join(info.base,child.name))))
  }
  visit(info.root)
  const src=info.root.text
  if(!dependencies.length)return src
  const i=src.indexOf('\\begin{document}')
  const at=i<0?src.length:i
  return src.slice(0,at)+'\n'+dependencies.join('\n')+'\n'+src.slice(at)
}
async function findMain(file,text,{candidates=[],changes=new Map(),preferred=null}={}){
  if(isTex(file)&&hasMain(text)&&!hintOf(text))return {main:file}
  const seen=new Set()
  const check=async (f,chosen=false)=>{
    if(!f||!isTex(f)||seen.has(key(f))||!relative(path.dirname(f),file))return false
    seen.add(key(f))
    try{
      if(!await member(path.dirname(f),path.basename(f)))return false
      const src=changes.get(key(f))??(await snapshot(f)).text
      if(!hasMain(src))return false
      if(chosen)return true
      if(!isTex(file)&&refersTo(src,path.dirname(f),file))return true
      const info=await graph(f,changes,{maxFiles:160,maxBytes:limit})
      return isTex(file)?info.sources.has(key(file)):[...info.sources.values()].some(item=>refersTo(item.text,info.base,file))
    }catch{return false}
  }
  if(preferred&&await check(preferred,true))return {main:preferred}
  const hint=hintOf(text)
  const folder=path.dirname(file)
  if(hint&&/^(\.\.\/){0,5}[^:]*\.tex$/i.test(hint)){
    const f=path.resolve(folder,hint)
    if(await check(f))return {main:f}
  }
  if(isTex(file)&&hasMain(text))return {main:file}
  const found=[]
  for(const f of candidates)if(await check(f))found.push(f)
  // Only use a root that actually includes this file. Prefer a picker or
  // an explicit magic comment to resolving ambiguous conference variants.
  let parent=folder,inspected=0
  for(let depth=0;depth<=3&&parent!==path.dirname(parent);depth++,parent=path.dirname(parent)){
    const entries=await fs.readdir(parent,{withFileTypes:true}).catch(()=>[])
    const names=entries.filter(e=>e.isFile()&&!e.name.startsWith('.')&&isTex(e.name)).map(e=>e.name)
    const primary=x=>/^(?:main|paper|root|article|thesis)\.tex$/i.test(x)?0:1
    names.sort((a,b)=>primary(a)-primary(b)||a.localeCompare(b))
    for(const name of names.slice(0,44)){
      const f=path.join(parent,name)
      if(same(file,f)||seen.has(key(f)))continue
      if(++inspected>88)break
      if(await check(f))found.push(f)
    }
    if(found.some(x=>same(path.dirname(x),parent))||inspected>88)break
    if(entries.some(x=>x.name==='.git'||x.name==='.hg'))break
  }
  const unique=[...new Map(found.map(x=>[key(x),x])).values()]
  return unique.length===1?{main:unique[0]}:{main:null,choices:unique}
}
// Keep the original line numbers and local block IDs. Only section counters
// and word estimates are computed over the main document's input order.
async function overviewOf(info,tree){
  const {parse,countWords}=await import('../core/document.mjs')
  const counters=[0,0,0],headings=[],seen=new Set(),body=[]
  function visit(record){
    if(!record||seen.has(key(record.file)))return
    seen.add(key(record.file))
    const name=record.name,token=tree.token(name),lines=record.text.split(/\r\n|\r|\n/)
    const parsed=parse(record.text),ordered=[...parsed.headings,...record.children]
    let cursor=0
    for(const entry of ordered.sort((a,b)=>a.line-b.line)){
      if(entry.name){
        body.push(lines.slice(cursor,entry.line+1).join('\n'))
        cursor=entry.line+1
        visit(info.sources.get(key(path.join(info.base,entry.name))))
        continue
      }
      if(headings.length>=8000)throw Error('工程大纲过长，请查看本文件大纲。')
      const {depth}=entry
      let number=''
      if(entry.number){
        counters[depth]++;counters.fill(0,depth+1)
        number=counters.slice(0,depth+1).join('.')
      }
      headings.push({...entry,name,token,number})
    }
    body.push(lines.slice(cursor).join('\n'))
  }
  visit(info.root)
  return {headings,words:info.missing.length?null:countWords(body.join('\n')),count:seen.size}
}
async function contextOf(info,file,focus){
  const {parse}=await import('../core/document.mjs')
  if(!info.sources.has(key(file)))throw Error('当前文件没有出现在主稿的引用链里，请先指定正确的主文件。')
  if(info.missing.length)throw Error('工程有无法读取的章节。请检查 '+info.missing[0]+'，或选择当前文件上下文。')
  const visited=new Set(),context=[],files=[]
  let bytes=0,matched=false
  function visit(record){
    if(!record||visited.has(key(record.file)))return
    visited.add(key(record.file))
    const parsed=parse(record.text)
    if(parsed.blocks.length)files.push({name:record.name,count:parsed.blocks.length})
    const entries=[...parsed.blocks.map(block=>({line:block.line,block})),...record.children]
    for(const item of entries.sort((a,b)=>a.line-b.line)){
      if(!item.block){visit(info.sources.get(key(path.join(info.base,item.name))));continue}
      const {id,note,en}=item.block
      if(same(file,record.file)&&focus===id){matched=true;continue}
      bytes+=Buffer.byteLength(note)+Buffer.byteLength(en)
      if(context.length>=8000||bytes>1090000)throw Error('项目上下文太长。请选择当前文件或邻近段落。')
      context.push({zh:note,en})
    }
  }
  visit(info.root)
  if(!matched)throw Error('对应的段落已变化。请重新选择后再试。')
  return {context,files}
}
const hidden=new Set(['node_modules','preview-vscode','__pycache__','build','out','dist','target','_minted','auxiliary'])
class Tree {
  constructor(base,main=null){this.base=base;this.main=main;this.tokens=new Map();this.ids=new Map()}
  token(name){
    if(this.ids.has(name))return this.ids.get(name)
    const id=randomUUID()
    this.ids.set(name,id);this.tokens.set(id,name)
    return id
  }
  async lookup(id,kind='file'){
    const name=this.tokens.get(id)
    const dest=name&&await member(this.base,name,kind)
    if(!dest)throw Error('文件已移动或超出本工程，请先刷新文件树。')
    return dest
  }
  async list(id=null){
    const folder=id?await this.lookup(id,'dir'):this.base
    const rows=await fs.readdir(folder,{withFileTypes:true})
    const eligible=rows.filter(e=>!e.name.startsWith('.')&&!e.isSymbolicLink()&&relative(this.base,path.join(folder,e.name))&&
      (e.isDirectory()?!hidden.has(e.name):e.isFile()&&(editable(e.name)||asset(e.name))))
    eligible.sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
    const entries=eligible.slice(0,1200).map(e=>{
      const file=path.join(folder,e.name),rel=relative(this.base,file)
      return {token:this.token(rel),name:e.name,rel,main:same(file,this.main),kind:e.isDirectory()?'folder':editable(e.name)?'text':'asset'}
    })
    return {items:entries,more:eligible.length-entries.length}
  }
}
module.exports={stripComments,key,same,isTex,asset,relative,member,inputs,hasMain,hintOf,findMain,graph,configText,overviewOf,contextOf,Tree}
