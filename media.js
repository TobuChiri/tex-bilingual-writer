'use strict'
const fs=require('node:fs/promises'),path=require('node:path')
const {randomBytes}=require('node:crypto')
const types=/\.(png|jpe?g|pdf)$/i
const localFile=file=>typeof file==='string'&&path.isAbsolute(file)&&!/^[\\/]{2}|%(?:25)*(?:2f|5c)|[\x00-\x1f]/i.test(file)&&(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(file))
const localUri=u=>u?.scheme==='file'&&!u.authority&&!u.query&&!u.fragment&&localFile(u.fsPath)
function insertionLine(text,line){
 const lines=text.split(/\r?\n/),src=noNotes(text).split(/\r?\n/)
 if(!Number.isInteger(line)||line<0||line>=src.length)return -1
 const structural=/^\s*\\(?:begin|end|(?:sub)*section|chapter|paragraph|part|input|include|bibliography|maketitle|caption|item|newcommand|def)\b/
 let at=line
 if(lines[line].trim()){
  // A note may span several lines. Keep it with the entire paragraph below it.
  while(at<lines.length&&/^\s*%/.test(lines[at]))at++
  if(!src[at]?.trim()||structural.test(src[at]))return -1
  while(src[at+1]?.trim()&&!structural.test(src[at+1]))at++
 }
 const stack=[]
 let depth=0,math=false
 for(const row of src.slice(0,at+1)){
  if(/^\s*\\(?:newcommand|renewcommand|def)\b/.test(row))continue
  for(const m of row.matchAll(/\\(begin|end)\s*\{([^{}]+)\}|\\[()\\[\]]|\\.|\$\$?|\{|\}/g)){
   if(m[1]==='begin')stack.push(m[2])
   else if(m[1]==='end'){if(stack.pop()!==m[2])return -1}
   else if(m[0]==='{')depth++
   else if(m[0]==='}')depth--
   else if(['$','$$','\\(','\\)','\\[','\\]'].includes(m[0]))math=!math
  }
 }
 if(math||depth||stack.length>1||stack.length&&stack[0]!=='document')return -1
 if(!stack.length&&src.some(s=>/^\s*\\begin\{document\}/.test(s)))return -1
 return at
}
const blank=(d,pos)=>localUri(d.uri)&&pos&&!d.lineAt(pos.line).text.trim()&&insertionLine(d.getText(),pos.line)===pos.line
const safeName=/^[\p{L}\p{N}._/-]+$/u
const rel=(base,file)=>path.relative(base,file).split(path.sep).join('/')
const inside=(base,file)=>{const name=rel(base,file);return !!name&&!name.startsWith('../')&&name!=='..'&&!path.isAbsolute(name)}
const noNotes=text=>text.replace(/\\.|%[^\r\n]*/g,m=>m.startsWith('%')?' '.repeat(m.length):m)
const esc=s=>s.replace(/[\\&%$#_{}~^]/g,k=>({'\\':'\\textbackslash{}','~':'\\textasciitilde{}','^':'\\textasciicircum{}'}[k]||'\\'+k))
function parseData(text){
 if(typeof text!=='string'||text.length>200000)throw Error('请粘贴不超过 20 万字符的表格。')
 const sep=text.includes('\t')?'\t':','
 const lines=[[]]
 let value='',quoted=false
 const flush=()=>{lines.at(-1).push(esc(value.trim()));value=''}
 text=text.replace(/[\r\n]+$/,'').replace(/\r\n?/g,'\n')
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(c==='"'&&quoted&&text[i+1]==='"'){value+=c;i++}
  else if(c==='"'&&(quoted||!value))quoted=!quoted
  else if(!quoted&&c===sep)flush()
  else if(!quoted&&c==='\n'){flush();lines.push([])}
  else value+=c==='\n'?' ':c
 }
 if(quoted)throw Error('CSV 中存在未闭合的引号。')
 flush()
 validate(lines)
 return lines
}
function cell(s){
 if(typeof s!=='string'||s.length>4096||/[\r\n\0]/.test(s)||/\\(?:begin|end|multirow|multicolumn|tabularnewline|cr|omit|span|midrule|bottomrule|toprule|hline|input|include|write|openout|label|caption)\b/.test(s))throw Error('仅支持普通单行单元格，复杂命令请保留在源码中。')
 let depth=0
 for(let i=0;i<s.length;i++){
  if(s[i]==='\\'){
   if(!s[++i]||s[i]==='\\')throw Error('单元格含多余的换行命令或反斜杠。')
  }else if(s[i]==='&'||s[i]==='%')throw Error('单元格中的 & 和 % 需要写成 \\& 和 \\%。')
  else if(s[i]==='{')depth++
  else if(s[i]==='}'&&--depth<0)break
 }
 if(depth)throw Error('单元格中的花括号未配对。')
}
function validate(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>300||!rows[0]?.length||rows[0].length>32||
   rows.some(r=>!Array.isArray(r)||r.length!==rows[0].length))throw Error('请使用各行列数相同的表格，最多 300 行、32 列。')
 rows.forEach(r=>r.forEach(cell))
}
function currentTable(source,cursor){
 const text=noNotes(source)
 const stack=[]
 for(const m of text.matchAll(/\\(begin|end)\{(tabular\*?|tabularx|longtable|tblr|longtblr|tabu|table\*?)\}/g)){
  if(m.index>cursor)break
  if(m[1]==='begin')stack.push(m)
  else if(m.index+m[0].length<=cursor)stack.pop()
 }
 if(!stack.length)return
 const bad=()=>{throw Error('当前表格包含复杂格式、合并单元格或跨行内容。为保留结构，请在源码中编辑。')}
 const start=stack.at(-1).index,name=stack.at(-1)[2]
 if(!/^tabular\*?$/.test(name))throw Error('请将光标放入 tabular 或 tabular* 表格内部，或在表格外新建。')
 const head=text.slice(start).match(/^\\begin\{tabular(\*?)\}(?:\{[^{}\r\n]+\})?\{(?:@\{(?:\\extracolsep\{\\fill\})?\})?([lrc| ]+)(?:@\{\})?\}/)
 if(!head)bad()
 const cols=head[2].replace(/[ |]/g,'').length
 const stop='\\end{'+name+'}',end=text.indexOf(stop,start+head[0].length)
 if(end<0)bad()
 const old=source.slice(start,end+stop.length),spans=[],rows=[]
 // Preserve every byte outside cell contents, including translated comments and rules.
 const offset=start+head[0].length
 const body=text.slice(offset,end)
 let pos=offset
 for(const line of body.split('\n')){
  let s=line.trim()
  if(s){
   s=s.replace(/^(?:\\(?:toprule|midrule|bottomrule|hline)\s*)+/,'')
   if(s){
    const m=s.match(/^(.+?)\s*\\\\\s*(?:\\(?:midrule|bottomrule|hline)\s*)*$/)
    if(!m)bad()
    const row=[],base=pos+line.indexOf(s)-start
    let a=0
    for(let i=0;i<=m[1].length;i++){
     if(m[1][i]==='\\'){i++;continue}
     if(i===m[1].length||m[1][i]==='&'){
      const raw=m[1].slice(a,i),value=raw.trim(),left=base+a+raw.length-raw.trimStart().length
      if(old.slice(left,left+value.length)!==value)bad()
      spans.push([left,left+value.length]);row.push(value);a=i+1
     }
    }
    if(row.length!==cols)bad()
    rows.push(row)
   }
  }
  pos+=line.length+1
 }
 validate(rows)
 return {start,end:end+stop.length,rows,old,spans}
}
function updateTable(t,rows){
 validate(rows)
 if(rows.length!==t.rows.length||rows[0].length!==t.rows[0].length)throw Error('原表仅允许修改单元格。')
 const cells=rows.flat(),out=[]
 let last=0
 t.spans.forEach(([a,b],i)=>{out.push(t.old.slice(last,a),cells[i]);last=b})
 return out.join('')+t.old.slice(last)
}
function float(kind,body,o){
 const env=kind+(o.wide?'*':'')
 const lines=['\\begin{'+env+'}['+(o.pos==='b'?'!b':o.pos==='here'?'htbp':'!t')+']','\\centering']
 if(o.label&&!/^[A-Za-z0-9:_.-]+$/.test(o.label))throw Error('标签只支持英文、数字及 : _ . -')
 if(!o.title&&o.label)throw Error('引用标签需搭配题注。')
 if(o.title){
  const caption='\\caption{'+esc(o.title)+'}'+(o.label?'\\label{'+o.label+'}':'')
  if(/[\r\n]/.test(caption+(o.zh||'')))throw Error('标题请使用单行文本。')
  if(o.zh)lines.push('% 中文对照','% '+esc(o.zh))
  lines.push(caption)
 }else if(o.zh)throw Error('请先填写题注，再添加中文对照注释。')
 lines.splice(kind==='figure'?2:lines.length,0,body)
 return lines.concat('\\end{'+env+'}').join('\n')
}
function renderTable(rows,o){
 validate(rows)
 return float('table',['\\begin{tabular}{l'+'r'.repeat(rows[0].length-1)+'}','\\toprule',
  ...rows.map((r,i)=>r.join(' & ')+' \\\\'+(!i&&rows.length>1?'\\midrule':'')),'\\bottomrule','\\end{tabular}'].join('\n'),o)
}
function renderFigure(file,o){
 if(!types.test(file)||!safeName.test(file)||file.includes('..')||file.startsWith('/'))throw Error('图片文件名不适用于 LaTeX。')
 const width=Number(o.width)
 if(!(width>=0.05&&width<=1))throw Error('宽度系数范围是 0.05 至 1。')
 return float('figure','\\includegraphics[width='+width+'\\linewidth]{'+file+'}',o)
}
async function planImage(folder,file){
 if(!localFile(file)||!localFile(folder))throw Error('仅支持本机文件。')
 if(!types.test(file))throw Error('支持 PDF、PNG 和 JPEG。')
 const base=await fs.realpath(folder),src=await fs.realpath(file)
 if(!localFile(base)||!localFile(src))throw Error('仅支持本机文件。')
 if(!types.test(src))throw Error('不支持此图片格式。')
 const stat=await fs.stat(src)
 if(!stat.isFile()||stat.size>64*1024*1024)throw Error('只支持 64 MB 以内的本地图片。')
 const name=rel(base,src)
 if(inside(base,src)&&safeName.test(name)&&!name.includes('..'))return {file:name,src}
 await checkDirectory(base)
 const dest='figures/'+path.parse(src).name.replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,64)+'-'+randomBytes(5).toString('hex')+path.extname(src).toLowerCase()
 return {file:dest,src,copy:path.join(base,dest)}
}
async function checkDirectory(base){
 const dir=path.join(base,'figures')
 try{const s=await fs.lstat(dir);if(!s.isDirectory()||s.isSymbolicLink())throw Error('figures 必须为普通目录。')}
 catch(e){if(e.code!=='ENOENT')throw e}
}
async function collect(folder,initial,opened){
 const base=await fs.realpath(folder),used=[],found=new Set(),seen=new Set(),pending=[initial],refs=new Map()
 let partial=false
 const regular=async file=>inside(base,file)&&await fs.realpath(file).then(p=>inside(base,p),()=>false)
 while(pending.length&&seen.size<64){
  const file=pending.pop()
  if(seen.has(file)||!await regular(file))continue
  seen.add(file)
  if((await fs.stat(file)).size>2e6){partial=true;continue}
  const text=noNotes(opened(file)??await fs.readFile(file,'utf8'))
  for(const m of text.matchAll(/\\(?:input|include)\s*\{([^{}]+)\}/g)){
   if(/^[\p{L}\p{N} ./_-]+$/u.test(m[1]))pending.push(path.resolve(base,m[1]+(m[1].endsWith('.tex')?'':'.tex')))
  }
  for(const m of text.matchAll(/\\(?:ref|autoref|[cC]ref|pageref)\*?\{([^{}]+)\}/g)){
   for(const key of m[1].split(',')){
    const label=key.trim()
    if(!refs.has(label))refs.set(label,[])
    refs.get(label).push({file,offset:m.index})
   }
  }
  for(const m of text.matchAll(/\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g)){
   if(!/^[\p{L}\p{N} ./_-]+$/u.test(m[1])){partial=true;continue}
   let img=path.resolve(base,m[1])
   if(!inside(base,img))continue
   if(!path.extname(img))for(const ext of ['.pdf','.png','.jpg','.jpeg'])if(await regular(img+ext)){img+=ext;break}
   const start=text.lastIndexOf('\\begin{figure',m.index),end=text.indexOf('\\end{figure',m.index)
   const section=start>=0&&end>0&&text.lastIndexOf('\\end{figure',m.index)<start?text.slice(start,end):''
   const label=section.match(/\\label\{([^{}]+)\}/)?.[1]||''
   const title=section.match(/\\caption\{(.{1,240}?)\}(?:\\label|$|\r?\n)/)?.[1]||''
   const exists=await regular(img)&&types.test(img)
   if(exists)found.add(img)
   used.push({name:rel(base,img),img:exists?img:null,file,offset:m.index,label,title})
  }
 }
 const list=async dir=>{
  if(dir!==base&&(!await regular(dir)||!(await fs.lstat(dir)).isDirectory()))return
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
   const file=path.join(dir,e.name)
   if(e.isFile()&&types.test(e.name)&&!found.has(file)&&!(dir===base&&/^(main|chinese)\.pdf$/i.test(e.name)))used.push({name:rel(base,file),img:file})
  }
 }
 await list(base)
 for(const sub of ['figures','images','figs'])await list(path.join(base,sub))
 return {partial:partial||!!pending.length||used.length>250,items:used.slice(0,250).map(x=>({...x,refs:refs.get(x.label)||[]}))}
}

// This script runs in a local webview. All document data is assigned as text.
function panelScript(){
 const bridge=acquireVsCodeApi(),el=id=>document.getElementById(id)
 const send=(type,data={})=>bridge.postMessage({type,...data})
 const node=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n}
 const btn=(text,fn)=>{const b=node('button',text);b.onclick=fn;return b}
 function image(x){
  if(!x.preview)return node('span',x.missing?'未找到文件':/\.pdf$/i.test(x.name)?'PDF':'图片')
  const img=node('img');img.alt=x.name;img.src=x.preview
  const box=node('div')
  img.onload=()=>box.append(node('small',img.naturalWidth+' × '+img.naturalHeight+' px'))
  box.append(img);return box
 }
 let rows=[],locked=false,col=1,row=1
 function draw(){
  const grid=el('grid')
  grid.replaceChildren()
  row=Math.min(rows.length-1,Math.max(0,row));col=Math.min(rows[0].length-1,Math.max(0,col))
  const top=node('tr')
  top.append(node('th','#'))
  rows[0].forEach((_,i)=>top.append(node('th','列 '+(i+1))))
  grid.append(top)
  rows.forEach((line,j)=>{
   const tr=node('tr');tr.append(node('th',String(j+1)))
   line.forEach((value,i)=>{
    const td=node('td'),input=node('input')
    input.value=value;input.setAttribute('aria-label','第 '+(j+1)+' 行第 '+(i+1)+' 列')
    input.oninput=()=>rows[j][i]=input.value
    input.onfocus=()=>{col=i;row=j;status()}
    td.append(input);tr.append(td)
   })
   grid.append(tr)
  })
  status()
 }
 function status(){
  el('cursor').textContent='共 '+rows.length+' 行 × '+rows[0].length+' 列　当前第 '+(row+1)+' 行，第 '+(col+1)+' 列'
  el('msg').textContent=''
 }
 function swap(arr,i,d){if(arr[i+d]===undefined)return i;[arr[i],arr[i+d]]=[arr[i+d],arr[i]];return i+d}
 function shiftCol(d){rows.forEach(r=>swap(r,col,d));col+=d}
 function format(action){
  const nums=rows.slice(1).map(r=>{
   const raw=r[col].trim().replace(/^\\(?:textbf|underline)\{([^{}]+)\}$/,'$1')
   return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)?{raw,n:Number(raw)}:null
  })
  const sorted=[...new Set(nums.filter(Boolean).map(x=>x.n))].sort((a,b)=>action==='max'?b-a:a-b)
  if(!sorted.length){el('msg').textContent='本列没有可处理的纯数字。';return}
  nums.forEach((x,i)=>{
   if(!x)return
   if(action==='round')rows[i+1][col]=rows[i+1][col].replace(x.raw,x.n.toFixed(Math.min(12,Math.max(0,Number(el('digits').value)||0))))
   else rows[i+1][col]=x.n===sorted[0]?'\\textbf{'+x.raw+'}':x.n===sorted[1]?'\\underline{'+x.raw+'}':x.raw
  })
  draw()
 }
 function init(data){
  el('title').textContent=data.title
  el('hint').textContent=data.hint
  if(data.gallery){
   el('form').hidden=true
   data.gallery.forEach((x,index)=>{
    const card=node('article'),details=node('div')
    card.append(image(x),details)
    details.append(node('strong',x.name),node('p',x.title),node('small',x.label||''),node('p',x.status))
    if(x.source)details.append(btn('定位源码',()=>send('go',{index})))
    if(!x.missing)details.append(btn('查看原图',()=>send('open',{index})))
    if(x.refs)details.append(btn('查看引用 ('+x.refs+')',()=>send('refs',{index})))
    el('gallery').append(card)
   })
   if(!data.gallery.length)el('gallery').append(node('p','未找到本地 PDF、PNG 或 JPEG 图片。'))
   return
  }
  if(data.image){
   el('image').append(image(data.image),node('p',data.image.name));el('widthBox').hidden=false
   el('label').placeholder='fig:example'
  }else{
   rows=data.rows;locked=data.locked
   el('gridBox').hidden=false;el('layout').hidden=locked
   el('label').placeholder='tab:example'
   const actions={
    '下方加行':()=>{if(rows.length<300)rows.splice(++row,0,rows[0].map(()=>''))},
    '删行':()=>{if(rows.length>1)rows.splice(row,1)},
    '上移':()=>row=swap(rows,row,-1),'下移':()=>row=swap(rows,row,1),
    '右侧加列':()=>{if(rows[0].length<32){col++;rows.forEach(r=>r.splice(col,0,''))}},
    '删列':()=>{if(rows[0].length>1)rows.forEach(r=>r.splice(col,1))},
    '左移':()=>shiftCol(-1),'右移':()=>shiftCol(1)
   }
   if(!locked)for(const [key,fn] of Object.entries(actions))el('tools').append(btn(key,()=>{fn();draw()}))
   for(const [text,key] of [['越大越好','max'],['越小越好','min'],['设置小数位','round']])el('format').append(btn(text,()=>format(key)))
   el('import').onclick=()=>send('paste',{text:el('paste').value})
   draw()
  }
  el('apply').textContent=locked?'更新表格':'插入源码'
  el('apply').onclick=()=>{
   el('apply').disabled=true
   const options={}
   for(const k of ['width','titleText','zh','label','pos'])options[k]=el(k).value.trim()
   options.title=options.titleText;options.wide=el('wide').checked
   send('save',{rows,options})
  }
 }
 window.addEventListener('message',({data})=>{
  if(data.init)init(data.init)
  if(data.rows){
   if(locked&&(rows.length!==data.rows.length||rows[0].length!==data.rows[0].length))el('msg').textContent='请粘贴与原表行列数一致的内容。'
   else{rows=data.rows;draw()}
  }
  if(data.error){el('msg').textContent=data.error;el('apply').disabled=false}
 })
 send('ready')
}
function html(origin){
 const nonce=randomBytes(24).toString('hex')
 return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'; img-src '+origin+';"><style nonce="'+nonce+'">'+
 'body{max-width:1060px;padding:16px 24px;margin:auto;line-height:1.6}h2{font-size:1.45em}p,small{color:var(--vscode-descriptionForeground)}input,select,textarea,button{font:inherit;border:1px solid var(--vscode-input-border,transparent);padding:5px 9px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border-radius:4px;box-sizing:border-box}button{cursor:pointer;margin:3px 6px 3px 0;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}button:hover{background:var(--vscode-button-secondaryHoverBackground)}#apply{background:var(--vscode-button-background);color:var(--vscode-button-foreground);margin-top:18px}#msg{color:var(--vscode-errorForeground)}textarea,label>input[type=text]{width:100%}label{display:block;margin-top:10px}table{border-collapse:collapse;margin:12px 0}th,td{border:1px solid var(--vscode-panel-border);padding:3px}th{color:var(--vscode-descriptionForeground)}td input{min-width:128px;width:15ch}#scroll{overflow:auto;max-height:52vh}#digits,#width{width:76px}details{margin:12px 0}summary{cursor:pointer}article{display:grid;grid-template-columns:28% auto;gap:12px;padding:18px 0;border-bottom:1px solid var(--vscode-panel-border);overflow-wrap:anywhere}article p{margin:4px 0}img{display:block;max-height:200px;max-width:100%;background:white}'+
 '</style></head><body><h2 id="title"></h2><p id="hint"></p><div id="gallery"></div><div id="form"><div id="image"></div><div id="gridBox" hidden><div id="tools"></div><div id="scroll"><table id="grid"></table></div><small id="cursor"></small><div id="format">小数位 <input id="digits" type="number" min="0" max="12" value="2"> </div><small>按当前列处理，跳过首行。加粗最优值，次优值加下划线。仅处理普通小数和整数。</small><details><summary>从 Excel / CSV 粘贴并替换当前网格</summary><textarea id="paste" rows="4" placeholder="粘贴纯文本，按制表符或逗号分列。特殊字符会自动转义。"></textarea><button id="import">导入表格</button></details></div>'+
 '<div id="layout"><label>题注（纯文本）<input type="text" id="titleText"></label><label>中文对照注释（可选）<input type="text" id="zh"></label><label>引用标签（可选）<input type="text" id="label"></label><label>浮动位置　<select id="pos"><option value="t">页顶</option><option value="b">页底</option><option value="here">优先当前位置</option></select>　<input type="checkbox" id="wide"> 跨双栏</label><label id="widthBox" hidden>相对宽度　<input id="width" type="number" step="0.01" min="0.05" max="1" value="0.98"></label></div><button id="apply">写入</button></div><p role="alert" id="msg"></p><script nonce="'+nonce+'">('+panelScript.toString()+')()</script></body></html>'
}

function install({v,register,config,rootOf,prefix}){
 const w=v.window,ws=v.workspace,panels=new Set()
 function target(){
  const ed=w.activeTextEditor,d=ed?.document
  if(!d||!ws.isTrusted||!localUri(d.uri)||!d.fileName.toLowerCase().endsWith('.tex'))throw Error('请先打开受信任的本机 .tex 文件。')
  return {ed,d,folder:path.dirname(d.fileName),cursor:d.offsetAt(ed.selection.active),version:d.version}
 }
 function show(title,folder,init,handle){
  const panel=w.createWebviewPanel(prefix+'.media',title,v.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[v.Uri.file(folder)]})
  panels.add(panel);panel.onDidDispose(()=>panels.delete(panel))
  const view=panel.webview
  const preview=img=>img&&/\.(png|jpe?g)$/i.test(img)?view.asWebviewUri(v.Uri.file(img)).toString():null
  view.onDidReceiveMessage(async msg=>{
   try{
    if(msg.type==='ready')return await view.postMessage({init:{...init(preview),title}})
    if(msg.type==='paste')return await view.postMessage({rows:parseData(msg.text)})
    await handle(msg,panel)
   }catch(e){if(panels.has(panel))void view.postMessage({error:e.message})}
  })
  view.html=html(view.cspSource)
 }
 async function copy(plan,edit){
  if(plan.copy){
   const st=await fs.lstat(plan.src)
   if(!st.isFile()||st.size>64*1024*1024||await fs.realpath(plan.src)!==plan.src)throw Error('图片已变化，请重新选择。')
   const dest=path.dirname(plan.copy)
   try{if(await fs.realpath(dest)!==dest)throw Error('目标目录已变化，请重新选择。')}
   catch(e){if(e.code!=='ENOENT')throw e}
   edit.createFile(v.Uri.file(plan.copy),{overwrite:false,contents:await fs.readFile(plan.src)})
  }
 }
 async function edit(kind){
  const {ed,d,folder,cursor,version}=target()
  const t=kind==='table'?currentTable(d.getText(),cursor):undefined
  let plan,range
  if(t)range=new v.Range(d.positionAt(t.start),d.positionAt(t.end))
  else{
   const line=ed.selection.active.line,at=insertionLine(d.getText(),line)
   if(at<0)throw Error('当前位置可能处于复杂环境，请将光标移到正文段落之间的空白行。')
   const pos=d.lineAt(at).range.end
   range=new v.Range(pos,pos)
   if(d.lineAt(line).text.trim()&&!(await w.showInformationMessage('为保留完整段落和对照注释，将在第 '+(at+1)+' 行段落末尾之后插入。',{modal:true},'段后插入')))return
  }
  if(kind==='figure'){
   const chosen=await w.showOpenDialog({defaultUri:v.Uri.file(folder),canSelectMany:false,filters:{'本地图片':['png','jpg','jpeg','pdf']}})
   if(!chosen?.length)return
   if(!localUri(chosen[0]))throw Error('仅支持本机图片。')
   plan=await planImage(folder,chosen[0].fsPath)
  }
  const title=plan?'插入图片':t?'编辑表格':'新建三线表'
  const hint=plan?(plan.copy?'将复制到 figures 文件夹，保留原文件。':'将引用本地文件。')+'需加载 graphicx 宏包。':
   t?'仅更新表格内的单元格。中英文对照注释、列格式和排版规则保持原样，请另行核对中文注释。':'请在导言区加载 booktabs 宏包。直接编辑时使用 LaTeX 语法。'
  let busy=false
  show(title,plan?path.dirname(plan.src):folder,preview=>({hint,locked:!!t,rows:t?.rows||[['Method','Metric'],['',''],['','']],
    image:plan?{preview:preview(plan.src),name:plan.file}:null}),async(msg,panel)=>{
   if(msg.type!=='save'||busy)return
   busy=true
   try{
    const o=msg.options
    if(!t&&o.label&&noNotes(d.getText()).includes('\\label{'+o.label+'}'))throw Error('当前文件中已有这个标签，请更换。')
    const text=t?updateTable(t,msg.rows):plan?renderFigure(plan.file,o):renderTable(msg.rows,o)
    const change=new v.WorkspaceEdit()
    if(plan)await copy(plan,change)
    if(!panels.has(panel)||d.isClosed||d.version!==version||!ws.isTrusted)throw Error('原稿已变化，请关闭面板后重新打开，避免覆盖其他编辑。')
    const replacement=t?text:'\n'+text+'\n'
    change.replace(d.uri,range,replacement)
    if(!await ws.applyEdit(change))throw Error('写入失败，请检查文件状态及目录权限。')
    panel.dispose()
    await w.showTextDocument(d,{viewColumn:ed.viewColumn,preview:false})
   }finally{busy=false}
  })
 }
 async function gallery(){
  const {d,folder}=target(),file=path.join(folder,rootOf(d)||path.basename(d.fileName))
  const result=await collect(folder,file,f=>ws.textDocuments.find(x=>!x.isClosed&&path.relative(x.fileName,f)==='')?.getText())
  const hint='从 '+path.basename(file)+' 及其直接或间接输入文件查找图像。未匹配列表仅扫描本目录及 figures、figs、images 的第一层。动态宏和特殊路径可能无法识别，请勿据此删除图片。'+(result.partial?'本次为部分结果。':'')
  show('论文图片',folder,preview=>({hint,gallery:result.items.map(x=>({
   name:x.name,preview:preview(x.img),title:x.title||'',label:x.label||'',missing:!x.img,source:!!x.file,refs:x.refs.length,
   status:x.file?path.basename(x.file)+(x.label?' · 检测到 '+x.refs.length+' 处引用':' · 无可识别标签'):'当前稿未检测到直接使用'
  }))}),async({type,index})=>{
   const x=result.items[index]
   if(!x)return
   if(type==='open'&&x.img)return v.commands.executeCommand('vscode.open',v.Uri.file(x.img))
   let dest=x
   if(type==='refs')dest=await w.showQuickPick(x.refs.map((r,i)=>({...r,label:(i+1)+' · '+path.basename(r.file),description:x.label})),{placeHolder:'跳转到引用'})
   if(!dest?.file)return
   const doc=await ws.openTextDocument(v.Uri.file(dest.file)),pos=doc.positionAt(dest.offset)
   await w.showTextDocument(doc,{selection:new v.Range(pos,pos),preview:false})
  })
 }
 register('table',()=>edit('table'))
 register('figure',()=>edit('figure'))
 register('figures',gallery)
 const drop= v.languages.registerDocumentDropEditProvider({scheme:'file',pattern:'**/*.tex'},{
  async provideDocumentDropEdits(d,pos,transfer,token){
   if(!ws.isTrusted||!config(d).get('imageDrop',true)||!blank(d,pos))return
   const list=await transfer.get('text/uri-list')?.asString()
   const entries=list?.split(/\r?\n/).filter(x=>x&&!x.startsWith('#'))
   if(entries?.length!==1||!/^file:\/{3}[^\\/]/i.test(entries[0])||/\\|%(?:25)*(?:2f|5c)/i.test(entries[0]))return
   const uri=v.Uri.parse(entries[0])
   if(!localUri(uri)||!types.test(uri.fsPath)||token.isCancellationRequested)return
   const plan=await planImage(path.dirname(d.fileName),uri.fsPath)
   const result=new v.DocumentDropEdit('\n'+renderFigure(plan.file,{width:.98})+'\n')
   result.title='插入 LaTeX 图片'+(plan.copy?'并复制到 figures':'')
   if(plan.copy){
    result.additionalEdit=new v.WorkspaceEdit()
    await copy(plan,result.additionalEdit)
   }
   if(!token.isCancellationRequested)return result
  }
 },{dropMimeTypes:['text/uri-list']})
 const kind=v.DocumentDropOrPasteEditKind.Empty.append('tex','figure')
 const paste=v.languages.registerDocumentPasteEditProvider({scheme:'file',pattern:'**/*.tex'},{
  async provideDocumentPasteEdits(d,ranges,transfer,context,token){
   if(!ws.isTrusted||!config(d).get('imageDrop',true)||ranges.length!==1||!ranges[0].isEmpty||!blank(d,ranges[0].start))return
   if(transfer.get('text/plain')&&context.triggerKind===v.DocumentPasteTriggerKind.Automatic)return
   const mime=transfer.get('image/png')?'image/png':'image/jpeg'
   const file=transfer.get(mime)?.asFile()
   if(!file||token.isCancellationRequested)return
   const folder=await fs.realpath(path.dirname(d.fileName))
   if(!localFile(folder))return
   await checkDirectory(folder)
   const bytes=await file.data()
   if(bytes.length>64*1024*1024||token.isCancellationRequested)return
   const header=Buffer.from(bytes.subarray(0,8)).toString('hex')
   if(!(mime==='image/png'?header==='89504e470d0a1a0a':header.startsWith('ffd8ff')))return
   const name='figures/clipboard-'+randomBytes(6).toString('hex')+(mime==='image/png'?'.png':'.jpg')
   const result=new v.DocumentPasteEdit('\n'+renderFigure(name,{width:.98})+'\n','粘贴图片为 LaTeX 插图',kind)
   result.additionalEdit=new v.WorkspaceEdit()
   result.additionalEdit.createFile(v.Uri.file(path.join(folder,name)),{overwrite:false,contents:bytes})
   return [result]
  }
 },{providedPasteEditKinds:[kind],pasteMimeTypes:['image/png','image/jpeg']})
 return {dispose(){drop.dispose();paste.dispose();for(const p of panels)p.dispose()}}
}
module.exports={install,html,parseData,currentTable,updateTable,renderFigure,renderTable,planImage,collect,localUri,insertionLine}
