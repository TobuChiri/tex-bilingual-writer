'use strict'
// Only local, trusted manuscripts. The original files and build tree are read-only.
const fs=require('node:fs/promises'), path=require('node:path')
const {promisify}=require('node:util')
const run=promisify(require('node:child_process').execFile)
const deflate=promisify(require('node:zlib').deflateRaw)
const {randomBytes}=require('node:crypto')
const MAX=128*1024*1024
const slash=s=>s.replaceAll('\\','/')
const allowed=/\.(?:tex|cls|sty|bib|bst|png|jpg|jpeg|pdf)$/i
const textFile=/\.(?:tex|cls|sty|bib|bst)$/i
function safeName(raw){
 const name=raw.replace(/^(\.\/)+/,'')
 if(!allowed.test(name)||name.length>220||name.split('/').some(c=>
    !/^[\p{L}\p{N}_()+\-][\p{L}\p{N}_(). +\-]*$/u.test(c)||/[ .]$/.test(c)||
    /^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(c)||
    /(?:^|[_.-])(?:bak|backup|archive|history|secret|credentials?|private|token|password|api[-_]?key|preview-vscode|node_modules)(?:[_.-]|$)/i.test(c))){
  throw Error('依赖项不在允许范围内，请检查相对路径和文件名。'+raw)
 }
 return name
}
function clean(text){
 // Keep a trailing % to preserve TeX's no-newline semantics. Do not turn
 // comment-only lines into blank lines (these would introduce paragraphs).
 return text.split(/\r?\n/).map(line=>{
  for(let i=0;i<line.length;i++){
   if(line[i]==='\\'){i++;continue}
   if(line[i]==='%')return line.slice(0,i+1)
  }
  return line
 }).join('\n')
}
function sensitive(text){
 return /(?:[A-Za-z]:[\\/]Users[\\/]|(?:^|[\s{="'(])(?:[a-z]:[\\/]|\/(?:home|Users|mnt|Volumes|tmp|root|private|var|opt)\/)|\\\\[\w.-]+\\[\w.-]+|(?:^|[\s{])~\/|(?:https?|ftp):\/\/[^\s/]+:[^\s/]+@|(?:api[ _-]?key|access[ _-]?token|password|bearer|secret)\s*["']?\s*[:=]\s*\S|bearer\s+[\w.-]{12,}|(?:sk-|gh[pousr]_|github_pat_)[\w.-]{16,}|-----BEGIN [\w ]*PRIVATE KEY)/im.test(text)
}
async function small(file,limit=8*1024*1024){
 try{
  const stat=await fs.lstat(file)
  if(stat.isFile()&&stat.size<=limit)return await fs.readFile(file,'utf8')
 }catch(e){if(e.code!=='ENOENT')throw e}
 return ''
}
// Audit without reserializing BibTeX. Macro expansion, crossrefs and custom
// citation commands make automatic pruning unsafe. Never echo field values.
function reviewBibliographies(data,sources,issues){
 const cited=new Set(),warnings=[]
 for(const {text} of sources){
  for(const m of text.matchAll(/\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}/gi))
   for(const key of m[1].split(','))cited.add(key.trim())
 }
 for(const [name,bytes] of data){
  if(!/\.bib$/i.test(name))continue
  const text=bytes.toString('utf8'),privateFields=new Set(),extras=new Set(),keys=new Set()
  for(const m of text.matchAll(/(?:^|,)\s*([a-z][\w-]*)\s*=/gim)){
   const field=m[1].toLowerCase()
   if(/^(?:file\d*|attachments?|local-url|local-file|owner|username|email|annote|annotation|private|groups?|bdsk-file-\d+)$/.test(field))privateFields.add(field)
   else if(/^(?:abstract|keywords?|notes?|comments?|timestamp|date-added|date-modified|readstatus)$/.test(field))extras.add(field)
  }
  if(privateFields.size)issues.push(name+' 含可能泄露个人信息或附件的字段 '+[...privateFields].join('、')+'。请核对并为投稿另备精简文献库。')
  if(/@comment\b/i.test(text))extras.add('@comment')
  if(/^[ \t]*%/m.test(text))extras.add('% 注释')
  for(const m of text.matchAll(/@([a-z][\w-]*)\s*[{(]\s*([^,\s{}()]+)\s*,/gi)){
   if(!/^(?:comment|preamble|string)$/i.test(m[1]))keys.add(m[2])
  }
  const unused=cited.has('*')?0:[...keys].filter(k=>!cited.has(k)).length
  if(extras.size)warnings.push(name+' 含附加字段或注释 '+[...extras].join('、')+'，请核对匿名信息。')
  if(unused)warnings.push(name+' 有 '+unused+' 项未发现直接引用，可能包括宏或间接引用。')
 }
 return warnings
}
function recorded(fls,dir){
 const names=new Set()
 for(const l of fls.split(/\r?\n/)){
  if(!l.startsWith('INPUT '))continue
  const name=slash(path.relative(dir,path.resolve(dir,l.slice(6))))
  if(!name.startsWith('../')&&!path.isAbsolute(name)&&allowed.test(name))names.add(name)
 }
 return names
}
function filesIn(source){
 const deps=[]
 const graphicsPaths=['']
 for(const m of source.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]*\})+)\s*\}/g)){
  for(const p of m[1].matchAll(/\{([^{}]*)\}/g))graphicsPaths.push(p[1])
 }
 for(const m of source.matchAll(/\\(includegraphics\*?|input|include|documentclass|usepackage|RequirePackage|bibliography|bibliographystyle|addbibresource)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g)){
  const cmd=m[1]
  for(const raw of m[2].split(',')){
   const name=raw.trim()
   if(cmd.startsWith('includegraphics')){
    const patterns=graphicsPaths.flatMap(p=>/\.(?:pdf|png|jpe?g)$/i.test(name)?[p+name]:['.pdf','.png','.jpg','.jpeg'].map(x=>p+name+x))
    deps.push({patterns,image:true})
   }else{
    const suffix={input:'tex',include:'tex',usepackage:'sty',RequirePackage:'sty',documentclass:'cls',bibliography:'bib',addbibresource:'bib',bibliographystyle:'bst'}[cmd]
    deps.push({patterns:[name.endsWith('.'+suffix)?name:name+'.'+suffix],optional:['sty','cls','bst'].includes(suffix)})
   }
  }
 }
 return deps
}
function matchesPattern(pattern,file){
 if(pattern===file)return true
 if(!/#\d/.test(pattern))return false
 const parts=pattern.split(/#\d/).map(s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&'))
 return new RegExp('^'+parts.join('[^/]+')+'$').test(file)
}
async function collect(dir,root,fls=''){
 if(!['main.tex','chinese.tex'].includes(root))throw Error('请选择主稿。')
 const names=recorded(fls,dir),data=new Map(),issues=[],seen=new Set(),sources=[]
 let total=0,mtime=0
 async function read(raw,optional=false){
  const name=safeName(raw)
  if(data.has(name))return true
  if(data.size>=500)throw Error('依赖文件超出 500 个，请检查依赖路径。')
  let stat,current=dir
  try{
   for(const part of name.split('/')){
    current=path.join(current,part)
    stat=await fs.lstat(current)
    if(stat.isSymbolicLink())throw Error('打包会跳过链接。请改用普通文件。'+name)
   }
  }catch(e){
   if(e.code==='ENOENT'&&optional)return false
   throw e
  }
  if(!stat.isFile()||stat.nlink>1)throw Error('请改用独立的普通文件。'+name)
  if((total+=stat.size)>MAX)throw Error('依赖文件合计超过 128 MiB，请检查后手工打包。')
  mtime=Math.max(mtime,stat.mtimeMs)
  let buffer=await fs.readFile(current)
  if(textFile.test(name)){
   const source=new TextDecoder('utf-8',{fatal:true}).decode(buffer)
   let text=source
   if(/\.tex$/i.test(name)){
    if(/\\(?:verb\*?(?![A-Za-z])|begin\s*\{(?:lstlisting|minted|verbatim\*?|Verbatim)\})/.test(clean(source)))
     issues.push(name+' 包含原样输出环境，无法安全移除注释，请手工打包。')
    text=clean(source)
    sources.push({name,text,source})
   }
   if(sensitive(text))issues.push(name+' 可能含本机绝对路径或密钥，请核对后再打包。')
   if(/\.tex$/i.test(name))buffer=Buffer.from(text)
  }else if(/(?:[A-Za-z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)[\w.-]{2,}|(?:sk-|gh[pousr]_|github_pat_)[\w.-]{16,}|-----BEGIN [\w ]*PRIVATE KEY/i.test(buffer.toString('latin1'))){
   issues.push(name+' 中存在明文路径或敏感标记，请检查图片元数据。')
  }
  data.set(name,buffer)
  return true
 }
 await read(root)
 // Walk only literal dependencies. For macro-generated image names require
 // BOTH a matching source pattern and an input from the compiler's recorder.
 for(const {name,text} of sources){
  for(const dep of filesIn(text)){
   const key=JSON.stringify(dep)
   if(seen.has(key))continue
   seen.add(key)
   const {patterns,optional,image}=dep
   if(image&&patterns.some(x=>/#\d/.test(x))){
    let count=0
    for(const file of names){
     if(patterns.some(p=>matchesPattern(p.replace(/^\.\//,''),file))){await read(file);count++}
    }
    if(!count)issues.push(name+' 中有宏拼接的图片名，未在 .fls 找到记录，请先编译。')
    continue
   }
   let found=false
   for(const p of patterns){
    if(await read(p,true)){found=true;break}
   }
   if(!found&&!optional)issues.push(name+' 缺少依赖 '+patterns[0])
  }
 }
 const bibWarnings=reviewBibliographies(data,sources,issues)
 return {data,issues,mtime,sources,bibWarnings}
}

async function tool(command,args,opts={}){
 try{
  return (await run(command,args,{encoding:'buffer',windowsHide:true,maxBuffer:24*1024*1024,timeout:30000,...opts})).stdout
 }catch(e){
  if(e.code==='ENOENT')throw Error('找不到 '+command+'。请将 TeX Live 或 Poppler 的 bin 目录加入 PATH 并重新打开 VS Code。')
  const detail=(e.stdout?.toString()||e.stderr?.toString()||'').split(/\r?\n/).filter(x=>/^!|:\d+:|error|not found|could not|failed/i.test(x)).slice(0,3).join(' ').slice(0,400)
  throw Error(command+(e.killed?' 超时。':' 执行失败。')+(detail||'请确认文件有效、未加密且依赖工具已安装。'))
 }
}
async function pdfInfo(file){
 const raw=(await tool('pdfinfo',[file])).toString()
 const pages=Number(raw.match(/^Pages:\s*(\d+)/m)?.[1])
 if(!pages)throw Error('无法读取 PDF 页数，请检查文件是否有效。')
 return {pages,author:raw.match(/^Author:[ \t]*(.*)$/m)?.[1]?.trim()||''}
}
function warnings(log){
 return [...new Set(log.split(/\r?\n/).filter(x=>/^! |(?:LaTeX|Package .*?) (?:Error|Warning):.*(?:undefined|multiply defined|rerun|not found)|Overfull \\[hv]box|Fatal error|Warning--|I couldn't open|I found no/i.test(x)))]
}
function report(bundle,log='',info={},limit=0,tasks=0){
 const flags=[...bundle.issues,...(bundle.bibWarnings||[]),...warnings(log)]
 if(!log)flags.push('未找到编译日志。请先编译并检查输出目录。')
 if(limit&&info.pages>limit)flags.push('超出当前设置的 '+limit+' 页限制。')
 if(info.author&&!/(?:anonymous|withheld for review|匿名)/i.test(info.author))flags.push('PDF 作者元数据非空。若需匿名，请核对作者信息。')
 if(tasks)flags.push('尚有 '+tasks+' 条本地待办或批注未解决。')
 const refs=new Set(), labels=new Map()
 for(const {name,text,source} of bundle.sources){
  source.split(/\r?\n/).forEach((line,i)=>{if(/\b(?:FIXME|TODO)\b|\\todo\b|待修改|待补充/.test(line))flags.push(name+' 第 '+(i+1)+' 行含待办标记。')})
  for(const m of text.matchAll(/\\(?:[vVcCaAegp]?ref|pageref|autoref|eqref|cref|Cref)\*?\{([^}]+)\}/g))
   for(const r of m[1].split(','))refs.add(r.trim())
  for(const m of text.matchAll(/\\label\{([^}]+)\}/g)){
   if(labels.has(m[1]))flags.push('重复标签 '+m[1])
   labels.set(m[1],name)
  }
 }
 for(const [k,name] of labels)if(/^(?:fig|tab|tbl|table)[:_-]/i.test(k)&&!refs.has(k))flags.push(name+' 未发现对 '+k+' 的引用。')
 return flags
}


const crcTable=Uint32Array.from({length:256},(_,n)=>{
 let c=n
 for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)
 return c
})
function crc32(bytes){
 let c=0xffffffff
 for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8)
 return (c^0xffffffff)>>>0
}
// ZIP32 only. collect() limits size and entry count; there are no directory
// probes at this stage and no shell expansion of manuscript filenames.
async function zip(files){
 const local=[],central=[]
 let offset=0
 for(const [key,bytes] of files){
  const name=Buffer.from(safeName(key))
  const method=textFile.test(key)?8:0,packed=method?await deflate(bytes):bytes
  const h=Buffer.alloc(30)
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(2048,6)
  h.writeUInt16LE(method,8);h.writeUInt16LE(33,12)
  h.writeUInt32LE(crc32(bytes),14);h.writeUInt32LE(packed.length,18)
  h.writeUInt32LE(bytes.length,22);h.writeUInt16LE(name.length,26)
  local.push(h,name,packed)
  const c=Buffer.alloc(46)
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);h.copy(c,6,4)
  c.writeUInt32LE(offset,42)
  central.push(c,name)
  offset+=h.length+name.length+packed.length
 }
 const index=Buffer.concat(central),end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10)
 end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,index,end])
}
async function verify(bundle,root,parent,withPdf,limit,tasks){
 if(bundle.issues.length)throw Error(bundle.issues.slice(0,3).join(' '))
 const dir=await fs.mkdtemp(path.join(parent,'tw-verify-'))
 try{
  for(const [key,bytes] of bundle.data){
   const file=path.join(dir,safeName(key))
   await fs.mkdir(path.dirname(file),{recursive:true})
   await fs.writeFile(file,bytes,{flag:'wx'})
  }
  // Trusted workspaces only. Disable user/project latexmkrc files and shell escapes.
  const env={...process.env,LC_ALL:'C',openin_any:'p',openout_any:'p'}
  for(const k in env)if(/^(?:TEXINPUTS|TEXMFOUTPUT|BIBINPUTS|BSTINPUTS|TEXMFHOME|TEXMFCONFIG|TEXMFVAR|TEXMFOUTPUTDIR|LATEXMKRC|.*(?:TOKEN|API_KEY|SECRET|PASSWORD).*)$/i.test(k))delete env[k]
  await tool('latexmk',['-norc',root==='chinese.tex'?'-xelatex':'-pdf','-recorder','-interaction=nonstopmode','-file-line-error','-halt-on-error','-no-shell-escape',root],{cwd:dir,timeout:150000,env})
  const stem=path.parse(root).name,base=path.join(dir,stem)
  const log=await small(base+'.log')+'\n'+await small(base+'.blg')
  if(/undefined (references|citations)|(?:Citation|Reference) .*undefined|multiply defined|Warning--I didn't find a database entry/i.test(log))
   throw Error('副本仍有未解析的引用或重复标签，请修复后重新打包。')
  const used=recorded(await small(base+'.fls'),dir)
  if(!used.has(root))throw Error('未能读取干净编译的依赖记录，已取消打包。')
  const files=new Map()
  for(const [name,bytes] of bundle.data){
   if(used.has(name)||/\.(?:bib|bst)$/i.test(name))files.set(name,bytes)
  }
  const info=await pdfInfo(base+'.pdf')
  if(withPdf){
   const stat=await fs.lstat(base+'.pdf')
   if(!stat.isFile()||stat.size>MAX)throw Error('PDF 不是普通文件或超过 128 MiB。')
   files.set(stem+'.pdf',await fs.readFile(base+'.pdf'))
  }
  return {files,info,flags:report(bundle,log,info,limit,tasks)}
 }finally{
  // Only the unique directory created above, never the original manuscript.
  if(path.dirname(path.resolve(dir))===path.resolve(parent)&&path.basename(dir).startsWith('tw-verify-'))
   await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:150})
 }
}

async function page(file,index){
 const b=await tool('pdftoppm',['-f',String(index),'-l',String(index),'-scale-to','1700','-png','-singlefile',file])
 if(!b.subarray(1,4).equals(Buffer.from('PNG')))throw Error('页面渲染失败，请检查 pdftoppm。')
 return 'data:image/png;base64,'+b.toString('base64')
}
function compareHtml(){
 const n=randomBytes(16).toString('base64')
 return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${n}'; script-src 'nonce-${n}'">
<style nonce="${n}">
body{margin:0;padding:0;color:var(--vscode-foreground);background:var(--vscode-editor-background)}
header{position:sticky;top:0;padding:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--vscode-editorWidget-background);border-bottom:1px solid var(--vscode-panel-border)}
button{border:0;background:var(--vscode-button-background);color:var(--vscode-button-foreground);padding:6px 12px;cursor:pointer;border-radius:3px}
button:disabled{opacity:.55;cursor:auto}#view{display:flex;gap:10px;padding:8px}figure{margin:0;flex:1;min-width:0}figcaption{padding:8px 2px;overflow-wrap:anywhere}
canvas{display:block;width:100%;background:#fff}figure[hidden]{display:none}#status{color:var(--vscode-descriptionForeground)}
</style></head><body>
<header><button id="prev">上一页</button><span id="num"></span><button id="next">下一页</button>
<button id="mode">查看差异</button><button id="smaller">−</button><span id="zoom">100%</span><button id="larger">+</button>
<span id="status" role="status"></span></header>
<div id="view"><figure><figcaption></figcaption><canvas></canvas></figure><figure><figcaption></figcaption><canvas></canvas></figure>
<figure hidden><figcaption>蓝色为旧版，橙色为新版。版面位移也会着色。</figcaption><canvas></canvas></figure></div>
<script nonce="${n}">
const api=acquireVsCodeApi(),$=id=>document.getElementById(id),figs=[...document.querySelectorAll('figure')],canv=figs.map(f=>f.querySelector('canvas'))
let index=1,max=1,diff=false,scale=100,busy=false
function lock(b){
 busy=b
 $('prev').disabled=b||index<2;$('next').disabled=b||index>=max
 $('mode').disabled=b
 $('num').textContent=index+' / '+max
}
function go(i){
 if(busy||i<1||i>max)return
 lock(true);$('status').textContent='正在渲染第 '+i+' 页…';api.postMessage({page:i})
}
function zoom(z){
 scale=Math.max(60,Math.min(350,z))
 $('zoom').textContent=scale+'%';$('view').style.width='calc('+scale+'% - 16px)'
}
$('prev').onclick=()=>go(index-1);$('next').onclick=()=>go(index+1)
$('larger').onclick=()=>zoom(scale+25);$('smaller').onclick=()=>zoom(scale-25)
$('mode').onclick=()=>{
 diff=!diff;figs[0].hidden=figs[1].hidden=diff;figs[2].hidden=!diff
 $('mode').textContent=diff?'左右并排':'查看差异'
}
function image(url){
 if(!url)return null
 const im=new Image();im.src=url;return im.decode().then(()=>im)
}
window.addEventListener('message',async e=>{
 const d=e.data
 try{
  if(d.error)throw Error(d.error)
  const images=await Promise.all(d.urls.map(image)),width=Math.max(...images.map(im=>im?.width||0)),height=Math.max(...images.map(im=>im?.height||0))
  const ctx=canv.map(c=>{c.width=width;c.height=height;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,width,height);return x})
  for(let i=0;i<2;i++){
   figs[i].firstChild.textContent=(i===0?'旧版 · ':'新版 · ')+d.names[i]+' · '+d.pages[i]+' 页'+(images[i]?'':'（无此页）')
   if(images[i])ctx[i].drawImage(images[i],0,0)
  }
  const pixels=ctx[0].getImageData(0,0,width,height),a=pixels.data,b=ctx[1].getImageData(0,0,width,height).data
  let changed=0
  for(let i=0;i<a.length;i+=4){
   const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))
   if(delta>22){
    const old=a[i]+a[i+1]+a[i+2]<b[i]+b[i+1]+b[i+2]
    a[i]=old?0:218;a[i+1]=old?104:76;a[i+2]=old?205:0;changed++
   }else a[i]=a[i+1]=a[i+2]=150+(a[i]+a[i+1]+a[i+2])/7.29
  }
  ctx[2].putImageData(pixels,0,0)
  index=d.page;max=Math.max(...d.pages)
  $('status').textContent=changed?'本页检测到像素差异':'本页未检测到明显像素差异'
  window.scrollTo(0,0)
 }catch(err){$('status').textContent=err.message}finally{lock(false)}
})
go(1)
</script></body></html>`
}
async function compare(v){
 const files=[]
 for(const title of ['选择旧版 PDF','选择新版 PDF']){
  const [uri]=await v.window.showOpenDialog({title,filters:{PDF:['pdf']},canSelectMany:false,canSelectFolders:false})||[]
  if(!uri)return
  if(uri.scheme!=='file'||uri.authority||/^[\\/]{2}/.test(uri.fsPath)||!path.isAbsolute(uri.fsPath)||!/\.pdf$/i.test(uri.fsPath))throw Error('仅支持本地 PDF。')
  files.push(uri.fsPath)
 }
 const pages=(await Promise.all(files.map(pdfInfo))).map(i=>i.pages)
 const panel=v.window.createWebviewPanel('texWriter.compare','PDF 版本对比',v.ViewColumn.Active,{enableScripts:true,localResourceRoots:[]})
 let rendering=false,disposed=false
 const listener=panel.webview.onDidReceiveMessage(async msg=>{
  const index=msg?.page
  if(disposed||rendering||!Number.isInteger(index)||index<1||index>Math.max(...pages))return
  rendering=true
  try{
   const urls=[]
   for(const [i,file] of files.entries()){
    if(disposed)return
    urls.push(index<=pages[i]?await page(file,index):null)
   }
   if(!disposed)await panel.webview.postMessage({page:index,urls,pages,names:files.map(f=>path.basename(f))})
  }catch(e){if(!disposed)await panel.webview.postMessage({error:e.message})}
  finally{rendering=false}
 })
 panel.onDidDispose(()=>{disposed=true;listener.dispose()})
 panel.webview.html=compareHtml()
 return panel
}

function install({v,register,rootOf,config,countTasks}){
 const w=v.window,ws=v.workspace,panels=new Set()
 async function manuscript(){
  const doc=w.activeTextEditor?.document,root=rootOf(doc)
  if(!root||!ws.isTrusted)throw Error('请先在受信任的工作区打开 main.tex 或 chinese.tex。')
  const dir=path.dirname(doc.fileName),stem=path.parse(root).name
  const out=ws.getConfiguration('latex-workshop',doc.uri).get('latex.outDir','%DIR%')
   .replaceAll('%DIR%',()=>dir).replaceAll('%DOCFILE%',()=>stem)
   .replaceAll('%WORKSPACE_FOLDER%',()=>ws.getWorkspaceFolder(doc.uri)?.uri.fsPath||dir)
  const base=path.resolve(dir,out,stem)
  const bundle=await collect(dir,root,await small(base+'.fls',32*1024*1024))
  const dirty=()=>ws.textDocuments.some(d=>d.uri.scheme==='file'&&d.isDirty&&bundle.data.has(slash(path.relative(dir,d.fileName))))
  const tasks=Number(await countTasks?.(doc))||0
  return {dir,base,root,stem,bundle,dirty,tasks,limit:config(doc).get('pageLimit',0)}
 }
 register('preflight',async()=>{
  const {root,base,bundle,limit,tasks,dirty}=await manuscript()
  const log=[await small(base+'.log'),await small(base+'.blg')].filter(Boolean).join('\n')
  let info={}
  if(dirty())bundle.issues.push('检测到未保存的修改，本报告仅检查磁盘上的文件。')
  try{
   const stat=await fs.stat(base+'.pdf')
   if(stat.mtimeMs<bundle.mtime)bundle.issues.push('至少一项依赖比 PDF 新，请重新编译后再复查。')
   info=await pdfInfo(base+'.pdf')
  }catch(e){bundle.issues.push(e.code==='ENOENT'?'未找到预览 PDF，请先编译。':e.message)}
  const flags=report(bundle,log,info,limit,tasks)
  const lines=['投稿前检查    '+root,'','本地只读检查 · 上次编译产物与当前磁盘源码','文件    '+base+'.pdf',
   '页数    '+(info.pages||'未知')+'    '+(limit?'已设置上限 '+limit+' 页':'未设置页数上限'),
   '作者元数据    '+(info.author||'空或不可用'),'未完成批注    '+tasks,
   '',flags.length?'待核对    '+flags.length+' 项':'未发现常见问题',...flags.map(x=>'• '+x),
   '','源文件与本地依赖    '+bundle.data.size+' 个',...bundle.data.keys(),'',
   '检查范围包括常见引用、图表标签、待办标记、日志与作者元数据。宏生成的引用可能误报。请另行核对匿名、图中信息、版式及投稿要求。']
  const reportDoc=await ws.openTextDocument({content:lines.join('\n'),language:'plaintext'})
  await w.showTextDocument(reportDoc,{viewColumn:v.ViewColumn.Beside,preview:true,preserveFocus:true})
 })
 register('packagePaper',async()=>{
  const {dir,root,stem,base,bundle,limit,tasks,dirty}=await manuscript()
  if(dirty())throw Error('主稿或依赖尚未保存。请保存后再打包。')
  if(bundle.issues.length)throw Error(bundle.issues.slice(0,3).join(' '))
  const opt=await w.showQuickPick([{label:'只打包投稿源码',pdf:false},{label:'投稿源码和重新编译的 PDF',pdf:true}],
   {title:'本地投稿包 · 移除 TeX 注释，在新目录编译验证',placeHolder:'仅用于可信文稿。不会覆盖原文件，也不会上传。'})
  if(!opt)return
  const save=await w.showSaveDialog({title:'另存全新投稿包',filters:{ZIP:['zip']},defaultUri:v.Uri.file(path.join(dir,stem+'-submission.zip'))})
  if(!save)return
  if(save.scheme!=='file'||save.authority||/^[\\/]{2}/.test(save.fsPath)||!save.fsPath.toLowerCase().endsWith('.zip'))throw Error('请选择本地 .zip 文件。')
  const exists=await fs.lstat(save.fsPath).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(exists)throw Error('目标已存在。请使用新的文件名以保留旧稿。')
  const {files,info,flags}=await w.withProgress({location:v.ProgressLocation.Notification,title:'在新目录验证投稿副本 · '+root},
   ()=>verify(bundle,root,path.dirname(save.fsPath),opt.pdf,limit,tasks))
  const hasBib=[...files.keys()].some(n=>/\.bib$/i.test(n))
  const decision=hasBib?'保留整份 .bib 并保存 ZIP':'保存 ZIP'
  const details=['副本通过干净编译，共 '+info.pages+' 页。请核对匿名要求、素材内嵌信息和文件清单。',
   ...(hasBib?['投稿包保留整份 .bib，包括注释、附加字段和未引用条目。若需精简，请取消并先准备单独的投稿文献库。']:[]),...flags.slice(0,8),
   flags.length>8?'还有 '+(flags.length-8)+' 项，请查看投稿前检查。':'','',...files.keys()].join('\n')
  if(await w.showWarningMessage('确认保存 '+files.size+' 个文件的本地投稿包？',{modal:true,detail:details},decision)!==decision)return
  const latest=await collect(dir,root,await small(base+'.fls',32*1024*1024))
  if(dirty()||latest.issues.length||latest.data.size!==bundle.data.size||
     [...bundle.data].some(([name,bytes])=>!latest.data.get(name)?.equals(bytes)))
   throw Error('等待期间稿件已被修改，请保存后重新打包。')
  const archive=await zip(files)
  await fs.writeFile(save.fsPath,archive,{flag:'wx'})
  if(await w.showInformationMessage('投稿包已保存到 '+save.fsPath,'打开所在目录')==='打开所在目录')
   await v.commands.executeCommand('revealFileInOS',save)
 })
 register('pdfCompare',async()=>{
  const panel=await compare(v)
  if(panel){panels.add(panel);panel.onDidDispose(()=>panels.delete(panel))}
 })
 return {dispose(){for(const p of panels)p.dispose();panels.clear()}}
}
module.exports={install,recorded,matchesPattern,safeName,collect,pdfInfo,warnings,report,clean,sensitive,verify,zip,compareHtml,page}
