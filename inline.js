'use strict'
const {parse,validate}=require('./core')
const {changes}=require('./inlineDiff')
const {paragraphText}=require('./wordcount')

// One visible proposal, separate from the save/review queue. A pending
// paragraph is identified by its index AND both texts, never by line alone.
function inline(v,{eligible,config,lens,register,baseline,generate,busy,output}){
 const w=v.window,ws=v.workspace,commands=v.commands
 const enabled=d=>eligible(d)&&!!ws.getWorkspaceFolder(d.uri)&&config(d).get('inlineSuggest',false)&&!require('./studio/privacy.cjs').paused()
 const mark=w.createTextEditorDecorationType({rangeBehavior:v.DecorationRangeBehavior.ClosedClosed,
  backgroundColor:new v.ThemeColor('diffEditor.removedTextBackground')})
 const status=w.createStatusBarItem('texBilingual.inline',v.StatusBarAlignment.Left,397.5)
 status.name='TeX · 行内英文建议'
 const queue=new WeakMap(),accepted=new WeakMap(),cache=new WeakMap()
 let current,timer,ready=false,token=0
 const visible=(ed,b)=>ed?.selections.length===1&&ed.selection.isEmpty&&
  ed.selection.active.line>=b.start&&ed.selection.active.line<=b.line
 function refresh(){
  const d=w.activeTextEditor?.document
  const next=!!current?.answer
  if(ready!==next){ready=next;void commands.executeCommand('setContext','texBilingual.inlineReady',ready)}
  lens.fire()
  if(!enabled(d)){status.hide();return}
  status.command='texBilingual.toggleInline'
  status.text='$(lightbulb) 行内开'
  status.tooltip='TeX 行内英文建议已开启，点击关闭。右键「TeX 写作工具」可立即重试。'
  if(current?.error){
   status.text='$(warning) 行内详情'
   status.tooltip=current.error
   status.command='texBilingual.details'
  }else if(next){
   status.text='$(lightbulb) 行内开'
   status.tooltip='点击关闭行内建议。\n\n'+current.hint
  }else if(current?.started)status.text='$(sync~spin) 行内翻译'
  status.show()
 }
 function clear(){
  const old=current
  current=undefined
  clearTimeout(timer)
  if(old){
   old.ctrl.abort()
   if(old.answer)old.ed.setDecorations(mark,[])
  }
  refresh()
 }
 function stop(d){
  if(d)queue.delete(d)
  if(!d||current?.ed.document===d)clear()
 }
 function valid(p){
  const d=p.ed.document
  return current===p&&!p.ctrl.signal.aborted&&w.activeTextEditor===p.ed&&!d.isClosed&&
   p.version===d.version&&visible(p.ed,p.b)&&enabled(d)&&!busy()
 }
 function paint(p){
  const {en,nextEn,line,warnings,paragraphWords}=p.answer
  const count=paragraphWords?paragraphText(paragraphWords):''
  p.hint=['TeX 行内建议 · 仅替换本段英文，可撤销',count,...warnings,'原文',en,'建议',nextEn].filter(Boolean).join('\n\n')
  const hover=new v.MarkdownString().appendText(p.hint)
  const ranges=changes(en,nextEn).map(({start,end,text})=>{
   const renderOptions={}
   if(text)renderOptions.after={contentText:(end>start?' → ':'')+text,
    backgroundColor:new v.ThemeColor('diffEditor.insertedTextBackground'),
    color:new v.ThemeColor('editor.foreground')}
   return {range:new v.Range(line,start,line,end),hoverMessage:hover,renderOptions}
  })
  p.ed.setDecorations(mark,ranges)
  refresh()
 }
 function lenses(d){
  const p=current
  if(!p||p.ed.document!==d||!p.started)return []
  const where=new v.Range(p.b.line,0,p.b.line,0)
  const link=(title,command,tooltip)=>new v.CodeLens(where,{title,command:'texBilingual.'+command,tooltip,arguments:[p.id]})
  if(p.error)return [link('$(warning) 行内建议 · 查看详情','details',p.error),link('重试','inlineNow')]
  if(!p.answer)return [link('$(sync~spin) TeX 行内翻译中 · 取消','rejectInline')]
  const b=p.answer
  const items=[link('$(check) TeX 接受 · Tab','acceptInline',p.hint),link('$(close) 放弃 · Esc','rejectInline','保留中文注释和原英文')]
  if(b.warnings.length)items.push(link('$(warning) 核对 '+b.warnings.length+' 项','details',b.warnings.join('\n')))
  if(b.paragraphWords)items.push(link(paragraphText(b.paragraphWords),'details',p.hint))
  return items
 }
 async function run(p){
  if(!valid(p)){if(p===current)clear();return}
  p.started=true
  refresh()
  try{
   const answer=cache.get(p.b)?.version===p.version?cache.get(p.b).answer:
    await generate(p.ed.document,p.b,p.ctrl.signal)
   if(!valid(p))return
   if(!answer||answer.nextEn===p.b.en){
    queue.get(p.ed.document)?.delete(p.b.index)
    clear()
    w.setStatusBarMessage('TeX · 本段未生成英文变化，可用同步按钮审阅。',4500)
    return
   }
   cache.set(p.b,{version:p.version,answer})
   p.answer=answer
   output('行内建议 · 第 '+(p.b.line+1)+' 行',[...answer.warnings,'原文',answer.en,'建议',answer.nextEn],p.ed.document)
   paint(p)
  }catch(e){
   if(!valid(p))return
   p.answer=undefined
   p.error=e.message||'行内翻译失败，请重试。'
   output('行内建议未完成',[p.error],p.ed.document)
   refresh()
  }finally{if(current===p&&!valid(p))clear()}
 }
 function schedule(ed,now=false){
  const d=ed?.document
  if(!enabled(d)||busy())return false
  const row=[...(queue.get(d)?.values()||[])].find(b=>visible(ed,b))
  if(!row)return false
  if(current)clear()
  const p=current={id:++token,ed,b:row,version:d.version,ctrl:new AbortController()}
  if(now||cache.get(row)?.version===p.version)void run(p)
  else timer=setTimeout(()=>void run(p),Math.max(400,config(d).get('inlineDelay',1500)))
  return true
 }
 function build(d,b,index,blocks){
  const prior=accepted.get(d)?.get(index)
  const previous=prior?.nextEn===b.en?prior.note:baseline(d,b,index,blocks)
  const lastPair=prior?.nextEn===b.en?(prior.merge?require('./merge.cjs').approved(prior.merge,b.en):{en:b.en,note:prior.note}):undefined
  return {...b,index,previous,lastPair}
 }
 function change(e){
  const d=e.document
  if(!e.contentChanges.length||!eligible(d))return
  if(current?.ed.document===d)clear()
  const ed=w.activeTextEditor
  if(ed?.document!==d||!enabled(d)||busy()){queue.delete(d);return}
  const blocks=parse(d.getText()),rows=queue.get(d)||new Map()
  for(const [i,b] of rows){
   const actual=blocks[i]
   if(actual?.en!==b.en||actual.note!==b.note)rows.delete(i)
   else Object.assign(b,{line:actual.line,start:actual.start})
  }
  if(!e.reason)for(const [i,b] of blocks.entries()){
   if(!b.note||!e.contentChanges.some(c=>c.range.start.line>=b.start&&c.range.start.line<b.line))continue
   const item=build(d,b,i,blocks)
   if(item.previous&&item.previous!==b.note)rows.set(i,item)
   else rows.delete(i)
  }
  queue.set(d,rows)
  schedule(ed)
 }
 function selection(ed){
  if(w.activeTextEditor!==ed)return
  if(current&&valid(current))return
  if(current)clear()
  if(queue.has(ed.document))schedule(ed)
 }
 async function accept(id){
  const p=current
  if(!p?.answer||id!==undefined&&p.id!==id)return false
  const d=p.ed.document,b=p.answer
  if(!valid(p)||d.lineAt(b.line).text!==b.en){clear();return false}
  validate({...b,englishOnly:true},{en:b.nextEn,zh:''},config(d).get('protectedTerms',[]))
  if(b.merge)require('./merge.cjs').approved(b.merge,b.nextEn)
  queue.get(d)?.delete(b.index)
  clear()
  const ok=await p.ed.edit(edit=>edit.replace(d.lineAt(b.line).range,b.nextEn),
   {undoStopBefore:true,undoStopAfter:true})
  if(!ok)throw Error('行内建议未写入。请检查是否已继续编辑或文稿为只读。')
  if(!accepted.has(d))accepted.set(d,new Map())
  accepted.get(d).set(b.index,b)
  w.setStatusBarMessage('$(check) 已接受本段英文 · Ctrl+Z 可撤销',3500)
  return true
 }
 function saved(d,blocks){
  const items=accepted.get(d)
  accepted.delete(d)
  return [...(items?.values()||[])].filter(b=>blocks[b.index]?.en===b.nextEn)
 }
 register('acceptInline',accept)
 register('rejectInline',id=>{
  if(!current||id!==undefined&&current.id!==id)return false
  queue.get(current.ed.document)?.delete(current.b.index)
  clear()
  return true
 })
 register('inlineNow',()=>{
  const ed=w.activeTextEditor,d=ed?.document
  if(!enabled(d)||busy())return false
  const blocks=parse(d.getText()),i=blocks.findIndex(b=>visible(ed,b))
  if(i<0||!blocks[i].note)throw Error('请把光标放在一组中文注释或对应英文中，并取消选区。')
  if(!queue.has(d))queue.set(d,new Map())
  queue.get(d).set(i,build(d,blocks[i],i,blocks))
  return schedule(ed,true)
 })
 register('toggleInline',async()=>{
  const d=w.activeTextEditor?.document
  if(!eligible(d)||!ws.getWorkspaceFolder(d.uri))throw Error('请在论文工作区打开英文稿。')
  const on=!enabled(d)
  await ws.getConfiguration('texBilingual').update('inlineSuggest',on,v.ConfigurationTarget.Workspace)
  w.setStatusBarMessage('TeX · 行内建议已'+(on?'开启':'关闭')+'，保存翻译设置不变',4000)
  return on
 })
 const subs=[
  ws.onDidChangeTextDocument(change),
  w.onDidChangeTextEditorSelection(e=>selection(e.textEditor)),
  w.onDidChangeActiveTextEditor(ed=>{clear();if(ed)selection(ed)}),
  ws.onDidChangeConfiguration(e=>{
   if(e.affectsConfiguration('texBilingual')){
    for(const d of ws.textDocuments)queue.delete(d)
    clear()
   }
  }),
  ws.onWillSaveTextDocument(e=>{
   if(e.reason===v.TextDocumentSaveReason.Manual&&eligible(e.document)&&config(e.document).get('autoSuggest'))stop(e.document)
  }),
  ws.onDidCloseTextDocument(stop)
 ]
 refresh()
 return {stop,saved,lenses,get state(){return current&&{line:current.b.line,ready,started:!!current.started,
  error:current.error,count:current.answer?.paragraphWords}},dispose(){clear();subs.forEach(s=>s.dispose());mark.dispose();status.dispose()}}
}
module.exports={inline}
