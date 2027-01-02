'use strict'
const v=require('vscode'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const science=require('./science.cjs')
const {parse,peerName,pair,validate,formatted,noteLines,useAbstract,facts,location,editDetails}=require('./core')
const {locate,translate}=require('./codex')
const w=v.window,ws=v.workspace,cmd=v.commands
const sendingPaused=()=>{try{return require('./studio/privacy.cjs').paused()}catch{return true}}
const config=d=>ws.getConfiguration('texBilingual',d.uri)
const eligible=d=>d && ws.isTrusted && d.uri.scheme==='file' && /\.tex$/i.test(d.fileName) && !/(?:^|[.\/\\])(?:chinese|comparison_zh)\.tex$/i.test(d.fileName)
const roots=new Map([['main.tex','main.tex'],['chinese.tex','chinese.tex'],['comparison.tex','main.tex'],['comparison_zh.tex','chinese.tex']])
const rootOf=d=>d?.uri.scheme==='file'&&ws.isTrusted&&(roots.get(path.basename(d.fileName))||(/\.tex$/i.test(d.fileName)&&path.basename(d.fileName)))
const peer=d=>v.Uri.file(path.join(path.dirname(d.fileName),peerName(d.fileName)))
const matches=(bs,line)=>bs.filter(b=>b.start<=line&&b.line>=line)
const api=require('./api')
const words=require('./wordcount')
const lists=require('./lists')
const eolOf=d=>d.eol===v.EndOfLine.CRLF?'\r\n':'\n'
const {plan}=require('./sentences')
const {literal,operation}=require('./delta')
const {reference,archive,modes,storage}=require('./context')
const {integration,describe,issues,diskReview}=require('./integration')
const contextMode=d=>config(d).get('contextMode','full')
async function manuscriptFiles(d,guards,watch){
 const file=path.basename(d.fileName),files={[file]:d.getText()}
 async function include(name){
  if(name===file)return
  const uri=v.Uri.joinPath(d.uri,'..',name)
  const open=ws.textDocuments.find(x=>!x.isClosed&&x.uri.fsPath===uri.fsPath)
  if(open){files[name]=open.getText();guards.push(watch(open))}
  else{
   const stat=await ws.fs.stat(uri)
   if(stat.type!==v.FileType.File)throw Error('上下文仅支持普通文件 '+name)
   files[name]=Buffer.from(await ws.fs.readFile(uri)).toString('utf8')
  }
 }
 try{
  if(file==='comparison.tex')await include('main.tex')
  if(file!=='comparison.tex'&&words.needsComparison(files[file]))await include('comparison.tex')
 }catch(e){throw Error('无法读取当前论文的英文上下文，请检查当前稿件及引用的 comparison.tex，或选择快速模式。'+e.message)}
 return files
}
const {tracker,project}=require('./chinese')
const manifest=require('./package.json').contributes.configuration.properties
// Machine-scoped settings must never be supplied by a manuscript workspace.
function options(){
 const c=ws.getConfiguration('texBilingual')
 const result={}
 for(const [name,def] of Object.entries(manifest)){
  if(def.scope!=='machine')continue
  const k=name.slice('texBilingual.'.length)
  result[k]=c.inspect(k)?.globalValue??def.default
 }
 return result
}
const label=o=>o.provider==='codex'?'Codex · '+(o.codexModel||'CLI')+' · '+o.codexEffort:
 (o.model==='custom'?o.customModel:o.model)+' · '+o.reasoningEffort
async function choose(field){
 const def=manifest['texBilingual.'+field]
 return w.showQuickPick(def.enum,{title:def.markdownDescription.split('。')[0],placeHolder:'当前 · '+options()[field]})
}
async function setModel(){
 const c=ws.getConfiguration('texBilingual')
 const model=await choose('model')
 if(!model)return
 let custom
 if(model==='custom'){
  custom=(await w.showInputBox({title:'API 模型 ID',value:options().customModel}))?.trim()
  if(!custom)return
 }
 const effort=await choose('reasoningEffort')
 if(!effort)return
 if(custom)await c.update('customModel',custom,v.ConfigurationTarget.Global)
 await c.update('model',model,v.ConfigurationTarget.Global)
 await c.update('reasoningEffort',effort,v.ConfigurationTarget.Global)
 w.setStatusBarMessage('API · '+(custom||model)+' · '+effort,5000)
}
async function setKey(ctx){
 const base=api.endpoint(options().apiBaseUrl),key=api.secretId(base)
 const choice=await w.showQuickPick(['保存新密钥并启用','清除已保存的密钥'],{title:'仅用于 '+base})
 if(!choice)return
 if(choice.startsWith('清除')){
  await ctx.secrets.delete(key)
  return w.showInformationMessage('已清除独立密钥。使用订阅请将 keySource 设为 dsh。')
 }
 const value=(await w.showInputBox({title:'API 密钥 · '+base,password:true,ignoreFocusOut:true}))?.trim()
 if(!value)return
 if(!/^[!-~]+$/.test(value))throw Error('密钥中含有无效字符。')
 await ctx.secrets.store(key,value)
 await ws.getConfiguration('texBilingual').update('keySource','secret',v.ConfigurationTarget.Global)
 w.setStatusBarMessage('已在 VS Code 安全存储中保存并启用独立密钥。',5000)
}
function bundled(){
 const ext=v.extensions.getExtension('openai.chatgpt')
 return ext && process.platform==='win32'?path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe'):undefined
}
async function activate(ctx){
 const add=(...ds)=>ctx.subscriptions.push(...ds)
 const files=new Map(),snapshots=new Map(),delays=new Map(),history=new Map()
 const output=w.createOutputChannel('TeX 中英写作助手')
 add(output)
 const journal=tracker(ctx.globalState),privateStore=await storage(ctx,message=>void w.showWarningMessage('TeX · '+message)),ledger=archive(privateStore)
 const factsFor=(d,b)=>b.en&&b.nextEn&&!b.confirmPair?science.notes({beforeNote:b.previous,note:b.note,beforeEn:b.en,en:b.nextEn,mode:config(d).get('scienceHints','gentle')}):[]
 const validation=d=>config(d).get('validationMode','review')==='strict'?'strict':'review'
 const context=d=>({sourceName:path.basename(d.fileName),zhName:peerName(d.fileName),validationMode:validation(d)})
 function details(title,lines,doc){
  output.clear()
  output.appendLine(title+' · '+new Date().toLocaleTimeString())
  if(doc?.uri?.scheme==='file')output.appendLine(doc.fileName)
  for(const message of lines)output.appendLine(message)
 }
 function notify(title,lines,doc){
  details(title,lines,doc)
  const short=lines[0].length>155?lines[0].slice(0,155)+'…':lines[0]
  void w.showWarningMessage('TeX · '+title+' · '+short,'查看详情','校验设置').then(action=>{
   if(action==='查看详情')output.show(true)
   if(action==='校验设置')void cmd.executeCommand('workbench.action.openSettings','texBilingual.validationMode')
  })
 }
 const both=d=>!!peerName(d.fileName)&&config(d).get('syncChinese',false)
 const lens=new v.EventEmitter()
 const reasons=new WeakMap()
 let pending,job,saveJob,writing=false
 const linkedWrites=new Set()
 const status=(title,tooltip,command,priority)=>{
  const item=w.createStatusBarItem(command,v.StatusBarAlignment.Left,priority)
  Object.assign(item,{name:'TeX · '+(title.replace(/^\$\(.*?\) /,'')||'保存时翻译'),text:title,tooltip,command});add(item);return item
 }
 const yes=status('$(check) 写入双语','只应用预览中列出的更改','texBilingual.accept',400)
 const pickRows=status('$(checklist) 逐段审阅','选择保留哪些段落，手动修改或重译英文建议','texBilingual.reviewItems',401)
 const desk=status('$(library) 写作工具','历史、待办、图表、文献与投稿检查','texBilingual.workbench',398)
 const no=status('$(close) 放弃','保留原文和手动编辑的中文注释','texBilingual.discard',399)
 const mode=status('','仅主动保存时翻译，自动保存不触发。可用 Ctrl+Alt+Y 手动触发。','texBilingual.toggle',393)
 const build=status('$(tools) 编译','','texBilingual.build',397)
 const pdf=status('$(open-preview) 预览 PDF','','texBilingual.pdf',396)
 const sync=status('$(sparkle) 同步','按中文注释同步当前段落或选区，先预览差异','texBilingual.preview',395)
 const chineseButton=status('$(files) 更新中文稿','汇总当前论文中文注释的改动，预览后只写入中文稿，不调用模型','texBilingual.chinese',394.5)
 const settings=status('$(gear) 设置','打开 TeX 中英写作助手设置，点顶部「打开来源与 API 配置」填写密钥或切换模型','texBilingual.settings',394)
 function update(){
  const d=w.activeTextEditor?.document
  const root=rootOf(d)
  if(root){
   if(config(d).get('showWorkbench',true))desk.show()
   else desk.hide()
   build.tooltip='用 LaTeX Workshop 保存并编译 '+root+'，详见右键菜单中的编译日志'
   pdf.tooltip='在侧边预览 '+root.replace('.tex','.pdf')+'，首次使用请先编译'
   build.show();pdf.show();settings.show();if(roots.has(path.basename(d.fileName)))chineseButton.show();else chineseButton.hide()
  }else{build.hide();pdf.hide();settings.hide();chineseButton.hide();desk.hide()}
  if(eligible(d)){
   sync.text=both(d)?'$(sparkle) 同步双语':'$(sparkle) 同步英文'
   sync.tooltip='当前上下文 · '+modes[contextMode(d)]+'。底部设置中搜索 Context Mode 可切换。'
   sync.show()
  }
  else sync.hide()
  if(eligible(d)&&ws.getWorkspaceFolder(d.uri)){
   mode.text=config(d).get('autoSuggest')?'$(sync) 保存时翻译':'$(pencil) 仅按钮同步'
   mode.tooltip=label(options())+' · 点击切换保存时翻译，自动保存不触发。Ctrl+Alt+Y 手动同步。'
   mode.show()
  }else mode.hide()
  lens.fire()
 }
 const remember=d=>{if(eligible(d))snapshots.set(d.uri.toString(),parse(d.getText()))}
 function clearDelay(key){const t=delays.get(key);if(t)clearTimeout(t.timer);delays.delete(key)}
 function reset(){
  pending=undefined;files.clear();yes.hide();no.hide();pickRows.hide()
  void cmd.executeCommand('setContext','texBilingual.pending',false)
 }
 function reviewTabs(id){
  return w.tabGroups.all.flatMap(g=>g.tabs).filter(t=>t.input?.modified?.scheme==='tex-bilingual'&&t.input.modified.authority===id)
 }
 async function closeReview(){
  if(!pending)return
  const tabs=reviewTabs(pending.id)
  reset()
  if(tabs.length)await w.tabGroups.close(tabs,true)
 }
 function watch(doc){
  const text=doc.getText()
  return ()=>{
   if(doc.isClosed)return path.basename(doc.fileName)+' 已关闭'
   const now=doc.getText()
   if(now===text)return ''
   const old=text.split(/\r?\n/),current=now.split(/\r?\n/)
   const index=old.findIndex((line,i)=>current[i]!==line)
   return path.basename(doc.fileName)+' 第 '+(index<0?old.length+1:index+1)+' 行起有新编辑'
  }
 }
 function active(){
  if(job||pending||writing)throw Error('请先处理当前建议。')
 }
 async function showReview(groups,guards,summary,origin,batch=false,warning='',total=''){
  const changed=()=>guards.map(fn=>fn()).find(Boolean)
  const invalid=changed()
  if(invalid)throw Error(invalid+'，已放弃旧建议。请在目标段落重新同步。')
  const changes=groups.flatMap(g=>g.items.map(b=>({g,b})))
  const editsEn=changes.some(({b})=>b.en!==b.nextEn||b.selectionEdit)
  const editsZh=changes.some(({b})=>b.zh!==b.nextZh)
  const skipped=Array.isArray(warning)?warning:warning?[warning]:[]
  const conflicts=changes.flatMap(({b})=>issues(b))
  const flags=[...new Set([...conflicts,...changes.flatMap(({b})=>b.warnings||[])])]
  const all=[...skipped,...flags]
  const decisionOnly=changes.some(({b})=>b.confirmPair)
  if(!editsEn&&!editsZh&&!decisionOnly){
   if(all.length){notify('没有可写入的修改',all,origin);return false}
   w.setStatusBarMessage(batch?'$(check) 当前论文没有待更新的中文段落':'$(check) 没有需要写入的改动',6000)
   return false
  }
  const scope=editsEn?(editsZh?'双语':'英文'):editsZh?'中文稿':'配对记录'
  const id=randomUUID()
  const before=v.Uri.parse('tex-bilingual://'+id+'/原文.tex')
  const after=v.Uri.parse('tex-bilingual://'+id+'/建议.tex')
  const preamble=[...(total?['% '+total]:[]),...skipped.map(t=>'% 注意　'+t)]
  const wordRows=[]
  function render(next){
   const sections=changes.map(({g,b})=>b.blockEdit?
    [b.blockEdit.title,...(b.warnings||[]).map(t=>'% '+t),next?b.blockEdit.next:b.blockEdit.old].join('\n'):[
   ...[...new Set(b.warnings||[])].map(t=>'% 核对　'+t),
   ...factsFor(g.d,b).map(s=>'% '+s),
   ...describe(b),...noteLines(b),
   ...(b.en!==b.nextEn||b.confirmPair?['% '+path.basename(g.d.fileName)+' · '+(b.line+1),...(b.paragraphWords?['% 本段词数 · '+words.paragraphText(b.paragraphWords)]:[]),next?b.nextEn:b.en]:[]),
   ...(b.zh!==b.nextZh?['% '+path.basename(g.zh.fileName)+' · '+(b.zhLine+1),next?b.nextZh:b.zh]:[])
   ].join('\n'))
   if(next){
    // Record the actual line of each group, including the totals and
    // warnings that precede it. Both diff sides use the same layout.
    let line=preamble.reduce((n,s)=>n+s.split('\n').length+1,0)
    sections.forEach((s,i)=>{
     wordRows.push({line,words:changes[i].b.paragraphWords})
     line+=s.split('\n').length+1
    })
   }
   return [...preamble,...sections].join('\n\n')
  }
  files.set(before.toString(),render(false));files.set(after.toString(),render(true))
  pending={id,groups,changed,origin,batch,scope,total,wordRows,warning}
  if(skipped.length)notify('已保留可用建议',all,origin)
  else if(flags.length)details('待核对，确认前不会写入',flags,origin)
  else details('本次预览没有校验提示',[],origin)
  try{
   await cmd.executeCommand('vscode.diff',before,after,scope+'审阅 · '+path.basename(path.dirname(origin.fileName))+' · '+summary,{preview:false})
   if(pending?.id===id){
    await cmd.executeCommand('setContext','texBilingual.pending',true)
    yes.text=conflicts.length?'$(warning) 先处理分歧':(all.length?'$(warning) 核对并写入':'$(check) 写入')+scope
    yes.show();no.show()
    if(changes.length>1||changes.some(({b})=>!b.blockEdit&&b.en!==b.nextEn))pickRows.show()
   }
   return true
  }catch(e){reset();throw e}
 }
 function baseline(d,b,index,blocks){
  return joining.reference(d,b,index,blocks).ref.note
 }
 function checkNote(b){
  const digits=s=>facts(s).join('、')||'无'
   if(!b.note.trim())throw Error(location(b,'en')+' · 中文注释为空，请在标记下添加 % 和中文内容。')
   if(b.validationMode==='strict'&&!b.rewriteAbstract&&b.previous&&digits(b.previous)!==digits(b.note))throw Error(location(b,'en')+' · 严格模式拦截了注释中的数字变化。'+digits(b.previous)+' → '+digits(b.note)+'。若为主动修改，请将校验方式改为「预览确认」。')
 }
 function localAnswer(d,b,terms){
  if(b.confirmPair)return {nextEn:b.en,warnings:['按你的决定保留英文。确认后仅更新本段的双语基准。']}
  if(b.merge)return
  const last=ledger.lookup(d,b.index,b.en)?.undo
  const undo=last&&b.note===last.before&&b.previous===last.after&&b.en===last.en
  const en=undo?last.original:config(d).get('preferLocalEdits',true)&&literal(b)
  if(en)return validate({...b,englishOnly:true},{en,zh:''},terms)
 }
 const requestItem=b=>({...b,englishOnly:true,zh:b.previous||b.note,previous:b.previous!==b.note?b.previous:undefined})
 async function generate(d,row,signal){
  await studio.ready(d)
  const b={...joining.inspect(d,row,row.index,parse(d.getText())),...context(d)},terms=config(d).get('protectedTerms',[])
  if(b.merge?.pending.length)throw Error('本段有双语分歧，未发送请求。请用「双语合并」选择保留或修改的内容。')
  checkNote(b)
  if(lists.detect(b))throw Error('检测到多条编号注释，请点「拆为编号列表」预览分项。')
  let result=localAnswer(d,b,terms)
  if(!result){
   const opts=options(),ask=[requestItem(b)]
   await require('./ranges').prepare(ask)
   const termsHere=await studio.terms(d,b.note+'\n'+b.en)
   if(termsHere.length)opts.reference={glossary:termsHere}
   if(opts.provider==='codex')result=(await translate(ask,terms,bundled(),signal,opts))[0]
   else{
    const task=plan(ask,true)
    for(const unit of task.units)if(!unit.merge)unit.operation=operation(unit)
    result=(await api.translate(task,terms,opts,ctx.secrets,signal))[0]
   }
  }
  if(result.blocked)throw Error(result.blocked)
  const answer={...b,nextEn:result.nextEn,warnings:[...(result.warnings||[])]}
  answer.warnings.push(...factsFor(d,answer))
  const blocked=issues(answer)
  if(blocked.length)throw Error(blocked.join(' ')+' 请用整段预览核对。')
  if(b.merge)answer.warnings.unshift('双语合并 · 保留 '+b.merge.locked.length+' 处英文独立修改。')
  if(!signal.aborted&&b.en!==answer.nextEn&&config(d).get('showWordCount',true)){
   try{
    const parts=await manuscriptFiles(d,[],watch)
    if(!signal.aborted)answer.paragraphWords=(await words.compare(parts,path.basename(d.fileName),[answer],signal)).paragraphs[0]
   }catch{if(!signal.aborted)answer.warnings.push('本段词数暂不可用。')}
  }
  return answer
 }
 async function preview(d,selected,forceCodex=false,forceAbstract=false,fromSave=false,rewrite=false){
  if(!eligible(d))throw Error('请打开本地英文 TeX 文件。')
  await studio.ready(d)
  if(!selected.length)throw Error(path.basename(d.fileName)+' 第 '+((w.activeTextEditor?.selection.active.line??0)+1)+' 行附近没有完整的对照组。请检查 % 中文对照 标记、续行的 % 和紧接其后的英文正文，组内不要留空行。')
  if(selected.length>8)throw Error('本次选中 '+selected.length+' 组，单次可同步 8 组。请拆分选区，批量更新中文稿可直接点「更新中文稿」。')
  active()
  inline.stop(d)
  const key=d.uri.toString()
  const source=d.getText(),blocks=parse(source),dual=both(d)
  const meta=context(d),skipped=[],mode=contextMode(d)
  const guards=[watch(d),()=>contextMode(d)!==mode||both(d)!==dual||validation(d)!==meta.validationMode?'同步模式或校验设置已改变':''],terms=config(d).get('protectedTerms',[])
  clearDelay(key)
  selected=selected.map(b=>{
   const index=blocks.findIndex(row=>row.line===b.line)
   return {...joining.inspect(d,b,index,blocks,rewrite||forceAbstract),...meta,rewriteParagraph:rewrite,rewriteAbstract:forceAbstract&&useAbstract(b,terms,true)}
  })
  selected.forEach(checkNote)
  const multi=selected.filter(b=>lists.detect(b))
  if(multi.length){
   if(selected.length===1&&!fromSave)return splitList(d,multi[0])
   for(const b of multi)skipped.push(location(b,'en')+' · 请点「拆为编号列表」分项预览，避免将多条贡献合并成一段。')
   selected=selected.filter(b=>!multi.includes(b))
   if(!selected.length){notify('检测到编号列表',skipped,d);return false}
  }
  const controller=new AbortController()
  job=controller
  if(fromSave)saveJob={doc:d,controller}
  try{
   const held=selected.filter(b=>b.merge?.pending.length).map(b=>b.index)
   selected=await joining.prepare(d,selected,blocks,fromSave,skipped)
   if(!selected.length){if(skipped.length)details('待处理的双语分歧',skipped,d);return false}
   let zh
   if(dual){
    try{
     zh=await ws.openTextDocument(peer(d))
     if(zh.isDirty)throw Error('中文稿有未保存的修改，请先保存后再更新。')
     selected=pair(source,zh.getText(),d.fileName,selected)
     guards.push(watch(zh))
    }catch(e){
     if(meta.validationMode==='strict')throw e
     skipped.push('已跳过 '+meta.zhName+'。'+e.message+' 仅预览英文。')
     zh=undefined
    }
    if(zh)for(const b of selected){
     b.rewriteChinese=useAbstract({...b,en:b.zh},terms)
     try{b.nextZh=project(b,terms)}
     catch(e){
      if(meta.validationMode==='strict')throw e
      b.skipChinese=true
      b.nextZh=b.zh
      skipped.push('中文稿未同步 · '+(e.sourceLine!==undefined?'':location(b,'zh')+' · ')+e.message)
     }
    }
   }
   const invalid=guards.map(fn=>fn()).find(Boolean)
   if(invalid)throw Error(invalid+'，请重试。')
   const opts=options()
   if(forceCodex)opts.provider='codex'
   const useCodex=opts.provider==='codex',ask=[],answers=new Map()
   // An exact reversal of the last accepted note restores the original sentence verbatim.
   for(const b of selected){
    const result=(b.confirmPair||!rewrite&&!forceCodex&&!forceAbstract)&&localAnswer(d,b,terms)
    if(result)answers.set(b.index,result)
    else ask.push(requestItem(b))
   }
   let summary=selected.every(b=>ledger.lookup(d,b.index,b.en)?.undo?.before===b.note)?'恢复上次修改 · 本地':'精确替换 · 本地'
   if(ask.length){
    if(!rewrite&&!forceCodex&&config(d).get('sentenceFirst',true))await require('./ranges').prepare(ask)
    const task=plan(ask,!rewrite&&!useCodex&&config(d).get('sentenceFirst',true))
    if(mode!=='quick'){
     opts.reference=reference(mode,await manuscriptFiles(d,guards,watch),ask)
     const omit=held.filter(n=>!ask.some(b=>b.index===n)).map(n=>meta.sourceName+'#'+n)
     opts.reference.rows=opts.reference.rows.filter(r=>!omit.includes(r[0]))
    }
    const termsHere=await studio.terms(d,ask.map(b=>b.note+'\n'+b.en).join('\n'))
    if(termsHere.length)opts.reference={...opts.reference,glossary:termsHere}
    if(!rewrite&&!forceCodex&&config(d).get('sentenceFirst',true))for(const unit of task.units)if(!unit.merge)unit.operation=operation(unit)
    if(controller.signal.aborted)return false
    const stale=guards.map(f=>f()).find(Boolean)
    if(stale)throw Error(stale+'，请重新同步。')
    summary=(ask.some(b=>b.merge)?'双语合并 · ':rewrite?'重译本段 · ':'')+modes[mode]+' · '+[task.sentences&&task.sentences+' 句',task.paragraphs&&task.paragraphs+' 整段'].filter(Boolean).join(' + ')+' · '+label(opts)
    const results=await w.withProgress({location:fromSave?v.ProgressLocation.Window:v.ProgressLocation.Notification,cancellable:!fromSave,
     title:'TeX · '+summary+'，确认前不会写入'},async(_,token)=>{
      const sub=token.onCancellationRequested(()=>controller.abort())
      try{return useCodex?await translate(ask,terms,bundled(),controller.signal,opts):
       await api.translate(task,terms,opts,ctx.secrets,controller.signal)}
      finally{sub.dispose()}
     })
    results.forEach((r,i)=>answers.set(ask[i].index,r))
   }
   if(controller.signal.aborted)throw Error('已取消同步。')
   const items=[]
   for(const b of selected){
    const answer=answers.get(b.index)
    if(answer.blocked){skipped.push('跳过本段 · '+answer.blocked);continue}
    b.nextEn=answer.nextEn
    b.warnings=answer.warnings||[]
    const hint=ask.find(item=>item.index===b.index)?.scopeHint
    if(hint)b.warnings.push(location(b,'en')+' · '+hint)
    if(b.zh!==b.nextZh)b.warnings.push(...editDetails(b,'zh',b.nextZh,terms))
    if(!b.confirmPair&&b.previous&&b.note!==b.previous&&b.en.trim()===b.nextEn.trim()){
     skipped.push(location(b,'en')+(b.merge?' · 已保留英文。若只简写中文，可点「确认当前配对」保存新基准。':' · 英文原样返回。请核对注释后重试或用 Codex 润色。'))
     skipped.push(...editDetails(b,'en',b.nextEn,terms))
    }
    if(b.confirmPair||b.en!==b.nextEn||b.zh!==b.nextZh)items.push(b)
   }
   let total=''
   if(config(d).get('showWordCount',true)&&items.some(b=>b.en!==b.nextEn)){
    try{
     const parts=await manuscriptFiles(d,[],watch)
     const result=await words.compare(parts,path.basename(d.fileName),items,controller.signal)
     total=words.render(result)
     for(const [i,b] of items.entries()){
      if(b.en!==b.nextEn)b.paragraphWords=result.paragraphs[i]
     }
    }catch(e){
     total='英文总词数暂不可用 · '+(e.code==='ENOENT'?'未找到 TeXcount':e.killed?'统计超时':'请检查 TeXcount 和英文源文件')
    }
   }
   if(controller.signal.aborted)return false
   if(fromSave&&(w.activeTextEditor?.document!==d||d.isDirty||!config(d).get('autoSuggest')))return false
   const shown=await showReview([{d,zh,terms,items}],guards,summary,d,false,skipped,total)
   if(shown)for(const item of items)history.get(key)?.delete(item.index)
   return shown
  }catch(e){
   if(fromSave&&controller.signal.aborted)return false
   throw e
  }finally{if(fromSave)saveJob=undefined;job=undefined}
 }
 async function splitList(d,b){
  active()
  if(!eligible(d)||!b)throw Error('请将光标放在含编号的中文对照组内。')
  const layout=lists.detect(b)
  if(!layout)throw Error('请将条目写成多行 % 1. …、% 2. …，编号从 1 连续到末项，支持 2 至 8 条。')
  inline.stop(d)
  clearDelay(d.uri.toString())
  const guards=[watch(d)],english=lists.separate(b,layout),terms=config(d).get('protectedTerms',[])
  const old=d.getText(new v.Range(d.lineAt(b.start).range.start,d.lineAt(b.line).range.end))
  const controller=job=new AbortController()
  const warnings=[]
  try{
   if(!english.items){
    const ask=lists.tasks(layout,b),opts=options()
    const responses=await w.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:'TeX · 逐条翻译 '+ask.length+' 项贡献'},async(_,token)=>{
     const sub=token.onCancellationRequested(()=>controller.abort())
     try{return opts.provider==='codex'?await translate(ask,terms,bundled(),controller.signal,opts):
      await api.translate(plan(ask,false),terms,opts,ctx.secrets,controller.signal)}
     finally{sub.dispose()}
    })
    if(controller.signal.aborted)return false
    english.items=lists.bodies(ask,responses)
    warnings.push(...responses.flatMap(r=>r.warnings||[]))
   }
   const next=lists.assemble(layout,english,eolOf(d))
   const item={...b,index:parse(d.getText()).findIndex(r=>r.line===b.line),warnings,nextEn:next,blockEdit:{title:'% 编号列表 · '+layout.items.length+' 项 · 仅英文稿',start:b.start,end:b.line,old,next}}
   return await showReview([{d,terms,items:[item]}],guards,'拆为编号列表',d)
  }finally{job=undefined}
 }
 async function batchChinese(full=false){
  active()
  const origin=w.activeTextEditor?.document
  inline.stop(origin)
  if(!rootOf(origin)||!roots.has(path.basename(origin.fileName)))throw Error('独立中文稿同步需要已配置的文件对。其他文稿请使用写作室中的中文稿导出。')
  const dir=path.dirname(origin.fileName),groups=[],guards=[],issues=[]
  const controller=new AbortController()
  job=controller
  try{
   for(const file of ['main.tex','comparison.tex']){
    const uri=v.Uri.file(path.join(dir,file))
    if(file==='comparison.tex'){
     try{await ws.fs.stat(uri)}catch(e){if(e.code==='FileNotFound')continue;throw e}
    }
    const d=await ws.openTextDocument(uri)
    clearDelay(d.uri.toString())
    const source=d.getText(),blocks=parse(source),terms=config(d).get('protectedTerms',[])
    const meta=context(d)
    guards.push(watch(d),()=>validation(d)!==meta.validationMode?'校验设置已改变':'')
    const {selected,stale}=journal.select(d,blocks,snapshots.get(d.uri.toString()))
    if(stale&&!full)issues.push(file+' 有 '+stale+' 组位置或内容变化，请用整篇检查')
    const candidates=full?blocks.map((b,index)=>({...b,index})):selected.slice()
    // An externally saved abstract may predate this workspace's change journal.
    if(!full&&file==='main.tex'){
     const index=blocks.findIndex(b=>b.abstract)
     if(index>=0&&!candidates.some(b=>b.index===index)&&!useAbstract(blocks[index],terms))
      candidates.push({...blocks[index],index,checkAbstract:true})
    }
    if(!candidates.length&&!blocks.some(b=>/^\\item\s/.test(b.en.trimStart())))continue
    const zh=await ws.openTextDocument(peer(d))
    if(zh.isDirty)throw Error(path.basename(zh.fileName)+' 仍有未保存修改，批量更新可能覆盖编辑。请先保存中文稿再试。')
    guards.push(watch(zh))
    const items=[],same=[]
    // Old independent drafts can contain one paragraph instead of the list.
    // Stage that change only on an explicit Chinese update and only once.
    const aligned=pair(source,zh.getText(),file,blocks.filter(b=>b.note&&/^\\item\s/.test(b.en.trimStart())))
    for(const row of aligned){
     if(!row.legacyList||row.line!==row.legacyList[1].line)continue
     try{
      const next=lists.chinese(row.legacyList,eolOf(zh))
      items.push({...row,nextEn:row.en,nextZh:next,warnings:[],blockEdit:{title:'% 中文稿 · 单段改为编号列表',start:row.zhLine,end:row.zhLine,old:row.zh,next,zh:true}})
     }catch(e){issues.push('跳过中文列表 · '+e.message)}
    }
    for(const b of pair(source,zh.getText(),file,candidates)){
     if(b.legacyList)continue
     try{
      Object.assign(b,meta)
      b.chineseBatch=true
      b.rewriteAbstract=b.abstract&&useAbstract({...b,en:b.zh},terms)
      if(b.checkAbstract&&!b.rewriteAbstract)continue
      const nextZh=project(b,terms)
      if(nextZh!==b.zh)items.push({...b,nextZh,nextEn:b.en,warnings:editDetails(b,'zh',nextZh,terms)})
      else same.push(b)
     }catch(e){issues.push('跳过中文稿 · '+(e.sourceLine!==undefined?'':location(b,'zh')+' · ')+e.message)}
    }
    if(!d.isDirty)await journal.mark(d,same,true)
    if(items.length)groups.push({d,zh,terms,items})
   }
   if(controller.signal.aborted)throw Error('已取消同步。')
   const count=groups.reduce((n,g)=>n+g.items.length,0)
   return await showReview(groups,guards,(full?'含历史差异 · ':'')+count+' 段 · 本地',origin,true,issues)
  }finally{job=undefined}
 }
 async function apply(){
  if(job)throw Error('请等待当前操作完成。')
  if(!pending||writing)throw Error('当前没有可写入的建议。')
  const {id,groups,changed,origin,batch,scope,total}=pending
  if(!reviewTabs(id).some(t=>t.isActive&&t.group.isActive))throw Error('请先切回审阅页。')
  const invalid=changed()
  if(invalid){await closeReview();throw Error(invalid+'，已取消写入以保留当前内容。请重新生成建议。')}
  for(const {d,zh} of groups){await disk.check(d);await disk.check(zh)}
  if(pending?.id!==id||changed()||writing)throw Error('审阅期间文稿已有变化，请重新同步。')
  const conflicts=groups.flatMap(g=>g.items.flatMap(issues))
  if(conflicts.length)throw Error(conflicts.join(' ')+' 请点「逐段审阅」修改候选，或放弃预览后点「双语合并」处理。')
  const edit=new v.WorkspaceEdit(),save=new Set()
  let count=0
  for(const {d,zh,terms,items} of groups){
   for(const item of items){
    if(item.blockEdit){
     // Exact block built by lists.js. The model never supplies the TeX wrapper.
     const x=item.blockEdit,doc=x.zh?zh:d
     const range=new v.Range(doc.lineAt(x.start).range.start,doc.lineAt(x.end).range.end)
     if(doc.getText(range)!==x.old)throw Error('预览后列表内容有变化，请重试。')
     edit.replace(doc.uri,range,x.next)
     save.add(doc)
     count++
     continue
    }
    validate({...item,englishOnly:!zh},{en:item.nextEn,zh:item.nextZh??''},terms)
    for(const [doc,line,old,updated] of [[d,item.line,item.en,item.nextEn],[zh,item.zhLine,item.zh,item.nextZh]]){
     if(!doc||old===updated)continue
     if(doc.lineAt(line).text!==old)throw Error(path.basename(doc.fileName)+' 第 '+(line+1)+' 行与预览时不同，已取消写入，请重新同步。')
     edit.replace(doc.uri,doc.lineAt(line).range,updated)
     save.add(doc)
    }
    count++
   }
   if(!batch&&d.isDirty)save.add(d)
  }
  writing=true
  try{
   if(edit.size&&!await ws.applyEdit(edit))throw Error('未能应用编辑，请检查文件是否只读。')
   for(const {d,items} of groups)if(!batch){
    const previous=snapshots.get(d.uri.toString())
    remember(d)
    if(items.some(b=>b.blockEdit)){
     if(items.some(b=>!b.selectionEdit))history.delete(d.uri.toString())
     if(previous)await ledger.saved(d,previous,snapshots.get(d.uri.toString()))
    }else liveBar.accepted(d,items)
   }
   const ok=await Promise.all([...save].filter(doc=>doc.isDirty).map(doc=>doc.save()))
   if(ok.includes(false))throw Error('编辑已应用，但保存失败，请检查源文件。')
   for(const {d,zh,items} of groups){
    const key=d.uri.toString()
    if(!batch){
     await ledger.accepted(d,items.filter(b=>!b.blockEdit)).catch(()=>notify('英文已写入，但未能保存本地历史',['请检查 VS Code 扩展存储空间，下次同步可能无法识别原注释。'],d))
     if(!d.isDirty)await studio.saved(d).catch(e=>output.appendLine('跨端历史 · '+e.message))
     joining.forget(d);lens.fire()
     for(const b of items){
      if(b.confirmPair||b.en!==b.nextEn){
       history.get(key)?.delete(b.index)
      }
     }
    }
    const acknowledged=items.filter(b=>!b.skipChinese).flatMap(b=>{
     if(b.selectionEdit){
      const row=snapshots.get(key)?.[b.index]
      return b.updatedNote&&row?[{...row,index:b.index}]:[]
     }
     if(!b.blockEdit||b.blockEdit.zh)return b.legacyList||[b]
     const all=snapshots.get(key)||[]
     return all.slice(b.index,b.index+parse(b.blockEdit.next).length).map((row,i)=>({...row,index:b.index+i}))
    })
    await journal.mark(d,acknowledged,!!zh)
    await journal.mark(d,items.filter(b=>b.skipChinese))
   }
   await closeReview()
   await w.showTextDocument(origin,{preview:false,preserveFocus:false})
   const single=count===1&&groups.flatMap(g=>g.items)[0]?.paragraphWords
   w.setStatusBarMessage('$(check) 已写入'+scope+' · '+count+' 段'+(total?' · '+total:'')+
    (single?' · 本段 '+words.paragraphText(single):''),6000)
   return true
  }finally{writing=false}
 }
 const report=e=>{
  if(e.message!=='已取消同步。')notify('未完成操作',[e.message||'未知错误，请重新同步。'],w.activeTextEditor?.document)
  return false
 }
 function register(name,fn){add(cmd.registerCommand('texBilingual.'+name,async(...args)=>{try{return await fn(...args)}catch(e){return report(e)}}))}
 async function workshop(action){
  const editor=w.activeTextEditor,d=editor?.document,root=rootOf(d)
  if(!root)throw Error('请先打开本地 TeX 文稿。')
  const ext=v.extensions.getExtension('James-Yu.latex-workshop')
  if(!ext)throw Error('请先安装并启用 LaTeX Workshop。')
  if(!ext.isActive)await ext.activate()
  if(action==='log')return cmd.executeCommand('latex-workshop.compilerlog')
  if(w.activeTextEditor?.document!==d)throw Error('已切换文件，请在目标稿件上重新点击。')
  // The workshop commands use the active editor. Both comparison files are fragments.
  let target=d
  if(root!==path.basename(d.fileName)){
   const uri=v.Uri.file(path.join(path.dirname(d.fileName),root))
   target=await ws.openTextDocument(uri)
   if(w.activeTextEditor?.document!==d)return false
   await w.showTextDocument(target,{preview:false,viewColumn:editor.viewColumn})
  }
  if(w.activeTextEditor?.document!==target)return false
  if(action==='build')await cmd.executeCommand('latex-workshop.build')
  else await cmd.executeCommand('latex-workshop.view','tab')
  return true
 }
 for(const action of ['build','pdf','log'])register(action,()=>workshop(action))
 register('details',()=>output.show(true))
 register('configure',require('./setup').controller(v,ctx,options,()=>locate(bundled())))
 register('settings',()=>cmd.executeCommand('workbench.action.openSettings','@ext:'+ctx.extension.id))
 register('chinese',()=>batchChinese())
 register('chineseAll',()=>batchChinese(true))
 register('toggleChinese',async()=>{
  const d=w.activeTextEditor?.document
  if(!rootOf(d)||!roots.has(path.basename(d.fileName)))throw Error('独立中文稿同步需要已配置的文件对。')
  const on=!both(d)
  await config(d).update('syncChinese',on,ws.getWorkspaceFolder(d.uri)?v.ConfigurationTarget.WorkspaceFolder:v.ConfigurationTarget.Global)
  update()
  w.setStatusBarMessage(on?'已开启同步修改中文稿':'已切换为只同步英文',5000)
  return on
 })
 register('key',()=>setKey(ctx))
 register('model',setModel)
 function manual(line,force=false){
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d))throw Error('请打开带中文注释的英文主稿。')
  const bs=parse(d.getText()),s=ed.selection
  return preview(d,Number.isInteger(line)?matches(bs,line):bs.filter(b=>b.start<=s.end.line-(s.end.character===0&&!s.isEmpty?1:0)&&b.line>=s.start.line),force)
 }
 register('splitList',line=>{
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d))throw Error('请打开英文稿。')
  return splitList(d,matches(parse(d.getText()),Number.isInteger(line)?line:ed.selection.active.line)[0])
 })
 register('formatNotes',async()=>{
  active()
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d))throw Error('请先打开英文稿。')
  const old=d.getText(),next=formatted(old)
  if(next===old){w.setStatusBarMessage('中文对照已采用独立标记行',3500);return true}
  const rows=old.split(/\r?\n/),eol=d.eol===v.EndOfLine.CRLF?'\r\n':'\n'
  const ok=await ed.edit(edit=>{
   for(const b of parse(old)){
    const lines=noteLines(b).join(eol)
    if(b.note&&lines!==rows.slice(b.start,b.line).join(eol))
     edit.replace(new v.Range(d.lineAt(b.start).range.start,d.lineAt(b.line-1).range.end),lines)
   }
  })
  if(!ok)throw Error('注释排版失败。')
  w.setStatusBarMessage('中文对照已按独立标记行排版，可撤销',4500)
  return true
 })
 register('rewriteParagraph',line=>{
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d))throw Error('请打开带中文对照的英文稿。')
  const selected=matches(parse(d.getText()),Number.isInteger(line)?line:ed.selection.active.line)
  if(selected.some(b=>lists.detect(b)))throw Error('请先拆为编号列表，再逐项重译。')
  return preview(d,selected,false,false,false,true)
 })
 register('rewriteAbstract',()=>{
  const d=w.activeTextEditor?.document
  if(!eligible(d))throw Error('请先打开英文主稿。')
  const blocks=parse(d.getText()).filter(b=>b.abstract)
  if(blocks.length!==1)throw Error('需要且只能有一组摘要中文对照。')
  return preview(d,blocks,false,true)
 })
 register('preview',line=>manual(line))
 register('codex',()=>manual(undefined,true))
 register('undoMerge',async line=>{
  active()
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d)||d.isDirty)throw Error('请先打开并保存本段。')
  const rows=parse(d.getText()),b=matches(rows,Number.isInteger(line)?line:ed.selection.active.line)[0]
  if(!b)throw Error('请选择要撤销合并的双语段落。')
  const index=rows.indexOf(b),rollback=ledger.lookup(d,index,b.en)?.rollback
  if(!rollback||b.note!==rollback.note)throw Error('本段没有可撤销的合并，或原文已有后续修改。')
  const terms=config(d).get('protectedTerms',[])
  const item={...b,...context(d),index,rollback,nextEn:rollback.en,confirmPair:true,warnings:['撤销最近一次合并，恢复之前的英文和双语基准，当前中文注释不变。']}
  return showReview([{d,items:[item],terms}],[watch(d)],'撤销合并 · 本地',d)
 })
 register('accept',apply)
 register('discard',async()=>{job?.abort();await closeReview();return true})
 register('check',async()=>{
  const d=w.activeTextEditor?.document
  if(!eligible(d)||!peerName(d.fileName))throw Error('当前文件没有配置独立的中文稿，请在写作室中导出中文稿。')
  const zh=await ws.openTextDocument(peer(d))
  const bs=pair(d.getText(),zh.getText(),d.fileName,parse(d.getText()))
  const opts=options()
  if(opts.provider==='codex')locate(bundled())
  else{
   await api.credentials(opts,ctx.secrets)
   if(opts.model==='custom'&&!opts.customModel.trim())throw Error('请填写自定义模型 ID。')
  }
  void w.showInformationMessage('TeX · 已配对 '+bs.length+' 段，'+label(opts)+'。本次只检查本地配置，未发送正文。')
  return bs.length
 })
 register('toggle',async()=>{
  const d=w.activeTextEditor?.document
  if(!eligible(d)||!ws.getWorkspaceFolder(d.uri))throw Error('请先在项目工作区打开英文稿。')
  const c=config(d),on=!c.get('autoSuggest')
  await c.update('autoSuggest',on,v.ConfigurationTarget.WorkspaceFolder)
  if(!on)clearDelay(d.uri.toString())
  update();return on
 })
 const disk=diskReview({v,ctx,register,eligible,rootOf,active})
 const joining=integration({v,ledger,snapshots,lens,eligible,watch,active,preview,register,details})
 const inline=require('./inline').inline(v,{eligible,config,lens,register,baseline,generate,output:details,
  busy:()=>!!(job||pending||writing)})
 add(inline)
 add(ws.registerTextDocumentContentProvider('tex-bilingual',{provideTextDocumentContent:u=>files.get(u.toString())||''}),
  v.languages.registerCodeLensProvider({scheme:'file',pattern:'**/*.tex'},{
   onDidChangeCodeLenses:lens.event,
   provideCodeLenses(d){
    const ed=w.activeTextEditor
    if(!eligible(d)||ed?.document!==d)return []
    const suggestions=inline.lenses(d)
    if(!config(d).get('showLens'))return suggestions
    const all=parse(d.getText())
    return suggestions.concat(matches(all,ed.selection.active.line).flatMap(b=>{
      const where=new v.Range(b.start,0,b.start,0)
      const lenses=[new v.CodeLens(where,{title:'$(sparkle) 同步本段 · 预览差异',command:'texBilingual.preview',arguments:[b.start]})]
      lenses.push(new v.CodeLens(where,{title:'$(beaker) 事实联动',command:'texBilingual.science',arguments:[b.start]}))
      const layout=lists.detect(b)
      const analysis=joining.inspect(d,b,all.indexOf(b),all).merge
      if(ledger.lookup(d,all.indexOf(b),b.en)?.rollback?.note===b.note)lenses.push(new v.CodeLens(where,{title:'$(discard) 撤销上次合并',command:'texBilingual.undoMerge',arguments:[b.start]}))
      if(analysis&&!layout){
       lenses.unshift(new v.CodeLens(where,{title:'$(git-merge) 双语合并 · '+(analysis.pending.length?analysis.pending.length+' 项待决定':'保护 '+analysis.locked.length+' 处'),command:'texBilingual.resolveMerge',arguments:[b.start]}))
       lenses.push(new v.CodeLens(where,{title:'查看依据',command:'texBilingual.mergeEvidence',arguments:[b.start]}))
      }
      if(layout)lenses.unshift(new v.CodeLens(where,{title:'$(list-ordered) 拆为编号列表 · '+layout.items.length+' 项',command:'texBilingual.splitList',arguments:[b.start]}))
      if(!layout&&!b.abstract)lenses.push(new v.CodeLens(where,{title:'$(refresh) 重译本段',command:'texBilingual.rewriteParagraph',arguments:[b.start]}))
      if(b.abstract)lenses.push(new v.CodeLens(where,{title:'$(refresh) 按中文重译摘要',command:'texBilingual.rewriteAbstract'}))
      return lenses
    }))
   }
  }),lens,w.onDidChangeTextEditorSelection(e=>{if(eligible(e.textEditor.document))lens.fire()}),
  w.onDidChangeActiveTextEditor(update),ws.onDidChangeConfiguration(update),
  w.tabGroups.onDidChangeTabs(e=>{
   if(pending&&e.closed.some(t=>t.input?.modified?.authority===pending.id))reset()
  }),ws.onWillSaveTextDocument(e=>{
   if(eligible(e.document))reasons.set(e.document,e.reason)
  }),ws.onDidChangeTextDocument(e=>{
   if(!e.contentChanges.length||!eligible(e.document))return
   clearDelay(e.document.uri.toString())
   if(saveJob?.doc===e.document&&!pending)saveJob.controller.abort()
  }),ws.onDidOpenTextDocument(remember),ws.onDidCloseTextDocument(d=>{
   const key=d.uri.toString();snapshots.delete(key);history.delete(key);joining.forget(d);clearDelay(key)
  }),ws.onDidSaveTextDocument(d=>{
   if(!eligible(d))return
   const manual=reasons.get(d)===v.TextDocumentSaveReason.Manual
   reasons.delete(d)
   const key=d.uri.toString(),prev=snapshots.get(key)
   remember(d)
   const now=snapshots.get(key),applied=inline.saved(d,now)
   if(!prev||writing||linkedWrites.has(key))return
   void ledger.saved(d,prev,now).catch(report)
   lens.fire()
   if(applied.length)void ledger.accepted(d,applied).catch(report)
   // English-only edits, line wrapping in comments and reopening do not consume quota.
   if(now.length!==prev.length){history.delete(key);clearDelay(key);return}
   const edited=now.map((b,index)=>({...b,index})).filter(b=>b.note!==prev[b.index].note)
   if(edited.length)void journal.mark(d,edited).catch(report)
   // Keep deltas across automatic saves until explicit Save, including a clean Ctrl+S.
   if(!history.has(key))history.set(key,new Map())
   const old=history.get(key)
   now.forEach((b,i)=>{
    if(b.en!==prev[i].en){
     const accepted=applied.find(row=>row.index===i)
     const baseline=accepted?.note??ledger.lookup(d,i,b.en)?.note??prev[i].note
     if(b.note===baseline)old.delete(i)
     else if(accepted||b.note!==prev[i].note||old.has(i))old.set(i,baseline)
     return
    }
    if(b.note!==prev[i].note){
     if(!old.has(i))old.set(i,ledger.lookup(d,i,b.en)?.note??prev[i].note)
     if(old.get(i)===b.note)old.delete(i)
    }
   })
   clearDelay(key)
   if(!manual||sendingPaused()||!old.size||!ws.getWorkspaceFolder(d.uri)||!config(d).get('autoSuggest'))return
   const version=d.version
   const timer=setTimeout(()=>{
    delays.delete(key)
    if(d.isClosed||d.isDirty||version!==d.version||sendingPaused()||!config(d).get('autoSuggest'))return
    if(w.activeTextEditor?.document!==d){
     w.setStatusBarMessage('$(info) 有未同步的中文注释，请在对应段落按 Ctrl+Alt+Y',6000);return
    }
    if(job||writing||pending||!old.size)return
    void preview(d,[...old.keys()].sort((a,b)=>a-b).map(i=>now[i]),false,false,true).catch(report)
   },config(d).get('delay',0))
   delays.set(key,{timer})
  }),{dispose(){job?.abort();for(const key of delays.keys())clearDelay(key)}})
 const liveBar=require('./liveStatus').liveStatus(v,eligible,config,d=>manuscriptFiles(d,[],watch),()=>pending)
 add(liveBar)
 add(require('./forwardSync').forwardSync(v,rootOf,config,output))
 const env={v,ctx,register,config,rootOf,output,eligible,prefix:'texBilingual',active,options,bundled,label,watch,showReview,closeReview,current:()=>pending,manuscriptFiles,
  async runTask(d,fn,expected){
   if(job||writing||pending!==expected)throw Error('已有处理中的任务，或审阅状态已变化。')
   inline.stop(d);clearDelay(d.uri.toString())
   const controller=job=new AbortController()
   try{return await fn(controller)}finally{job=undefined}
  }}
 add(require('./science-panel').install(env,{
  ledger,codec:privateStore.codec,
  async run(d,files,fn){
   return env.runTask(d,async()=>{
    for(const f of files){
     const open=ws.textDocuments.find(x=>x.fileName===f.file)
     if(open){inline.stop(open);clearDelay(open.uri.toString())}
    }
    for(const f of files)if(f.file)linkedWrites.add(v.Uri.file(f.file).toString())
    try{return await fn()}finally{linkedWrites.clear();lens.fire()}
   })
  },
  async refresh(d,prior,now){
   const key=d.uri.toString()
   await ledger.saved(d,prior,now,true)
   if(d.getText){remember(d);joining.forget(d)}
   const updated=now.flatMap((b,i)=>prior[i]?.note!==b.note||prior[i]?.en!==b.en?[{...b,index:i}]:[])
   for(const b of updated)history.get(key)?.delete(b.index)
   if(updated.length)await journal.mark(d,updated,false)
  }
 }))
 const studio=require('./studio-panel').install(env,ledger)
 add(studio)
 const archivePanel=require('./historyPanel').install(env)
 add(archivePanel)
 env.countTasks=archivePanel.countTasks
 for(const name of ['author','checks','media','submission','workbench']){
  const resource=require('./'+name).install(env)
  if(resource)add(resource)
 }
 ws.textDocuments.forEach(remember);update()
 return {get wordCountText(){return liveBar.text},get inlineState(){return inline.state}}
}
module.exports={activate}
