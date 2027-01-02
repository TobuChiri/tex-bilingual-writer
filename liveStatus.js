'use strict'
const path=require('node:path')
const {live,paragraphText}=require('./wordcount')
const format=n=>n===undefined?'—':n.toLocaleString('en-US')

// Cursor moves only look up a line. Typing invalidates the previous snapshot
// and waits for a short pause. No file writes or translation calls here.
function liveStatus(v,eligible,config,readFiles,review){
 const w=v.window,ws=v.workspace
 const bar=w.createStatusBarItem('texBilingual.liveWords',v.StatusBarAlignment.Left,398)
 bar.name='TeX · 英文实时词数'
 let doc,counts,timer,controller,revision=0,watcher
 const sessions=new WeakMap(),manual=new WeakSet()
 function state(d){
  if(!sessions.has(d))sessions.set(d,{source:d.getText(),last:new Map()})
  return sessions.get(d)
 }
 // Use the last explicit save (or document open) as the next starting
 // point. Keep the preceding comparison visible when the save completes.
 function checkpoint(d,items=[]){
  const s=state(d),source=d.getText()
  if(s.source!==source){
   s.previous=s.source
   s.source=source
  }
  for(const b of items)if(b.paragraphWords){
   s.last.set(b.line,{text:b.nextEn,words:b.paragraphWords})
  }
 }
 async function snapshot(d,files,signal){
  const file=path.basename(d.fileName),s=state(d),current=files[file]
  const baseline=s.source,previous=s.previous
  const read=text=>live({...files,[file]:text},file,signal)
  const result=await read(current)
  if(signal.aborted)return
  const base=current===baseline?result:await read(baseline)
  const needsPrevious=previous!==undefined&&base.ranges.some((r,i)=>r.text===result.ranges[i]?.text)
  const prior=needsPrevious?await read(previous):undefined
  if(signal.aborted)return
  const edits=new Map()
  for(const [i,r] of result.ranges.entries()){
   const prev=base.ranges.length===result.ranges.length?base.ranges[i]:undefined
   const earlier=prior?.ranges.length===result.ranges.length?prior.ranges[i]:undefined
   let pair
   if(prev&&prev.text!==r.text)pair={before:prev.words,after:r.words}
   else if(s.last.get(r.line)?.text===r.text)pair=s.last.get(r.line).words
   else if(earlier&&earlier.text!==r.text)pair={before:earlier.words,after:r.words}
   if(pair)for(let line=r.start;line<=r.end;line++)edits.set(line,pair)
  }
  return {...result,edits}
 }
 function inReview(editor){
  const uri=editor?.document.uri,p=review()
  return uri?.scheme==='tex-bilingual'&&uri.authority===p?.id&&p.wordRows.some(r=>r.words)&&config(p.origin).get('liveWordCount',true)
 }
 function drawReview(editor){
  const p=review(),rows=p.wordRows
  let index=0
  while(index+1<rows.length&&rows[index+1].line<=editor.selection.active.line)index++
  const row=rows[index].words
  bar.text=row?'$(book) 本段 '+paragraphText(row):'$(book) '+p.total
  bar.tooltip=p.total+'\n本段词数以接受建议前后的英文为准。'
  bar.show()
 }
 function draw(){
  const editor=w.activeTextEditor
  if(inReview(editor)){drawReview(editor);return}
  if(!doc||editor?.document!==doc||!counts)return
  const n=counts.byLine.get(editor.selection.active.line)
  const pair=counts.edits.get(editor.selection.active.line)
  bar.text='$(book) 全文 '+format(counts.total)+' 词 · 本段 '+(pair?paragraphText(pair):format(n)+(n===undefined?'':' 词'))
  bar.tooltip='本机 TeXcount · 英文正文、标题和题注，含未保存修改。\n'+
   (n===undefined?'当前位置没有对应的英文段落。':'改前按本轮英文修改前的段落统计，自动保存不重置起点。')
 }
 function cancel(){
  revision++
  clearTimeout(timer)
  controller?.abort()
  controller=undefined
 }
 function refresh(delay=0){
  cancel()
  const d=doc,seq=revision
  if(!d)return
  if(!counts)bar.text='$(sync~spin) 全文 … · 本段 …'
  timer=setTimeout(async()=>{
   const request=new AbortController()
   controller=request
   try{
    const files=await readFiles(d)
    if(seq!==revision)return
    const result=await snapshot(d,files,request.signal)
    if(seq!==revision)return
    counts=result
    draw()
   }catch(e){
    if(seq!==revision)return
    counts=undefined
    bar.text='$(warning) 词数暂不可用'
    bar.tooltip=e.code==='ENOENT'?'未找到本机 TeXcount。':'请检查主稿、附表与 TeXcount。'+e.message
   }finally{if(seq===revision)controller=undefined}
  },delay)
 }
 function select(){
  const next=w.activeTextEditor?.document
  const target=eligible(next)&&config(next).get('liveWordCount',true)?next:undefined
  if(doc===target&&doc){draw();return}
  cancel()
  watcher?.dispose()
  watcher=undefined
  doc=target
  counts=undefined
  if(!doc){if(inReview(w.activeTextEditor))drawReview(w.activeTextEditor);else bar.hide();return}
  state(doc)
  bar.tooltip='正在统计英文词数'
  bar.show()
  const sibling=path.basename(doc.fileName)!=='comparison.tex'?'comparison.tex':'main.tex'
  watcher=ws.createFileSystemWatcher(new v.RelativePattern(v.Uri.joinPath(doc.uri,'..'),sibling))
  watcher.onDidChange(()=>refresh(250))
  watcher.onDidCreate(()=>refresh(250))
  watcher.onDidDelete(()=>refresh(250))
  refresh()
 }
 const subscriptions=[
  w.onDidChangeActiveTextEditor(select),
  w.onDidChangeTextEditorSelection(e=>{if(e.textEditor===w.activeTextEditor)draw()}),
  ws.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('texBilingual.liveWordCount'))select()}),
  ws.onWillSaveTextDocument(e=>{
   if(e.reason===v.TextDocumentSaveReason.Manual&&sessions.has(e.document))manual.add(e.document)
   else manual.delete(e.document)
  }),
  ws.onDidSaveTextDocument(d=>{
   if(manual.delete(d))checkpoint(d)
  }),
  ws.onDidChangeTextDocument(e=>{
   if(!doc||!e.contentChanges.length||!eligible(e.document)||
    path.dirname(e.document.fileName)!==path.dirname(doc.fileName))return
   refresh(300)
  }),
  ws.onDidCloseTextDocument(d=>{
   if(doc&&d!==doc&&eligible(d)&&path.dirname(doc.fileName)===path.dirname(d.fileName))refresh(200)
  })
 ]
 select()
 return {
  get text(){return doc||inReview(w.activeTextEditor)?bar.text:undefined},
  accepted(d,items){if(sessions.has(d))checkpoint(d,items)},
  dispose(){cancel();watcher?.dispose();subscriptions.forEach(s=>s.dispose());bar.dispose()}
 }
}
module.exports={liveStatus}
