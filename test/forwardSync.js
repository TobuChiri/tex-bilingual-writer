'use strict'
const {forwardSync}=require('../forwardSync')
const assert=require('node:assert/strict')
const path=require('node:path')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function test(){
 let select,active,count=0,on=true,line='Read this paper'
 const sub={dispose(){}}
 const ed={viewColumn:1,document:{fileName:path.resolve('a/main.tex'),version:1,uri:{scheme:'file'},
  lineAt:()=>({text:line}),getWordRangeAtPosition:()=>({isEqual:s=>s.start.character===5&&s.end.character===9})}}
 const pdf={scheme:'file',fsPath:path.resolve('a/build/main.pdf')}
 const w={activeTextEditor:ed,onDidChangeTextEditorSelection:fn=>(select=fn,sub),
  onDidChangeActiveTextEditor:fn=>(active=fn,sub),
  tabGroups:{all:[{viewColumn:2,activeTab:{input:{viewType:'latex-workshop-pdf-hook',uri:pdf}}}]}}
 const v={window:w,TextEditorSelectionChangeKind:{Mouse:2},
  workspace:{getConfiguration:()=>({get:k=>k==='latex.outDir'?'%DIR%/build':'tab'})},
  commands:{executeCommand:id=>{assert.equal(id,'latex-workshop.synctex');count++}}}
 const watcher=forwardSync(v,()=> 'main.tex',()=>({get:()=>on}),{appendLine:assert.fail})
 function change(a,b=a,kind=2){
  const start={character:a,line:0},end={character:b,line:0}
  const s={start,end,active:end,isEmpty:a===b,isReversed:a>b,isSingleLine:true,
   contains:p=>p.character>=a&&p.character<=b,isEqual:r=>s===r}
  ed.selection=s
  ed.selections=[s]
  select({textEditor:ed,kind,selections:[s]})
 }
 function click(){change(6);change(5,9)}
 async function check(expected){await sleep(175);assert.equal(count,expected)}
 click();await check(1)
 change(6);await check(1)
 change(5,9,1);await check(1)
 change(5);change(5,6);change(5,9);await check(1)
 click();change(5,12);await check(1)
 line='Text % comment';change(8);change(7,14);await check(1)
 line='%    this';click();await check(1)
 line='100\\%正确。';change(6);change(5,8);await check(2)
 line='Read this paper';on=false;click();await check(2)
 on=true;pdf.fsPath=path.resolve('b/build/main.pdf');click();await check(2)
 pdf.fsPath=path.resolve('a/build/main.pdf');click();active();await check(2)
 click();ed.document.version++;await check(2)
 click();watcher.dispose();await check(2)
 console.log('Forward SyncTeX tests passed')
}
test().catch(e=>{console.error(e);process.exitCode=1})
