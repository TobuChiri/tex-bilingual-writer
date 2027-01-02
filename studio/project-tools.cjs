'use strict'
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os')
const {execFile}=require('node:child_process')
const {createHash,randomUUID}=require('node:crypto')
const {graph,key,relative,member,configText,stripComments,hasMain}=require('../native/project.cjs')
const {relativeName}=require('../native/incremental.cjs')
const {resolveEngine,program,Preview,toolEnvironment}=require('../native/preview.cjs')
const {extract}=require('./diagnostics.cjs')
const normal=s=>s.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n')
const tools=['pdflatex','xelatex','lualatex','bibtex','biber','synctex','texcount','kpsewhich']
async function installed(){
 return Object.fromEntries(await Promise.all(tools.map(async n=>[n,!!await program(n).catch(()=>null)])))
}
function setup(input){
 const engine=input.engine||'inherit',bibliography=input.bibliography||'auto'
 if(!['inherit','auto','pdflatex','xelatex','lualatex'].includes(engine)||!['auto','bibtex','biber','none'].includes(bibliography))throw Error('请选择有效的排版引擎和文献处理方式。')
 return {engine,bibliography}
}
async function collect(ctx){
 if(!ctx.main)throw Error('请先指定主文件。')
 const root=path.dirname(ctx.main)
 const changes=new Map(),extra=new Map()
 for(const [file,body] of [...(ctx.overlays||[]),[ctx.file,ctx.text]]){
  if(!relative(root,file)||typeof body!=='string')continue
  if(/\.tex$/i.test(file))changes.set(key(file),body)
  else if(/\.(?:bib|bst|cls|sty)$/i.test(file))extra.set(file,body)
 }
 const info=await graph(ctx.main,changes)
 return {...info,extra}
}
function bibs(text){
 const out=[]
 for(const m of text.matchAll(/\\(?:bibliography|addbibresource|addglobalbib|addsectionbib)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)){
  for(const entry of m[1].split(',')){
   const name=entry.trim();if(name)out.push(/\.bib$/i.test(name)?name:name+'.bib')
  }
 }
 return out
}
async function localFile(info,raw,max=16777216){
 const name=relativeName(raw)
 if(!name||name.split('/').some(t=>t.startsWith('.')))return
 const f=await member(info.base,name)
 if(!f)return
 const extra=info.extra?.get(f)??info.sources.get(key(f))?.text
 if(typeof extra==='string')return {file:f,name,data:Buffer.from(extra)}
 const st=await fs.stat(f)
 if(st.size>max)throw Error('文件过大，请单独处理 '+name)
 return {file:f,name,data:await fs.readFile(f)}
}
function flatten(info){
 const seen=new Set()
 function visit(r){
  if(!r||seen.has(r.name))return ''
  seen.add(r.name)
  return stripComments(r.text).replace(/\\(?:input|include|subfile)(?![a-zA-Z@])\s*(?:\{([^{}%\n]+)\}|([A-Za-z0-9_./-]+))/g,(_,x,y)=>{
   const file=(x||y).trim()
   const child=info.sources.get(key(path.join(info.base,/\.tex$/i.test(file)?file:file+'.tex')))
   return '\n'+visit(child)+'\n'
  })
 }
 return visit(info.root)
}
// Count a flattened source snapshot in the background. Reading the result never
// takes the document lock. Keep no paths or source text in the short-lived cache.
function countQueue(run,clock=Date.now){
 const jobs=new Map()
 let running=0
 function prune(){
  for(const [id,x] of jobs)if(x.done&&clock()>=x.until)jobs.delete(id)
 }
 function start(info){
  prune()
  const txt=flatten(info),hash=createHash('sha256').update(txt).digest('hex')
  for(const [key,job] of jobs)if(job.hash===hash)return key
  if(running>=2)return null
  while(jobs.size>=16){
   const first=[...jobs.keys()].find(id=>jobs.get(id).done)
   if(!first)return null
   jobs.delete(first)
  }
  const id=randomUUID(),job={hash,done:false}
  running++
  job.value=Promise.resolve().then(()=>run(txt)).catch(()=>null).then(total=>{
   running--
   job.done=true
   const valid=Number.isSafeInteger(total)&&total>=0
   job.until=clock()+(valid?60000:0)
   return valid?total:null
  })
  jobs.set(id,job)
  return id
 }
 async function read(id){
  if(typeof id!=='string'||id.length!==36)return null
  const job=jobs.get(id)
  if(!job||job.done&&clock()>job.until)return null
  return job.value
 }
 return {read,start}
}
async function countText(txt){
 const exe=await program('texcount')
 return new Promise((resolve,reject)=>{
  // Windows may report process exit much later than a timeout. Never keep
  // the renderer waiting for a process which already exceeded its budget.
  const timer=setTimeout(()=>reject(Error('TeXcount 超时。')),15000)
  timer.unref()
  const proc=execFile(exe,['-utf8','-sum=1,1,1','-sub=none','-template=TOTAL={SUM}\\n','-'],
   {windowsHide:true,shell:false,timeout:14000,cwd:os.tmpdir(),maxBuffer:2*1024*1024,env:{...toolEnvironment(os.tmpdir()),LC_ALL:'C',LANG:'C'}},
   (err,stdout)=>{clearTimeout(timer);const match=/^TOTAL=(\d+)\s*$/m.exec(stdout)
    if(err||!match)return reject(Error('未能完成 TeXcount，文稿和估算词数仍可使用。'))
    resolve(Number(match[1]))})
  proc.stdin.on('error',()=>{});proc.stdin.end(txt)
 })
}
const counts=countQueue(countText)
const texcount=info=>countText(flatten(info))
function indexSource(source,db){
 const lines=stripComments(source.text).split('\n')
 const item=(k,line,kind,title='')=>({key:k.trim(),name:source.name,line:line+1,kind,title:title.trim().slice(0,115)})
 let heading=''
 for(const [i,s] of lines.entries()){
  const h=/\\(?:chapter|(?:sub)*section|caption)\*?(?:\[[^\]]*\])?\{([^{}]+)/.exec(s)
  if(h)heading=h[1]
  for(const m of s.matchAll(/\\(label|bibitem|(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref))\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}/g)){
   const tag=m[1],def=tag==='label'||tag==='bibitem',kind=tag==='bibitem'||/cite/i.test(tag)?'cite':'ref'
   if(tag==='href'||tag==='hyperref'||tag==='nocite'&&m[2]==='*')continue
   for(const name of m[2].split(','))if(name.trim()&&!/[\\{}]/.test(name))db[def?'entries':'uses'].push(item(name,i,kind,heading))
  }
 }
}
async function index(info){
 const db={entries:[],uses:[],problems:[],bib:[]}
 const files=new Set()
 for(const source of info.sources.values()){
  indexSource(source,db)
  for(const n of bibs(stripComments(source.text)))files.add(n)
 }
 if(files.size>128)throw Error('文献库数量过多。')
 let bytes=0
 for(const raw of files){
  const record=await localFile(info,raw)
  if(!record){db.problems.push({message:'文献库不可用 · '+raw,level:'warning'});continue}
  if((bytes+=record.data.length)>33554432)throw Error('文献库过大，请拆分后重试。')
  db.bib.push(record.name)
  const text=record.data.toString('utf8'),refs=[...text.matchAll(/^[ \t]*@(?!comment\b|string\b|preamble\b)([a-z]+)\s*[{(]\s*([^,{}\s]+)\s*,/gim)]
  let last=0,line=1
  for(const [i,m] of refs.entries()){
   line+=text.slice(last,m.index).split('\n').length-1;last=m.index
   const chunk=text.slice(last,Math.min(refs[i+1]?.index??text.length,last+8000))
   const title=chunk.match(/\btitle\s*=\s*[{"](.{1,400})/i)?.[1]?.split(/[}"]/)[0]?.trim().slice(0,120)||m[1]
   db.entries.push({key:m[2],kind:'cite',name:record.name,line,title})
  }
 }
 const ids=new Set()
 for(const r of db.entries){
  const id=r.kind+'#'+r.key
  if(ids.has(id))db.problems.push({...r,message:'重复定义 · '+r.key,level:'warning'})
  ids.add(id)
 }
 for(const r of db.uses)if(!ids.has(r.kind+'#'+r.key))db.problems.push({...r,message:(r.kind==='cite'?'未找到文献 · ':'未找到标签 · ')+r.key,level:'warning'})
 for(const name of info.missing)db.problems.push({message:'子文件缺失 · '+name,level:'error'})
 return db
}
function settingsFor(cfg,ctx,info){
 const {engine,bibliography}=setup(cfg)
 const actual=resolveEngine(engine==='inherit'?ctx.defaultEngine||'auto':engine,configText(info))
 return {engine,bibliography,actual}
}
async function inspect(ctx,settings,defer=false){
 const info=await collect(ctx)
 const cfg=settingsFor(settings,ctx,info)
 const [found,db,total]=await Promise.all([installed(),index(info),defer?null:texcount(info).catch(()=>null)])
 const countId=defer&&found.texcount?counts.start(info):null
 return {countId,tools:found,count:info.sources.size,inputs:[...info.sources.values()].map(x=>x.name),bibliographies:db.bib,
  main:info.root.name,linked:info.sources.has(key(ctx.file)),total,...cfg,hasMain:hasMain(info.root.text),
  entries:db.entries.slice(0,8000),problems:db.problems.slice(0,180),duplicates:db.problems.length}
}
async function testBuild(ctx,settings){
 const info=await collect(ctx)
 const opt=settingsFor(settings,ctx,info)
 if(!hasMain(info.root.text))throw Error('请打开主稿，或在子文件开头指定 % !TeX root = ../main.tex。')
 if(!await ctx.confirm('在本机检查排版？','使用 '+opt.actual+' 在临时目录编译 '+info.root.name+'，文献工具 '+opt.bibliography+'。禁用 shell escape，TeX 仍可读取文件。请仅处理可信工程。不会改写现有 PDF。','开始检查'))return {cancel:true}
 const p=new Preview()
 try{
  const {warnings,diagnostics,engine,backend,ms,passes}=await p.compile(info.root.text,info.main,opt.actual,{bibliography:opt.bibliography,project:info,header:configText(info),extra:info.extra,saveCache:false})
  return {ok:true,engine,backend,ms,passes,diagnostics,warnings}
 }catch(e){return {ok:false,error:e.message,diagnostics:extract(e.message,info)}}
 finally{await p.reset()}
}
module.exports={countQueue,readCount:counts.read,installed,setup,collect,localFile,index,indexSource,texcount,bibs,flatten,settingsFor,inspect,testBuild}
