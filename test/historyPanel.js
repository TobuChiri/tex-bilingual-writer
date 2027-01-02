'use strict'
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),path=require('node:path')
const {install,repository,capture,locate,selectedBlock,autoPlan}=require('../historyPanel')
const original=['% 中文对照','% 早期版本','First draft.','\\input{child}','\\bibliography{refs}','\\includegraphics{chart}',
 '% \\input{ignored}','\\newcommand{\\drawrow}[1]{\\includegraphics{line_#1.png}}'].join('\n')
async function run(dir,home){
 const write=(name,text)=>fs.writeFile(path.join(dir,name),text)
 const store=repository(home,dir)
 await write('main.tex',original)
 await write('chinese.tex','中文')
 await write('child.tex','\\input{main}')
 await write('refs.bib','@article{a}')
 await write('main.pdf','compiled')
 await write('chinese.pdf','中文 PDF')
 await write('chart.png','chart')
 await write('line_1.png','row 1')
 await write('line_2.png','row 2')
 await write('main.fls','INPUT ./line_1.png\nINPUT ./unrelated.jpg\n')
 await write('ignored.tex','not referenced')
 await write('other.tex','api_key = fake-secret-material')
 const first=await store.save({initial:true})
 assert.deepEqual(first.files.map(f=>f.name),['main.tex','chinese.tex','child.tex','refs.bib'])
 assert.equal(await store.save({initial:true}),false)
 assert.equal(await store.save(),false)
 const named=await store.save({label:'初稿',pdfDirs:['']})
 assert.deepEqual(named.issues,[])
 assert.deepEqual(named.files.map(f=>f.name).sort(),['main.tex','chinese.tex','main.pdf','chinese.pdf','child.tex','refs.bib','chart.png','line_1.png'].sort())
 const dest=await store.exportCopy(home,named)
 assert.equal(await fs.readFile(path.join(dest,'main.tex'),'utf8'),original)
 assert.equal(await fs.readFile(path.join(dest,'main.pdf'),'utf8'),'compiled')
 await write('main.tex',original+'\n\\input{other}\n\\input{../hidden}\n\\input{.private}\n\\input{auth}')
 const snap=await capture(dir)
 assert.equal(snap.files.length,4)
 assert.equal(snap.issues.length,4)
 await store.save()
 await write('main.tex','changed')
 await store.save()
 const data=await store.state()
 assert.equal(data.history.length,3)
 assert.equal((await store.read(first.files[0])).toString(),original)
 assert.equal(data.history[1].label,'初稿')
 assert((await store.state()).history[0].files.length===2)
 assert(!JSON.stringify(data).includes('fake-secret-material'))
 await assert.rejects(()=>store.read({...first.files[0],name:'../example.tex'}))
 await Promise.all([store.update(s=>s.tasks.push({id:1})),store.update(s=>s.tasks.push({id:2}))])
 assert.equal((await store.state()).tasks.length,2)
 const records=[]
 for(let i=0;i<11;i++)records.push({files:[{hash:i,bytes:12*1024*1024}]})
 assert.equal(autoPlan(records,{time:0,files:[{hash:12,bytes:12*1024*1024}]},0,10).length,5)
 assert.deepEqual(locate('\n\nsentence',{anchor:'sentence',line:0}),{line:2,exact:true})
 assert.equal(locate('sentence\nsentence',{anchor:'sentence',line:1}).exact,false)
 assert.equal(selectedBlock(original,1).en,'First draft.')
 assert.equal(selectedBlock(original,2).note,'早期版本')
 await write('main.tex',original)
 await store.update(s=>{s.tasks=[]})
 await exercise(dir,home,store)
 await fs.writeFile(store.blob(first.files[0]),'broken')
 await assert.rejects(()=>store.read(first.files[0]),/校验失败/)
 console.log('PASS: snapshot retention, dependencies, tamper guard, export, tasks, restore preview and conflict protection')
}
async function exercise(dir,home,store,name='main.tex',body=original){
 const commands={},choices=[],log=[]
 const event=()=>({dispose(){}})
 const doc={uri:{scheme:'file'},fileName:path.join(dir,name),getText:()=>body,lineAt:i=>({text:body.split('\n')[i]})}
 const ed={document:doc,selection:{isEmpty:true,start:{line:2}}}
 const ws={isTrusted:true,getWorkspaceFolder:()=>({uri:{fsPath:dir}}),textDocuments:[],registerTextDocumentContentProvider:event,onDidCloseTextDocument:event,onDidOpenTextDocument:event,
  onDidSaveTextDocument:event,onDidChangeConfiguration:event,onDidChangeTextDocument:event,getConfiguration:()=>({get:()=>'%DIR%'})}
 const w={activeTextEditor:ed,visibleTextEditors:[],onDidChangeVisibleTextEditors:event,createTextEditorDecorationType:event,
  showInputBox:()=>choices.shift(),showQuickPick:rows=>{
   const choice=choices.shift()
   return typeof choice==='number'?rows[choice]:choice
  },setStatusBarMessage:()=>{}}
 const v={workspace:ws,window:w,commands:{executeCommand:(...a)=>log.push(a)},ThemeColor:class {},QuickPickItemKind:{Separator:-1},
  Uri:{file:s=>s,from:({scheme,path:p})=>scheme+':'+p}}
 const plugin=install({v,ctx:{extension:{id:'test.writer'},globalStorageUri:{fsPath:home}},register:(k,fn)=>{commands[k]=fn},
  config:()=>({get:()=>false}),rootOf:()=>true,output:console})
 choices.push(1,'完善实验')
 await commands.comment()
 assert.equal(await plugin.countTasks(doc),1)
 choices.push(1,3,'这是回复')
 await commands.tasks()
 const taskStore=repository(home,path.dirname(doc.fileName))
 assert.equal((await taskStore.state()).tasks[0].replies.length,1)
 choices.push(1,1)
 await commands.tasks()
 assert.equal(await plugin.countTasks(doc),0)
 choices.push('命名快照',name==='main.tex'?0:1)
 await commands.snapshot()
 choices.push(1,0)
 await commands.history()
 assert.equal(log[0][0],'vscode.diff')
 const candidate=body.replace('First draft.','New text.').replace('早期版本','后期版本')
 doc.version=1
 doc.getText=range=>range?candidate.slice(range.start,range.end):candidate
 doc.positionAt=doc.offsetAt=i=>i
 doc.lineAt=i=>{
  const lines=candidate.split('\n')
  const start=lines.slice(0,i).reduce((a,b)=>a+b.length+1,0)
  return {range:{start,end:start+lines[i].length}}
 }
 v.Range=class {constructor(start,end){this.start=start;this.end=end}}
 v.EndOfLine={CRLF:2}
 let applied
 ed.selection.active={line:2}
 ed.edit=fn=>{fn({replace:(range,text)=>{applied=candidate.slice(0,range.start)+text+candidate.slice(range.end)}});return true}
 w.showWarningMessage=()=>{doc.version++;return '应用到编辑器'}
 w.showTextDocument=()=>ed
 choices.push(1,2)
 await assert.rejects(()=>commands.history(),/原稿已变化/)
 assert.equal(applied,undefined)
 w.showWarningMessage=()=> '应用到编辑器'
 const count=(await store.state()).history.length
 doc.isDirty=true
 choices.push(1,2)
 await assert.rejects(()=>commands.history(),/未保存/)
 doc.isDirty=false
 choices.push(1,2)
 await assert.rejects(()=>commands.history(),/磁盘稿与编辑器不一致/)
 assert.equal(applied,undefined)
 assert.equal((await store.state()).history.length,count)
 await fs.writeFile(doc.fileName,candidate)
 choices.push(1,3,0)
 await commands.history()
 assert.equal(applied,body)
 assert.equal(await fs.readFile(doc.fileName,'utf8'),candidate)
 const pinned=(await store.state()).history[0]
 assert.equal(pinned.label,'恢复前 · '+name)
 await fs.writeFile(doc.fileName,body)
 await store.save()
 assert((await store.state()).history.some(row=>row.id===pinned.id))
 assert.equal((await store.read(pinned.files.find(f=>f.name===name))).toString(),candidate)
 plugin.dispose()
}
async function chapters(temp,home){
 const {snapshotScope}=require('../historyPanel')
 const dir=path.join(temp,'multi'),name='sections/methods.tex'
 const file=path.join(dir,name),main=path.join(dir,'main.tex')
 const child=path.dirname(file)
 await fs.mkdir(child,{recursive:true})
 await fs.writeFile(main,'\\documentclass{article}\n\\input{sections/methods}\n')
 const clean=original.split('\n').slice(0,3).join('\n')
 await fs.writeFile(file,clean)
 const hint='% !TeX root = ../main.tex\n'+original
 const expected={dir,name,entry:'main.tex'}
 assert.deepEqual(await snapshotScope(file,hint,dir),expected)
 assert.deepEqual(await snapshotScope(file,original,dir),expected)
 assert.equal((await snapshotScope(file,hint,child)).entry,'methods.tex')
 assert.equal((await snapshotScope(file,hint,undefined)).dir,child)
 const store=repository(home,dir,'main.tex')
 assert.equal(store.base,repository(home,dir).base)
 await exercise(dir,home,store,name,clean)
 const other=path.join(dir,'other.tex')
 await fs.writeFile(other,'\\documentclass{article}\nIndependent')
 const independent=repository(home,dir,'other.tex')
 assert.notEqual(independent.base,store.base)
 assert.equal((await snapshotScope(file,'% !TeX root = ../other.tex',dir)).entry,'methods.tex')
 assert.deepEqual((await independent.save()).files.map(f=>f.name),['other.tex'])
 await assert.rejects(()=>capture(dir,{entry:'../other.tex'}))
 await assert.rejects(()=>capture(dir,{entry:'token.tex'}))
 console.log('PASS: child snapshot, restore guard, workspace boundaries and independent root names')
}
async function test(){
 const temp=await fs.mkdtemp(path.join(__dirname,'history-fixture-'))
 try{
  const dir=path.join(temp,'paper'),home=path.join(temp,'home')
  await fs.mkdir(dir)
  await run(dir,home)
  await chapters(temp,home)
 }finally{
  assert.equal(path.dirname(temp),__dirname)
  assert(path.basename(temp).startsWith('history-fixture-'))
  await fs.rm(temp,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
