'use strict'
const fs=require('node:fs/promises'),path=require('node:path')
const {parse}=require('./core')
const uncomment=s=>s.replace(/(^|[^\\])(?:\\\\)*%.*/gm,'$1')
const clean=s=>uncomment(s).replace(/\\\(.+?\\\)|\\\[.+?\\\]|\$\$.*?\$\$|\$(?:\\.|[^$\\])*\$|\\(?:\w*cite\w*|\w*ref|label|url|includegraphics|input|begin|end|bibliography|bibitem|verb|texttt|href)\*?(?:\[[^\]\n]*\])*\{[^{}\n]*\}|\\[a-zA-Z]+/g,m=>' '.repeat(m.length))
const split=s=>s.split(/\r?\n/)
function grammar(text){
 const issues=[]
 let skip=false
 for(const [line,raw] of split(text).entries()){
  if(/^\s*\\begin\{(?:verbatim|lstlisting|align\*?|equation\*?|tabular\*?|thebibliography)\}/.test(raw))skip=true
  if(/^\s*\\end\{/.test(raw))skip=false
  if(skip||/^\s*(?:%|\\(?:def|usepackage|newcommand|documentclass|patchcmd|includegraphics)\b)/.test(raw))continue
  const s=clean(raw)
  for(const [re,msg] of [
   [/\b(the|and|for|a|an|in|to|of|is|are|with|we|on|our|from|that) +\1\b/gi,'检查重复用词'],
   [/\b(?:we|they|these results|the results|both methods) +(?:is|was|has|shows|achieves|improves|uses)\b/gi,'检查复数主语和动词是否一致'],
   [/\b(?:this|our|the) (?:method|model|approach|algorithm|result|experiment) (?:are|were|have|achieve|show|improve|use)\b/gi,'检查单数主语和动词是否一致'],
   [/\b(?:a (?:example|image|algorithm|error|input|output|ablation|experiment)|an (?:method|model|result|table|figure|user|university))\b/gi,'检查不定冠词 a / an'],
   [/\b(?:can|could|must|should|would|will) (?:achieves|improves|shows|uses|becomes|has|is)\b/gi,'情态动词后通常使用动词原形']
  ])for(const m of s.matchAll(re)){
   if(raw.slice(m.index,m.index+m[0].length)===m[0])issues.push({line,start:m.index,end:m.index+m[0].length,msg})
  }
  if(issues.length>=100)break
 }
 return issues
}
const numberNames='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ')
const ordinals='zeroth first second third fourth fifth sixth seventh eighth ninth tenth'.split(' ')
function numbers(s){
 return clean(s.replace(/(\d)\s*[%％]/g,'$1\\%').replace(/\[[a-zA-Z][\w.:, -]*\]/g,''))
  .replace(/\\%/g,'%').replace(/(?<=\d),(?=\d{3}(?:\D|$))/g,'').match(/\d+(?:\.\d+)?%?/g)||[]
}
function unmatched(digits,other){
 const words=other.toLowerCase().match(/[a-z]+/g)||[]
 return digits.filter(n=>{
  if(!/^(?:[0-9]|1[0-9]|20)$/.test(n))return true
  const i=words.findIndex(w=>w===numberNames[+n]||w===ordinals[+n])
  if(i<0)return true
  words.splice(i,1)
  return false
 }).sort()
}
function inspect(files,terms=[]){
 const issues=[],labels=new Map(),refs=new Set(),variants=new Map(),acronyms=new Map(),metrics=new Map()
 for(const file of files.filter(f=>f.name.endsWith('.tex')&&!/references(?:_zh)?\.tex$/i.test(f.name))){
  const {text}=file,add=(line,msg)=>issues.push({file,line,msg})
  for(const b of parse(text)){
   const en=numbers(b.en),zh=numbers(b.note)
   if(en.join()!==zh.join()&&(en.length||zh.length)&&/\p{Script=Han}/u.test(b.note)){
    for(let i=zh.length-1;i>=0;i--){
     const k=en.indexOf(zh[i])
     if(k>=0){zh.splice(i,1);en.splice(k,1)}
    }
    const left=unmatched(zh,b.en)
    if(left.length||en.length)add(b.line,'对照数字不同 · 仅注释 '+(left.join('、')||'无')+' / 仅正文 '+(en.join('、')||'无'))
   }
  }
  let section=''
  for(const [line,raw] of split(text).entries()){
   const s=uncomment(raw)
   if(!s.trim())continue
   if(/\\begin\{abstract\}/.test(s))section='abstract'
   if(/\\end\{abstract\}/.test(s))section=''
   if(/\\section\*?\{/.test(s))section='body'
   for(const m of s.matchAll(/\\label\{([^}]+)\}/g)){
    if(labels.has(m[1]))add(line,'重复标签 '+m[1])
    else labels.set(m[1],{file,line})
   }
   for(const m of s.matchAll(/\\(?:[a-zA-Z]*ref|cref|Cref)\*?\{([^}]+)\}/g))m[1].split(',').forEach(x=>refs.add(x.trim()))
   const prose=clean(s)
   for(const m of prose.matchAll(/\b[A-Za-z][A-Za-z0-9-]{2,}\b/g)){
    const name=m[0],key=name.replace(/-/g,'').toLowerCase()
    if(!variants.has(key))variants.set(key,new Map())
    if(!variants.get(key).has(name))variants.get(key).set(name,{file,line})
    if(/^[A-Z]{3,7}$/.test(name)&&!acronyms.has(name)&&!['IEEE','RGB','PDF','CPU','GPU','PNG','JPEG','URL','DNA','API','RAM','USB','DOI'].includes(name)){
     const prefix=prose.slice(0,m.index)
     acronyms.set(name,{file,line,defined:/\(\s*$/.test(prefix)||/^\s*\([a-zA-Z]+ [a-zA-Z]+/.test(prose.slice(m.index+name.length))})
    }
   }
   if(section)for(const m of prose.matchAll(/\b([A-Z]{2,6}|accuracy|recovery rate|error rate)\s*(?:of|is|was|=|reaches|reached|:)\s*(\d+(?:\.\d+)?)\s*(\\?%)?/g)){
    const name=m[1],val=m[2]+(m[3]?'%':'')
    if(section==='abstract')metrics.set(name,val)
    else if(metrics.has(name)&&metrics.get(name)!==val)add(line,'请核对 '+name+' 的实验条件 · 摘要 '+metrics.get(name)+' / 此处 '+val)
   }
  }
 }
 for(const [key,val] of labels)if(!refs.has(key)&&/^(fig|tab|eq)[-:]/i.test(key))issues.push({...val,msg:'未找到正文引用 '+key})
 for(const [k,vs] of variants)if(vs.size>1&&[...vs.keys()].some(t=>/[a-z][A-Z]|[A-Z]{2}[a-z]|[a-z]-[A-Z]/.test(t)||terms.includes(t))){
  issues.push({...[...vs.values()][1],msg:'核对术语拼写 '+[...vs.keys()].join(' / ')})
 }
 for(const [name,val] of acronyms)if(!val.defined&&!terms.includes(name))issues.push({...val,msg:'核对缩写首次出现时的定义 '+name})
 return issues
}
function bib(text){
 const results=[],re=/^[ \t]*@([a-zA-Z]+)\s*\{\s*([\w.:+/-]+)\s*,/gm
 let m
 while((m=re.exec(text))){
  let i=re.lastIndex,depth=1
  for(;i<text.length&&depth;i++){
   if(text[i]==='\\')i++
   else if(text[i]==='{')depth++
   else if(text[i]==='}')depth--
  }
  if(depth)break
  const raw=text.slice(m.index,i)
  const field=k=>raw.match(new RegExp('\\b'+k+'\\s*=\\s*(?:\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\d+))','i'))?.slice(1).find(x=>x)?.replace(/[{}]/g,'').replace(/\s+/g,' ')||''
  results.push({key:m[2],title:field('title'),author:field('author'),year:field('year'),doi:field('doi'),raw,index:m.index})
  re.lastIndex=i
 }
 return results
}
function references(files){
 const entries=[],cites=[],issues=[],byKey=new Map(),byDoi=new Map()
 for(const file of files){
  const {text}=file
  const rows=file.name.endsWith('.bib')?bib(text):Array.from(text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}([\s\S]*?)(?=\\bibitem|\\end\{thebibliography\}|$)/g),m=>({key:m[1],index:m.index,title:uncomment(m[2]).replace(/\s+/g,' ').trim()})).filter(r=>!text.slice(text.lastIndexOf('\n',r.index)+1,r.index).includes('%'))
  let at=0,line=0
  for(const row of rows){
   line+=text.slice(at,row.index).split('\n').length-1;at=row.index
   const entry={file,line,...row}
   if(byKey.has(row.key))issues.push({...entry,msg:'重复文献键 '+row.key})
   if(row.doi&&byDoi.has(row.doi.toLowerCase()))issues.push({...entry,msg:'DOI 与 '+byDoi.get(row.doi.toLowerCase())+' 重复'})
   if(row.doi)byDoi.set(row.doi.toLowerCase(),row.key)
   byKey.set(row.key,entry);entries.push(entry)
  }
  if(file.name.endsWith('.tex'))for(const [line,s] of split(text).entries())for(const m of uncomment(s).matchAll(/\\(?:[a-zA-Z]*cite[a-zA-Z]*)\*?(?:\[[^\]]*\])*\{([^{}]*)\}/g))for(const key of m[1].split(','))cites.push({key:key.trim(),file,line})
 }
 const used=new Set(cites.map(c=>c.key))
 for(const c of cites)if(c.key!=='*'&&!byKey.has(c.key))issues.push({...c,msg:'未找到文献 '+c.key})
 if(!used.has('*'))for(const row of entries)if(!used.has(row.key))issues.push({...row,msg:'未引用 '+row.key})
 return {entries,issues}
}
async function collect(v,d,root){
 const dir=path.dirname(d.fileName),base=await fs.realpath(dir),seen=new Set(),files=[],missing=[]
 async function read(name,from,line){
  const target=path.resolve(dir,name)
  if(seen.has(target))return
  seen.add(target)
  if(seen.size>120)throw Error('依赖文件过多，请缩小检查范围。')
  try{
   if(!/\.(tex|bib)$/.test(target)||!target.startsWith(dir+path.sep)||!(await fs.realpath(target)).startsWith(base+path.sep)||(await fs.stat(target)).size>8e6)throw Error()
  }catch{if(!from)throw Error('无法读取主稿 '+root);missing.push({file:from,line,msg:'未读取本地依赖 '+name});return}
  const uri=v.Uri.file(target),text=v.workspace.textDocuments.find(x=>!x.isClosed&&x.uri.fsPath===uri.fsPath)?.getText()??await fs.readFile(target,'utf8')
  const file={uri,name:path.relative(dir,target),text};files.push(file)
  if(target.endsWith('.bib'))return
  for(const [i,s] of split(text).entries())for(const m of uncomment(s).matchAll(/\\(input|include|bibliography|addbibresource)\s*\{([^{}]+)\}/g)){
   const ext=/bib/.test(m[1])?'.bib':'.tex'
   for(const raw of m[2].split(',')){
    let name=raw.trim()
    if(!name.endsWith(ext))name+=ext
    await read(path.relative(dir,path.resolve(dir,name)),file,i)
   }
  }
 }
 await read(root)
 return {files,missing}
}
function install({v,ctx,config,rootOf,register,prefix,output}){
 const w=v.window,ws=v.workspace,collection=v.languages.createDiagnosticCollection(prefix+'.language')
 const timers=new Map()
 function lint(d){
  clearTimeout(timers.get(d));timers.delete(d)
  if(!d||!d.fileName.endsWith('.tex')||d.uri.scheme!=='file')return
  if(!ws.isTrusted||!config(d).get('localGrammar',true)||d.getText().length>800000){collection.delete(d.uri);return}
  timers.set(d,setTimeout(()=>{
   timers.delete(d)
   if(d.isClosed)return
   collection.set(d.uri,grammar(d.getText()).map(x=>{
    const diag=new v.Diagnostic(new v.Range(x.line,x.start,x.line,x.end),x.msg,v.DiagnosticSeverity.Information)
    diag.source='TeX 英文检查';return diag
   }))
  },600))
 }
 const subs=[collection,ws.onDidChangeTextDocument(e=>lint(e.document)),ws.onDidOpenTextDocument(lint),
 ws.onDidCloseTextDocument(d=>{clearTimeout(timers.get(d));timers.delete(d);collection.delete(d.uri)}),
 ws.onDidChangeConfiguration(e=>{if(e.affectsConfiguration(prefix+'.localGrammar'))ws.textDocuments.forEach(lint)})]
 ws.textDocuments.forEach(lint)
 function source(){
  const ed=w.activeTextEditor,d=ed?.document,root=rootOf(d)
  if(!root)throw Error('请在主稿或对应的对照表中运行。')
  return {ed,d,root}
 }
 register('consistency',async()=>{
  const {d,root}=source(),{files,missing}=await collect(v,d,root)
  const issues=[...missing,...inspect(files,config(d).get('protectedTerms',[])),...references(files).issues]
  const picks=issues.map(({file,line,msg})=>({label:msg,description:file.name+' · '+(line+1),file,line}))
  if(!picks.length){void w.showInformationMessage('已检查 '+files.length+' 个文件，未发现可识别的差异。');return 0}
  const pick=await w.showQuickPick(picks,{title:'核对清单 · '+picks.length+' 条 · 仅提示，点击定位',matchOnDescription:true})
  if(pick)await w.showTextDocument(pick.file.uri,{selection:new v.Range(pick.line,0,pick.line,0),preview:false})
  return issues.length
 })
 register('connectBib',async()=>{
  source()
  const file=await w.showOpenDialog({title:'选择 Zotero 自动导出的本地 BibTeX 文件',filters:{BibTeX:['bib']},canSelectMany:false})
  if(!file?.length)return
  if(file[0].scheme!=='file'||file[0].authority||/^[\\/]{2}/.test(file[0].fsPath)||!/\.bib$/i.test(file[0].fsPath)||(await fs.stat(file[0].fsPath)).size>32e6)throw Error('请选择不超过 32 MB 的本地 .bib 文件。')
  await ctx.globalState.update('linkedBibFile',file[0].fsPath)
  void w.showInformationMessage('已连接本地文献库。每次检索时重新读取，按需导入单条文献。','取消连接').then(a=>{if(a)return ctx.globalState.update('linkedBibFile',undefined)})
 })
 register('unlinkBib',()=>ctx.globalState.update('linkedBibFile',undefined))
 register('citeLocal',async()=>{
  const {d,ed,root}=source(),selection=ed.selection,ver=d.version
  const {files,missing}=await collect(v,d,root),{entries}=references(files)
  const keys=new Set(entries.map(r=>r.key)),bibfile=files.find(f=>f.name.endsWith('.bib'))
  const lib=ctx.globalState.get('linkedBibFile')
  const choices=entries.map(r=>({...r,src:'本稿'}))
  if(lib&&bibfile)try{
   if((await fs.stat(lib)).size>32e6)throw Error()
   for(const row of bib(await fs.readFile(lib,'utf8')))if(!keys.has(row.key))choices.push({...row,external:true,src:'本地库'})
  }catch{output.appendLine('无法读取文献库，请重新连接本地 .bib。')}
  if(!choices.length)throw Error('未找到可引用文献。先在主稿声明文献库，或连接本地自动导出的 .bib。')
  const picked=await w.showQuickPick(choices.map(r=>({label:r.title||r.key,description:[r.src,r.key,r.year].join(' '),detail:[r.author,r.doi].filter(Boolean).join(' · '),r})),{title:'插入文献 · '+choices.length+' 项'+(missing.length?' · 部分依赖未能读取':'')+(lib&&!bibfile?' · 手写文献仅检索本稿':''),matchOnDetail:true,matchOnDescription:true})
  if(!picked)return
  const row=picked.r
  if(!/^[\w.:+/-]+$/.test(row.key))throw Error('文献键含特殊符号，请手动插入。')
  const edit=new v.WorkspaceEdit()
  if(row.external){
   if(/\\(?:input|include|open|write|read|directlua|catcode|csname|def|usepackage|immediate|special|begin|end)|\^\^/i.test(row.raw))throw Error('文献含非常规 TeX 命令，请手动审核。')
   if(!await w.showWarningMessage('导入 '+row.key+' 到 '+bibfile.name+' 并插入引用？',{modal:true,detail:row.raw},'导入并引用'))return
   const target=await ws.openTextDocument(bibfile.uri)
   if(target.getText()!==bibfile.text)throw Error('文献已改变，请重试。')
   edit.insert(target.uri,target.positionAt(target.getText().length),'\n'+row.raw+'\n')
  }
  if(d.version!==ver||d.isClosed)throw Error('正文已改变，请重新选择位置。')
  const s=d.lineAt(selection.end.line).text
  const inside=s.slice(0,selection.end.character).match(/\\\w*cite\w*\{([^}]*)$/)
  const right=s.slice(selection.end.character)
  if(inside&&inside[1].trim()&&!/[,\s]$/.test(inside[1])&&/^[\w.:-]/.test(right))throw Error('请把光标放在文献键之间或右花括号前。')
  const insert=inside?(inside[1].trim()&&!/,\s*$/.test(inside[1])?',':'')+row.key+(/^\s*[\w.:-]/.test(right)?',':''):'\\cite{'+row.key+'}'
  edit.insert(d.uri,selection.end,insert)
  if(!await ws.applyEdit(edit))throw Error('无法写入引用。')
  return true
 })
 return {dispose(){for(const t of timers.values())clearTimeout(t);subs.forEach(s=>s.dispose())}}
}
module.exports={install,grammar,inspect,references,collect,bib}
