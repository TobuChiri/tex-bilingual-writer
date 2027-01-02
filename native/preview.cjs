'use strict'
const fs=require('node:fs/promises')
const os=require('node:os')
const zlib=require('node:zlib')
const path=require('node:path')
const {execFile}=require('node:child_process')
const {hash,validate}=require('./files.cjs')
const inc=require('./incremental.cjs')
const {biberControl,stageBibs}=require('../studio/biber.cjs')
const {logHints}=require('../studio/diagnostics.cjs')
const positions=require('./locations.cjs')
const {key:pathKey}=require('./project.cjs')
const {promisify}=require('node:util')
const runTool=promisify(execFile)
const maxPdf=100*1024*1024
const inTemp=()=>path.join(os.tmpdir(),'texwriter-')
async function cleanup(dir){
  if(!dir)return
  const resolved=path.resolve(dir)
  if(path.dirname(resolved)!==path.resolve(os.tmpdir())||!/^texwriter-[a-zA-Z0-9]{6}$/.test(path.basename(resolved)))throw Error('临时目录路径异常。')
  await inc.detach(resolved)
  await fs.rm(resolved,{recursive:true,force:true,maxRetries:2}).catch(()=>{})
}
async function program(name){
  if(!['pdflatex','xelatex','lualatex','bibtex','biber','texcount','synctex','kpsewhich','xdvipdfmx'].includes(name))throw Error('不支持的 TeX 命令。')
  const exe=process.platform==='win32'?name+'.exe':name
  for(const item of (process.env.PATH||'').split(path.delimiter)){
    const dir=item.replace(/^"|"$/g,'')
    if(!path.isAbsolute(dir)||dir.startsWith('\\\\'))continue
    const file=path.join(dir,exe)
    try{if((await fs.stat(file)).isFile())return file}catch{}
  }
  throw Error('找不到 '+exe+'。请安装 TeX Live 并将 bin 目录加入 PATH，再重启应用。')
}
function toolEnvironment(cwd,base) {
  const pass=['PATH','SystemRoot','WINDIR','USERPROFILE','LOCALAPPDATA','APPDATA','PROGRAMDATA','HOME','HOMEDRIVE','HOMEPATH','LANG','LC_ALL','TEXMFVAR','TEXMFCACHE','TEXMFCNF','FONTCONFIG_PATH']
  const env={}
  for(const key of pass)if(process.env[key])env[key]=process.env[key]
  const search=base?['.',base,''].join(path.delimiter):'.'+path.delimiter
  return {...env,TEMP:cwd,TMP:cwd,TMPDIR:cwd,TEXINPUTS:search,BIBINPUTS:search,BSTINPUTS:search,openout_any:'p',openin_any:'p',shell_escape:'f'}
}
async function call(name,args,cwd,base,signal) {
  const exe=await program(name)
  try{
    const env=toolEnvironment(cwd,base)
    if(name==='biber')Object.assign(env,{TEMP:os.tmpdir(),TMP:os.tmpdir(),TMPDIR:os.tmpdir(),LANG:'C',LC_ALL:'C'})
    const out=await runTool(exe,args,{cwd,env,windowsHide:true,shell:false,timeout:name==='biber'||name==='lualatex'?180000:70000,signal,maxBuffer:6*1024*1024})
    return out.stdout
  }catch(e){
    if(signal?.aborted)throw Error('已取消编译。')
    if(e.killed)throw Error('TeX 处理超时，请检查是否缺少依赖。')
    const lines=(String(e.stdout||'')+'\n'+String(e.stderr||'')).split(/\r?\n/)
    const i=lines.findIndex(l=>/^!|\.tex:\d+:|^I couldn't open|^Error|ERROR -/.test(l))
    const msg=i>=0?lines.slice(i,i+3).join(' ').slice(0,420):''
    throw Error(name+' 处理失败。'+(msg||'请核对文件、依赖和 TeX 安装。'))
  }
}
function resolveEngine(setting,text) {
  if(setting!=='auto')return setting
  const head=String(text).slice(0,65536).replace(/^\uFEFF/,'').split(/\\begin\{document\}/)[0]
  const program=head.match(/^[ \t]*%[ \t]*!TeX[ \t]+(?:TS-)?program[ \t]*=[ \t]*(xe|lua|pdf)latex\s*$/im)
  if(program)return program[1].toLowerCase()+'latex'
  const preamble=head.replace(/%.*/g,'')
  // Select only known executables. Preamble hints never become process arguments.
  return /\\(?:usepackage|RequirePackage|documentclass)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\b(?:xeCJK|fontspec|xltxtra|ctex(?:art|book|rep|beamer)?|unicode-math)\b[^{}]*\}|\\(?:setCJKmainfont|setmainfont)\s*(?:\[|\{)|\\input\s*\{(?:\.\/)?zh-format(?:\.tex)?\}/i.test(preamble)?'xelatex':'pdflatex'
}
// BibTeX needs two subsequent TeX passes. Floats can move again as page
// numbers settle. Do not confuse loading rerunfilecheck.sty with a warning.
async function typeset({tex,readAux,bibtex,bcf,needBib=async()=>true,controls,firstDraft=false}){
  let previous=controls?await controls():null,changed=false,passes=0,log=''
  async function run(preliminary=false){
    log=await tex(preliminary)
    passes++
    if(controls){
      const current=await controls()
      changed=previous!==current
      previous=current
    }
  }
  await run(firstDraft)
  const aux=await readAux()
  const bib=!!(bcf&&await bcf())||/\\bibdata\{/.test(aux)&&/\\bibstyle\{/.test(aux)
  const rebuild=bib&&await needBib(aux)
  if(rebuild)await bibtex()
  const unresolved=/undefined references|undefined citations/i.test(log)
  const minimum=rebuild?3:(unresolved||firstDraft)?2:1
  const rerun=/Label\(s\) may have changed|\bre-?run\s+(?:\(?LaTeX\)?|to get\b|to resolve\b)|(?:^|\s)No file draft\.(?:toc|lof|lot)\./im
  while(passes<4&&(passes<minimum||changed||rerun.test(log)))await run(firstDraft&&passes+1<minimum)
  return {log,passes,bibtex:!!rebuild,bibUsed:bib,stable:!changed&&!rerun.test(log)}
}
async function readPdf(file) {
  let st
  try{st=await fs.lstat(file)}catch{throw Error('没有找到同名 PDF。可编译当前文稿或选择已生成的 PDF。')}
  if(!st.isFile()||st.isSymbolicLink()||st.size>maxPdf)throw Error('仅支持不超过 100 MiB 的常规 PDF。')
  const data=await fs.readFile(file)
  if(!data.subarray(0,1024).includes('%PDF-'))throw Error('不是可识别的 PDF。')
  return new Uint8Array(data)
}
async function olderThan(file,source){
  const [a,b]=await Promise.all([fs.stat(file).catch(()=>null),fs.stat(source).catch(()=>null)])
  return !a||!b||a.mtimeMs+1000<b.mtimeMs
}
async function belongsTo(file,pdf,input){
  const handle=await fs.open(file,'r')
  try{
    const buffer=Buffer.alloc(16384)
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0)
    let buf=buffer.subarray(0,bytesRead)
    if(file.endsWith('.gz'))buf=zlib.gunzipSync(buf,{finishFlush:zlib.constants.Z_SYNC_FLUSH,maxOutputLength:2*1024*1024})
    const entry=buf.toString('utf8').match(/^Input:1:([^\r\n]+)/m)?.[1]?.trim()
    if(!entry)return false
    const target=path.resolve(path.dirname(pdf),entry)
    // A basename match alone could silently bind a different main.tex.
    return path.relative(target,input)===''
  }finally{await handle.close()}
}
async function siblingIndex(pdf,input,version){
  const main=await fs.lstat(input).catch(()=>null)
  if(!main?.isFile())return null
  if(await olderThan(pdf,input))return null
  const base=pdf.replace(/\.pdf$/i,'')
  for(const ext of ['.synctex.gz','.synctex']){
    const file=base+ext
    const st=await fs.lstat(file).catch(()=>null)
    if(!st)continue
    if(!st.isFile()||st.size>maxPdf||st.mtimeMs+1000<main.mtimeMs)return null
    const out=await fs.lstat(pdf).catch(()=>null)
    // XeLaTeX can finish its PDF several seconds after the index.
    if(!out?.isFile()||Math.abs(out.mtimeMs-st.mtimeMs)>90000)return null
    const key=[file,st.size,st.mtimeMs,out.size,out.mtimeMs,main.size,main.mtimeMs].join('|')
    if(version?version!==key:!await belongsTo(file,pdf,input).catch(()=>false))return null
    return {version:key}
  }
  return null
}
async function previewChoice(file){
  const root=file.replace(/\.tex$/i,'.pdf')
  const base=path.join(path.dirname(file),'preview-vscode')
  const dir=await fs.lstat(base).catch(()=>null)
  if(!dir?.isDirectory()||dir.isSymbolicLink())return root
  const nested=path.join(base,path.basename(root))
  const [a,b]=await Promise.all([root,nested].map(f=>fs.lstat(f).catch(()=>null)))
  if(!b?.isFile()||b.size>maxPdf||b.mtimeMs<(a?.mtimeMs||0))return root
  if(a?.isFile()&&!await siblingIndex(nested,file))return root
  return nested
}
class Preview{
  constructor({store=null,cache=null}={}){this.scratch='';this.pdf='';this.active=null;this.digest='';this.input='';this.cache=cache||new inc.BuildCache();this.styles=new Map();this.store=store;this.index=null}
  cancel(){this.active?.abort()}
  async reset({retain=false}={}){
    this.cancel()
    if(retain)this.cache.clearUnnamed()
    else{this.cache.clear();this.styles.clear()}
    const old=this.scratch
    this.index=null
    this.pdf='';this.input='';this.scratch='';this.digest=''
    await cleanup(old)
  }
  async existing(file,other,embedded,source,project) {
    if(this.active)throw Error('请先等待当前编译结束。')
    const sibling=file?file.replace(/\.tex$/i,'.pdf'):embedded
    const related=file?await previewChoice(file):embedded
    let pdf=other||related
    const detached=!!other&&(!related||path.relative(other,related)!==''&&path.relative(other,sibling)!=='')
    let data
    try{data=await readPdf(pdf)}catch(e){
      if(other||pdf===sibling)throw e
      pdf=sibling;data=await readPdf(sibling)
    }
    await this.reset({retain:true})
    this.pdf=pdf;this.input=detached?'':file||'';this.digest=typeof source==='string'?hash(source):''
    const index=this.input?await siblingIndex(pdf,this.input):null
    this.version=index?.version
    this.index=index?await positions.indexFor(pdf,project,false):null
    return {data,name:path.basename(pdf),kind:detached?'选定的 PDF':pdf!==sibling?'VS Code 预览':file?'同名 PDF':'示例 PDF',
      detached,sync:!!index,older:!!(this.input&&await olderThan(pdf,this.input))}
  }
  async compile(text,file,engine,{force=false,project,extra,header=text,saveCache=true,bibliography='auto'}={}) {
    if(this.active)throw Error('已经在编译。')
    validate(text)
    if(!['auto','bibtex','biber','none'].includes(bibliography)||!['pdflatex','xelatex','lualatex'].includes(engine))throw Error('编译参数无效。')
    const base=file?path.dirname(file):null
    if(base?.includes(path.delimiter))throw Error('项目路径含搜索路径分隔符，请另存到其他目录。')
    const key=inc.identity(file,engine)+'-'+bibliography
    let diskId,cacheSource='none'
    const ctrl=new AbortController(),started=performance.now()
    this.active=ctrl
    const check=()=>{if(ctrl.signal.aborted)throw Error('已取消编译。')}
    const run=async(record,mode)=>{
      const root=await fs.mkdtemp(inTemp())
      let keep=false
      try{
        const {dir,search}=await inc.workspace(root,base)
        const p=path.join(dir,'draft.pdf')
        await fs.writeFile(path.join(dir,'draft.tex'),text,'utf8')
        await positions.stage(dir,project,extra)
        await inc.prepareIncludes(dir,base,text)
        if(record)await inc.seed(dir,record)
        check()
        const args=['-no-shell-escape','-no-parse-first-line','-interaction=nonstopmode','-halt-on-error','-file-line-error','-synctex=1']
        const invoke=(name,params)=>call(name,params,dir,search,ctrl.signal)
        const optimize=!record&&mode==='full'
        const xdv=engine==='xelatex'&&optimize&&await program('xdvipdfmx').then(()=>true,()=>false)
        const firstDraft=engine==='pdflatex'&&optimize&&/\\(?:bibliography|label|tableofcontents|ref)\b/.test(text.replace(/%.*/g,''))
        const tex=draft=>invoke(engine,[...args,...(xdv?['-no-pdf']:draft?['-draftmode']:[]),'draft.tex'])
        let bibKey=null,pendingKey=null,bcf=null
        const resolveStyle=async name=>{
          let target=this.styles.get(name)
          if(!target){
            target=(await invoke('kpsewhich',['-format=bst',name])).trim()
            if(target&&this.styles.size<64)this.styles.set(name,target)
          }
          return target
        }
        const {log,passes,bibtex,bibUsed,stable}=await typeset({
          tex,firstDraft,readAux:()=>inc.collectAux(dir),controls:()=>inc.lists(dir),
          bcf:async()=>{
            if(bibliography==='none')return false
            bcf=await biberControl(dir,base)
            if(bcf&&bibliography==='bibtex')throw Error('检测到 biblatex 的 Biber 控制文件。请把工程文献工具切回自动或 Biber。')
            return !!bcf
          },
          needBib:async aux=>{
            if(bibliography==='none')return false
            if(!bcf&&bibliography==='biber')throw Error('检测到 BibTeX 文献指令。需要 Biber 时请在导言区启用 biblatex 的 biber 后端。')
            if(bcf){bibKey=bcf.key;return bibKey!==record?.bibKey}
            pendingKey=inc.bibliographyKey(aux,base,resolveStyle,dir).catch(()=>null)
            if(!record?.bibKey)return true
            bibKey=await pendingKey
            check()
            return !bibKey||bibKey!==record.bibKey
          },
          bibtex:async()=>{
            if(!bcf)return invoke('bibtex',['draft'])
            await stageBibs(dir,bcf)
            return invoke('biber',['--noconf','draft'])
          }
        })
        check()
        if(xdv)await invoke('xdvipdfmx',['-q','-o','draft.pdf','draft.xdv'])
        if(pendingKey)bibKey=await pendingKey
        const data=await readPdf(p)
        const warnings=log.split(/\r?\n/).filter(l=>/undefined (?:citations|references)|Overfull \\[hv]box|LaTeX Warning:/.test(l)).slice(0,16)
        // Never mark the wrong bibliography as reusable when a database is
        // edited during the TeX runs. Keep the last successful preview intact.
        if(bibKey&&!bcf){
          const finalAux=await inc.collectAux(dir)
          const currentKey=await inc.bibliographyKey(finalAux,base,resolveStyle,dir).catch(()=>null)
          if(currentKey!==bibKey)throw Error('编译期间引用或文献库发生变化。请重新编译当前稿件。')
        }
        if(!stable)warnings.push('四轮排版后目录或交叉引用仍有变化，请检查引用并尝试完整重编译。')
        if(bibliography==='none')warnings.unshift('本工程已选择跳过文献处理。')
        else if(bcf&&/please.*run.*biber/i.test(log))warnings.unshift('Biber 输出仍有未解决的引用，请核对引用键。')
        const diagnostics=logHints(log,project)
        const saved=stable?await inc.snapshot(dir,header,bibKey).catch(()=>null):null
        const mapped=await positions.indexFor(p,project,true)
        check()
        await inc.detach(root)
        check()
        const old=this.scratch
        let persisted=false
        this.cache.put(key,saved)
        if(diskId&&saveCache)persisted=await this.store.put(diskId,saved).catch(()=>false)
        this.index=mapped
        this.scratch=root;this.pdf=p;this.input='draft.tex';this.digest=hash(text);keep=true
        await cleanup(old)
        return {data,name:'当前草稿',kind:'已编译',warnings,diagnostics,sync:true,engine,backend:bibliography==='none'?'none':bcf?'biber':bibUsed?'bibtex':'none',passes,mode,cacheSource:record?cacheSource:'none',persisted,bibtex,bibUsed,ms:Math.round(performance.now()-started)}
      }finally{if(!keep)await cleanup(root)}
    }
    try{
      let record=force?null:this.cache.find(key,header)
      if(record)cacheSource='memory'
      if(this.store?.enabled&&file){
        diskId=await this.store.id(file,bibliography==='auto'?engine:engine+'-'+bibliography,await program(engine)).catch(()=>null)
        if(!record&&!force&&diskId){
          const saved=await this.store.get(diskId)
          if(saved?.head===inc.preamble(header)){record=saved;cacheSource='disk'}
        }
      }
      check()
      try{return await run(record,record?'incremental':force?'forced':'full')}
      catch(e){
        check()
        const badSeed=record&&/编译缓存|draft\.(?:aux|bbl|out|toc|lof|lot|brf|loa|nav|snm)\b/i.test(e.message)
        const incompatible=!record&&!force&&/xdvipdfmx|unknown option|unrecognized option|没有找到同名 PDF/i.test(e.message)
        if(!badSeed&&!incompatible)throw e
        return await run(null,'retry')
      }
    }catch(e){
      if(!/\\documentclass\b/.test(text)&&/Missing \\begin|no legal \\end|Undefined control sequence|Emergency stop/i.test(e.message)){
        throw Error('这可能是子文件。请打开含 \\documentclass 的主稿后编译。'+e.message)
      }
      throw e
    }finally{this.active=null}
  }
  async sync(arg){
    if(!this.pdf||!this.input)throw Error('请先编译当前草稿以启用双向定位。')
    const source=arg.file&&this.index?.files.get(pathKey(arg.file))
    if(arg.file&&this.index&&!source&&arg.line!=null)throw Error('当前章节不在这次排版结果中，请编译主稿。')
    if(hash(arg.text)!==(source?source.digest:this.digest))throw Error('文稿已修改，请先编译当前草稿再定位。')
    const dir=path.dirname(this.pdf), name=path.basename(this.pdf)
    if(!this.scratch) {
      const index=await siblingIndex(this.pdf,this.input,this.version)
      if(!index||index.version!==this.version)throw Error('当前 PDF 的定位信息缺失或已变化，请重新编译。')
    }
    if(arg.line!=null) {
      if(!Number.isInteger(arg.line)||arg.line<1||arg.line>1000000)throw Error('无效行号。')
      const column=Number.isSafeInteger(arg.column)&&arg.column>=0&&arg.column<4000000?arg.column+1:1
      const tag=source?.tag||path.basename(this.input)
      const out=await call('synctex',['view','-i',arg.line+':'+column+':'+tag,'-o',name],dir)
      const m=out.match(/Page:(\d+)\s+x:([-\d.]+)\s+y:([-\d.]+)/)
      if(!m)throw Error('未找到对应排版位置，请双击英文正文。')
      const hit={page:Number(m[1]),x:Number(m[2]),y:Number(m[3])}
      const area=out.slice(m.index+m[0].length).match(/^\s*h:([-\d.]+)\s+v:([-\d.]+)\s+W:([-\d.]+)\s+H:([-\d.]+)/)
      if(area){
        const [,left,bottom,width,height]=area.map(Number)
        // The baseline of a table row may land exactly on the outer box.
        // Pick a point *inside* the first cell to avoid selecting the float.
        if(width>10&&height>3&&height<40){
          hit.x=Math.max(left+Math.min(6,width*.18),Math.min(left+width-2,hit.x))
          hit.y=Math.min(bottom-1,Math.max(bottom-height+1,hit.y))
        }
      }
      return hit
    }
    if(!Number.isInteger(arg.page)||arg.page<1||![arg.x,arg.y].every(n=>Number.isFinite(n)&&n>=0&&n<100000))throw Error('定位参数无效。')
    const out=await call('synctex',['edit','-o',[arg.page,arg.x.toFixed(2),arg.y.toFixed(2),name].join(':')],dir)
    if(this.index){
      for(const row of out.matchAll(/Input:([^\r\n]+)\s+Line:(\d+)/g)){
        const resolved=positions.fromTag(this.index,row[1])
        if(resolved&&Number(row[2])>0)return {line:Number(row[2]),relative:resolved.name}
      }
      throw Error('此处不对应当前工程中的 TeX 正文。')
    }
    const match=out.match(/Input:(.+?)\s+Line:(\d+)/)
    if(!match||path.relative(path.resolve(dir,match[1].trim()),path.resolve(dir,this.input))!=='')throw Error('此处不对应当前主文件，请双击正文。')
    return {line:Number(match[2])}
  }
}
module.exports={Preview,program,resolveEngine,typeset,toolEnvironment}
