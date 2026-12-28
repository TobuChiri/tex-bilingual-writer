'use strict'
const assert=require('node:assert/strict'),path=require('node:path')
const {grammar,inspect,references,bib}=require('../checks')
const {rowsFrom,install}=require('../author')
const {groups}=require('../workbench')
const api=require('../api'),pkg=require('../package.json')
const commands=pkg.contributes.commands.map(x=>x.command.split('.').pop())
for(const name of groups.flatMap(g=>g.slice(1)))assert(commands.includes(name),name)
assert.equal(grammar('% the the\n$the the$ \\cite{the the}\nThe method achieve the the goal.').length,2)
const data='@article{smith,\n author={A. Smith}, title={The {First} Example},\n year=2024, doi={10.1000/001} }\n@book{book1,title="Other",year="2000"}'
assert.equal(bib(data).length,2)
assert.equal(bib(data)[0].title,'The First Example')
const rs=references([{name:'a.bib',text:data},{name:'a.tex',text:'\\cite{smith,texitem,unknown}\n\\bibitem{texitem} A. Book.\n%\\cite{book1}'}])
assert.deepEqual(rs.issues.map(x=>x.msg),['未找到文献 unknown','未引用 book1'])
const check=text=>inspect([{name:'main.tex',text}])
assert.equal(check('% 中文对照\n% 恢复率 97.9%，基线 14.6%。\nWe obtain 97.9\\% versus 14.6\\%.').length,0)
assert(check('% 中文对照\n% 检查了 21 张图像。\nWe checked 12 images.').some(x=>x.msg.includes('对照数字不同')))
assert(check('\\label{fig:test}\n\\label{fig:test}').some(x=>x.msg.includes('重复')))
assert(check('\\begin{abstract}\nThe recovery rate is 10\\%.\n\\end{abstract}\n\\section{Results}\nThe recovery rate is 8\\%.').some(x=>x.msg.includes('实验条件')))
assert.throws(()=>rowsFrom([{id:1,en:'x',zh:''}],[{id:0}]))
async function run(){
 const d={fileName:path.resolve('main.tex'),lineAt:i=>({text:['% 中文对照','% 我们检查了图像。','We checked images.'][i]}),
  getText:r=>r?(r.start===0?'% 中文对照\n% 我们检查了图像。\n':'')+'We checked images.':'% 中文对照\n% 我们检查了图像。\nWe checked images.'}
 const ed={document:d,selections:[{}],selection:{start:{line:2,character:3},end:{line:2,character:10},isEmpty:false}}
 const cmds={},picks=[]
 let preview,review
 const v={ProgressLocation:{Notification:1},EndOfLine:{CRLF:2},Range:class{constructor(start){this.start=start}},window:{
  activeTextEditor:ed,showInputBox:async()=>picks.shift(),showQuickPick:async choices=>picks.shift()(choices),
  withProgress:async(_,fn)=>fn(null,{onCancellationRequested:()=>({dispose(){}})})}}
 const old=api.request
 try{
  install({v,ctx:{},register:(n,f)=>cmds[n]=f,config:()=>({get:(k,a)=>k==='showWordCount'?false:a}),
   eligible:()=>true,active:()=>{},options:()=>({provider:'api'}),label:()=>'',watch:()=>()=>'',current:()=>review,closeReview:async()=>{},
   showReview:async groups=>{preview=groups;return true},runTask:async(_,fn)=>fn(new AbortController())})
  api.request=async prompt=>{
   const payload=JSON.parse(prompt.slice(prompt.lastIndexOf('\n')+1))
   assert.deepEqual(payload,[{id:0,text:'checked'}])
   return [{id:0,en:'verified',zh:'',conflict:''}]
  }
  const first=x=>x[0]
  picks.push(first)
  assert(await cmds.editEnglish())
  assert.equal(preview[0].items[0].blockEdit.next,'We verified images.')
  api.request=async()=>[{id:0,en:'',zh:''}]
  picks.push(first)
  await assert.rejects(cmds.editEnglish(),/空白选区/)
  ed.selection.start.character=0;ed.selection.end.character=18
  api.request=async()=>[{id:0,en:'We verified images.',zh:'我们核验了图像。'}]
  picks.push(first,x=>x[1])
  assert(await cmds.editEnglish())
  assert.equal(preview[0].items[0].blockEdit.next,'% 中文对照\n% 我们核验了图像。\nWe verified images.')
  const items=[2,6].map(line=>({line,en:'Original.',nextEn:'Changed.',note:'修改。',englishOnly:true,validationMode:'review'}))
  review={origin:d,groups:[{d,terms:[],items}],changed:()=>''}
  picks.push(first,x=>[x[1]])
  await cmds.reviewItems()
  assert.equal(preview[0].items.length,1);assert.equal(preview[0].items[0].line,6)
  picks.push(x=>x[1],first,'Hand edited.')
  await cmds.reviewItems()
  assert.equal(preview[0].items[0].nextEn,'Hand edited.');assert.equal(preview[0].items[1].nextEn,'Changed.')
  api.request=async()=>[{id:0,en:'Another suggestion.',zh:''}]
  picks.push(x=>x[2],x=>[x[1]],first,'')
  await cmds.reviewItems()
  assert.equal(preview[0].items[1].nextEn,'Another suggestion.');assert.equal(items[1].nextEn,'Changed.')
  console.log('PASS: selection, scoped edits, note update, subset, manual/retry review, language and local bibliography')
 }finally{api.request=old}
}
run().catch(e=>{console.error(e);process.exitCode=1})
