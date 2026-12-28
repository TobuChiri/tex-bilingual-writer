'use strict'
const path=require('node:path')

// The editor reports selection changes, not a DOM double-click event.
function bodyWord(doc,s){
 if(s.isEmpty||s.isReversed||!s.isSingleLine)return false
 const line=doc.lineAt(s.start.line).text,a=s.start.character,b=s.end.character
 const word=line.slice(a,b)
 if(!/[\p{L}\p{N}]/u.test(word)||/\s/u.test(word))return false
 for(let i=0;i<b;i++){
  if(line[i]==='\\')i++
  else if(line[i]==='%')return false
 }
 // A mouse word in CJK text may be shorter than the language's word range.
 if(/\p{Script=Han}/u.test(word)&&/^[\p{L}\p{M}\p{N}，。；：！？、（）《》“”‘’—…]+$/u.test(word))return true
 const range=doc.getWordRangeAtPosition(s.start)
 return !!range&&range.isEqual(s)
}

function hasPreview(v,editor,root){
 const d=editor.document,folder=path.dirname(d.fileName)
 const lw=v.workspace.getConfiguration('latex-workshop',d.uri)
 if(lw.get('view.pdf.viewer')==='external')return false
 const out=lw.get('latex.outDir','%DIR%')
  .replaceAll('%DIR%',()=>folder)
  .replaceAll('%DOCFILE%',()=>path.parse(root).name)
  .replaceAll('%WORKSPACE_FOLDER%',()=>v.workspace.getWorkspaceFolder(d.uri)?.uri.fsPath||folder)
 const pdf=path.resolve(folder,out,path.parse(root).name+'.pdf')
 return v.window.tabGroups.all.some(g=>{
  const input=g.activeTab?.input
  return g.viewColumn!==editor.viewColumn&&input?.viewType==='latex-workshop-pdf-hook'&&
   input.uri?.scheme==='file'&&path.relative(pdf,input.uri.fsPath)===''
 })
}

function forwardSync(v,rootOf,config,output){
 const w=v.window
 let timer,last
 function clear(){
  clearTimeout(timer)
  last=undefined
 }
 const selection=w.onDidChangeTextEditorSelection(e=>{
  const prior=last
  clear()
  const ed=e.textEditor,d=ed.document
  if(e.kind!==v.TextEditorSelectionChangeKind.Mouse||e.selections.length!==1||w.activeTextEditor!==ed)return
  const root=rootOf(d)
  if(!root||!config(d).get('doubleClickToPdf',true))return
  const s=e.selections[0],version=d.version
  last={ed,s,time:Date.now()}
  if(!bodyWord(d,s))return
  // Continued drags produce additional ranges. A first click on the current
  // caret may not fire an event, so also accept a standalone mouse word.
  if(prior?.ed===ed&&last.time-prior.time<600&&
     (!prior.s.isEmpty||!s.contains(prior.s.active)))return
  timer=setTimeout(async()=>{
   if(w.activeTextEditor!==ed||ed.selections.length!==1||!ed.selection.isEqual(s)||
      d.version!==version||!config(d).get('doubleClickToPdf',true)||!hasPreview(v,ed,root))return
   try{await v.commands.executeCommand('latex-workshop.synctex')}
   catch(err){output.appendLine('双击定位 PDF 失败，请检查 LaTeX Workshop 和 SyncTeX。'+err.message)}
  },130)
 })
 const active=w.onDidChangeActiveTextEditor(clear)
 return {dispose(){clear();selection.dispose();active.dispose()}}
}
module.exports={forwardSync}
