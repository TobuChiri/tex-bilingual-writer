'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const s=require('../science.cjs'),L=require('../links.cjs')
const {LinkSession,read,replace}=require('../link-session.cjs')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const checks=(note,en,beforeNote='',beforeEn='',mode='all')=>s.audit({note,en,beforeNote,beforeEn,mode}).map(x=>x.id)
const ok=(note,en)=>assert.deepEqual(checks(note,en),[],note+' = '+en)
test('写作自由：同义表达、语序、单位、指数与措辞不需确认',()=>{
 for(const p of [
  ['平均耗时为 0.5 秒。','Mean latency was 500 ms.'],
  ['平均耗时为 1 分钟。','The average time was 60 seconds.'],
  ['交付 50,000 位。','We delivered 50 kbit.'],
  ['正式稿中有 12 个样本。','In the final manuscript, 12 samples were included.'],
  ['在 FFHQ 上的 BER 为0.002。','On FFHQ, BER was 2e-3.'],
  ['在测试集上准确率为92%，在验证集上为90%。','Accuracy was 90\\% on the validation set and 92\\% on the test set.'],
  ['至少 12 个样本。','No fewer than 12 samples.'],
  ['不超过 4 个样本。','At most 4 samples.'],
  ['中位数为 9。','The median was 9.'],
  ['均值为12，最大值为14。','The maximum was 14, and the mean was 12.'],
  ['从每类抽取 32 张图像。','We sampled 32 images per class.'],
  ['这使每个样本的延迟减少了 2 ms。','This reduced latency by 0.002 s per sample.'],
  ['变化为 3 个百分点。','The change was 3 pp.'],
  ['结果见表 [tab:t5]。','Results are in Table~\\ref{tab:t5}.'],
  ['我们仅修改此处的行文。','We revised the wording here.']
 ])ok(...p)
 assert.deepEqual(checks('测试集均值为 5。','On the test set, the median was 5.','测试集均值为 5。','On the test set, the median was 5.'),[])
 assert.deepEqual(checks('中位数为 99%。','The mean was 10%.','','','off'),[])
})
test('只产生可解释的轻提示，覆盖事实角色及单位',()=>{
 const bad=[
 ['统计量','中位耗时为 0.5 秒。','Mean latency was 500 ms.','stat'],
 ['终值','准确率提高到 92%。','Accuracy improved by 92%.','delta'],
 ['百分点','召回率提高了 3 个百分点。','Recall increased by 3%.','points'],
 ['总量','共计 32 张图像。','We sampled 32 images per class.','scope'],
 ['方向','PSNR 提高了 2 dB。','PSNR decreased by 2 dB.','direction'],
 ['否定','我们不使用标签。','We use labels.','neg'],
 ['条件','若有标签则报告均值。','We report the mean.','when'],
 ['界','至多 8 个样本。','At least 8 samples.','bound'],
 ['区间','范围是 12 到 18 秒。','The range was 12 to 19 seconds.','number'],
 ['计量','平均耗时为 500 ms。','Mean latency was 500 seconds.','number'],
 ['数据集','在 FFHQ 上评估。','We evaluated on MNIST.','data'],
 ['划分','测试集上得到 90%。','We obtained 90% on the training set.','split'],
 ['角色','FFHQ 上 95%，MNIST 上 72%。','We achieved 72% on FFHQ and 95% on MNIST.','number']
 ]
 for(const [title,z,e,id] of bad)assert.ok(checks(z,e).includes(id),title+' '+checks(z,e))
 assert.equal(checks('每类中位数上升到 99%。','The mean fell by 8 percentage points in total.','','','gentle').length,3)
})
const primary=[
 '\\documentclass{article}','\\begin{document}','\\begin{abstract}','% 中文对照','% 在 FFHQ 测试集上，准确率提升至 93.2%。',
 'Accuracy on the FFHQ test set rose to 93.2\\%.','\\end{abstract}','\\section{Results}',
 '% 中文对照','% 在 FFHQ 测试集上，准确率为 92.4%。','Accuracy on the FFHQ test set was 92.4\\% (Table~\\ref{tab:main}).',
 'Accuracy on the MNIST test set was 92.4\\%.','Accuracy on the FFHQ training set was 92.4\\%.',
 'Recall on the FFHQ test set was 92.4\\%.','\\begin{table}','\\caption{Main results.}\\label{tab:main}','\\begin{tabular}{lrr}',
 'Metric & FFHQ test set & MNIST test set\\\\','Accuracy & 92.4\\% & 92.4\\%\\\\','\\end{tabular}','\\end{table}',
 '\\caption{Accuracy on the FFHQ test set was 92.4\\%.}\\label{fig:acc}',
 'A cross reference to Table~\\ref{tab:main}.','% TODO Accuracy on the FFHQ test set 92.4%',
 '\\section{Conclusion}','Accuracy on the FFHQ test set was 92.4\\%.','\\end{document}'].join('\r\n')
const secondary='\\section{Summary}\nAccuracy on the FFHQ test set was 92.4\\%.\nThe file is unchanged elsewhere.\n'
const q={from:'92.4',to:'93.2',focus:6}
const ix=(text=primary,more=false)=>L.index([{name:'main.tex',text},...(more?[{name:'results.tex',text:secondary}]:[])])
test('摘要联动只匹配同数据集、指标、划分与正确的表格列',()=>{
 const index=ix(primary,true)
 const a=L.match(index,q)
 assert.deepEqual(a.items.map(t=>t.line),[11,10,19,22,26,2])
 assert.deepEqual(a.items.map(t=>t.kind),['正文','正文','表格','图注','结论','结论'])
 assert.equal(a.excluded,4)
 assert.ok(a.watch.some(t=>t.line===23&&t.kind==='引用'))
 assert.ok(a.items.every(t=>t.why.includes('FFHQ')&&t.why.includes('准确率')))
 assert.throws(()=>L.prepare(index,a,[]))
 const table=a.items.find(t=>t.kind==='表格')
 const planned=L.prepare(index,a,[table.id])
 assert.equal(planned.length,1)
 assert.equal(planned[0].result,primary.replace('Accuracy & 92.4','Accuracy & 93.2'))
 assert.throws(()=>L.prepare(index,a,[table.id,table.id]))
 assert.throws(()=>L.prepare(index,a,['bogus']))
})
test('术语按整词匹配，命令、引用键、注释、公式和代码环境不参与写回',()=>{
 const text=['% 中文对照','% Alpha 方法采用了 AlphaBeta。','Alpha compares AlphaBeta with Alpha. % Alpha',
 '\\ref{Alpha} \\cite{Alpha} $Alpha$ \\(Alpha\\) \\verb|Alpha|','\\begin{verbatim}','Alpha','\\end{verbatim}',
 '\\[','Alpha','\\]','\\textbf{Alpha} and \\Alpha{}','\\includegraphics{Alpha.pdf}','% unrelated Alpha',
 '\\begin{thebibliography}{1}','Alpha'].join('\n')
 const a=L.match(ix(text),{focus:3,from:'Alpha',to:'Beta'})
 assert.deepEqual(a.items.map(t=>t.line),[3,3,2,11])
 assert.throws(()=>L.match(ix(),{...q,to:'\\input{x}'}))
 assert.throws(()=>L.match(ix(),{...q,to:'9%'}))
 assert.throws(()=>L.match(ix(),{...q,from:''}))
})
test('不同条件、不同标签和只有孤立数值的文本不会被建议写回',()=>{
 const text=['FFHQ accuracy with augmentation was 92.4\\% (Table~\\ref{tab:a}).',
 'FFHQ accuracy without augmentation was 92.4\\%.','FFHQ accuracy with augmentation was 92.4\\% (Table~\\ref{tab:b}).',
 'FFHQ accuracy with augmentation was 92.4\\% (Table~\\ref{tab:a}).','92.4\\% in another experiment.'].join('\n')
 const match=L.match(ix(text),{...q,focus:1})
 assert.equal(match.excluded,2)
 assert.ok(match.watch.some(x=>x.line===5))
 assert.ok(!match.items.some(x=>[2,3,5].includes(x.line)))
})
test('数字变化可追溯到原句，单复数代词仅列入核对',()=>{
 const text='On FFHQ, 2 images were selected per class.\nThese images were retained.\nOn FFHQ, 1 image was selected per class.'
 const idx=ix(text),opts=L.choices(idx,3,{before:'On FFHQ, 2 images were selected per class.',after:text.split('\n')[2]})
 assert.equal(opts[0].from,'2')
 assert.equal(opts[0].to,'1')
 const a=L.match(idx,{from:'2',to:'1',focus:3})
 assert.ok(a.watch.some(t=>t.kind==='代词'&&t.line===2))
 assert.equal(a.items.length,1)
})
async function sample(t,opts={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'p2-local-'))
 t.after(async()=>{if(path.dirname(dir)===path.resolve(os.tmpdir())&&/^p2-local-[a-z0-9]{6}$/i.test(path.basename(dir)))await fs.rm(dir,{recursive:true,force:true})})
 const main=path.join(dir,'main.tex'),extra=path.join(dir,'results.tex')
 const original='\uFEFF'+primary
 await fs.writeFile(main,original)
 await fs.writeFile(extra,secondary)
 const codec={seal:x=>Buffer.from(x,'utf8'),open:b=>b.toString('utf8')}
 const options={dir:path.join(dir,'records'),codec,main,choose:async()=>[extra],focus:6,confirm:async()=>true,...opts}
 const run=new LinkSession(options)
 const go=(op,args={})=>run.handle({op,revision:run.revision,...args})
 await go('init')
 await go('add')
 const a=await go('query',q)
 const choose=(rows=a.items.filter(x=>x.line===19||x.file===1))=>go('stage',{selected:rows.map(x=>x.id)})
 const get=file=>fs.readFile(file,'utf8')
 return {dir,main,extra,original,get,go,run,choose,options,a}
}
test('预演不写入，选择才生效，未选行及换行逐字保留，可在重开后按文件撤回',async t=>{
 const {get,main,extra,original,go,choose,options}=await sample(t)
 const {ticket}=await choose()
 assert.equal(await get(main),original)
 assert.equal(await get(extra),secondary)
 const done=await go('apply',{ticket})
 assert.equal(await get(main),original.replace('Accuracy & 92.4','Accuracy & 93.2'))
 assert.equal(await get(extra),secondary.replace('92.4','93.2'))
 await assert.rejects(go('apply',{ticket}),/预演/)
 const next=new LinkSession(options)
 await next.handle({op:'init'})
 const list=await next.handle({op:'history'})
 assert.ok(list.some(t=>t.id===done.id&&t.files.length===2))
 const revert=await next.handle({op:'undo',id:done.id,i:1})
 await next.handle({op:'apply',ticket:revert.ticket})
 assert.equal(await get(extra),secondary)
 assert.notEqual(await get(main),original)
 const undo=await go('undo',{id:done.id,i:0})
 await go('apply',{ticket:undo.ticket})
 assert.equal(await get(main),original)
})
test('未勾选的参考文件也核对指纹，预演以后再变化则拒绝批量写入',async t=>{
 const {go,main,extra,original,choose,a,get}=await sample(t)
 const {ticket}=await choose([a.items[0]])
 await fs.appendFile(extra,'External change.')
 await assert.rejects(go('apply',{ticket}),/变化/)
 assert.equal(await get(main),original)
 assert.equal(await get(extra),secondary+'External change.')
 assert.ok((await go('history')).some(x=>x.status==='failed'))
})
test('第二个文件失败，先写的文件自动恢复且有失败记录',async t=>{
 const {main,extra,original,go,get,choose}=await sample(t,{write:async (src,text,verify)=>{
   if(src.name==='results.tex')throw Error('simulated failure')
   await replace(src,text,verify)
 }})
 const {ticket}=await choose()
 await assert.rejects(go('apply',{ticket}),/已恢复/)
 assert.equal(await get(main),original);assert.equal(await get(extra),secondary)
 assert.ok((await go('history')).some(r=>r.status==='reverted'))
})
test('恢复前出现新编辑必须保留，不通过历史覆盖',async t=>{
 const {main,get,go,choose}=await sample(t)
 const {ticket}=await choose()
 const done=await go('apply',{ticket})
 const undo=await go('undo',{id:done.id,i:0})
 await fs.appendFile(main,'\nNew changes')
 const before=await get(main)
 await assert.rejects(go('apply',{ticket:undo.ticket}),/变化/)
 assert.equal(await get(main),before)
 await assert.rejects(go('undo',{id:done.id,i:0}),/新修改/)
})
test('加密备份失败、主动取消、未保存仅预演，均不写入',async t=>{
 for(const opt of [{codec:{seal:()=>{throw Error()} }},{confirm:async()=>false},{buffer:async x=>({dirty:true,text:x.text})}]){
  const {get,go,choose,original,main}=await sample(t,opt)
  const {ticket}=await choose()
  if(opt.confirm)assert.ok((await go('apply',{ticket})).cancel)
  else await assert.rejects(go('apply',{ticket}))
  assert.equal(await get(main),original)
 }
})
test('拒绝意外中文稿、非 TeX 文件和损坏编码，不访问文稿声明的其他路径',async t=>{
 const {dir}=await sample(t)
 for(const file of ['chinese.tex','abc.Chinese.tex','comparison_zh.tex','config.json'])await assert.rejects(read(path.join(dir,file)),/英文 TeX/)
 const file=path.join(dir,'bad.tex')
 await fs.writeFile(file,Buffer.from([0xff,0xfe,0x80]))
 await assert.rejects(read(file),/UTF-8/)
})
test('显式实验名称、分组、验证折和随机种子可以区分相同数值',()=>{
 const text=['Accuracy on Dataset A in Group X at fold 1 with seed=7 was 94\\%.',
  'Accuracy on Dataset B in Group X at fold 1 with seed=7 was 94\\%.',
  'Accuracy on Dataset A in Group Y at fold 1 with seed=7 was 94\\%.',
  'Accuracy on Dataset A in Group X at fold 2 with seed=7 was 94\\%.',
  'Accuracy on Dataset A in Group X at fold 1 with seed=8 was 94\\%.',
  'Accuracy on Dataset A in Group X at fold 1 with seed=7 was 94\\%.'].join('\n')
 const p=L.match(ix(text),{focus:1,from:'94',to:'95',manual:true})
 assert.deepEqual(p.items.map(x=>x.line),[1,6])
 assert.equal(p.excluded,4)
})
test('作者选择同一行的第二个值时使用相应对象，旧数字仍在本行时不会串到第一项',()=>{
 const text=['We achieved 92\\% on FFHQ and 92\\% on MNIST.',
 'On FFHQ, accuracy was 92\\%.','On MNIST, accuracy was 92\\%.'].join('\n')
 const idx=ix(text)
 const opts=L.choices(idx,1)
 assert.equal(opts.length,2)
 assert.match(opts[1].label,/MNIST/)
 const p=L.match(idx,{focus:1,from:'92',to:'96',manual:true,at:opts[1].at})
 assert.deepEqual(p.items.map(x=>x.line),[1,3])
 assert.equal(p.items[0].at,opts[1].at)
})
test('多行公式、引用、路径和行内公式中的术语不会作为可写位置，预演保留真实上下文',()=>{
 const text=String.raw`Our Alpha compared with \(Alpha\) on $Alpha$.
See \cite{
Alpha
}.
\graphicspath{{figures/Alpha/}}
\includegraphics{
figures/Alpha.pdf}
Use \textbf{Alpha} on this line.`
 const idx=ix(text)
 const r=L.match(idx,{focus:1,from:'Alpha',to:'Beta',manual:true})
 assert.deepEqual(r.items.map(x=>x.line),[1,8])
 assert.match(r.items[0].after,/\$Alpha\$/)
})
test('统计术语可按同一指标缩小范围，等价换算和中英文界限不误报',()=>{
 for(const [zh,en] of [
  ['最多恢复 32 行。','We can recover up to 32 rows.'],
  ['准确率为 91%。','Accuracy was 0.91.'],
  ['不超过 75 毫秒。','No more than 0.075 seconds.'],
  ['在 FFHQ 和 MNIST 上分别为 92% 和 87%。','We obtained 87% on MNIST and 92% on FFHQ.']
 ])ok(zh,en)
 const idx=ix('The median latency was 4 s.\nThe mean latency was 5 s.\nThe mean accuracy was 93\\%.')
 const p=L.match(idx,{focus:1,from:'mean',to:'median',recent:true})
 assert.deepEqual(p.items.map(x=>x.line),[2])
})
test('只更新与本次修改有关的提示，新增统计限定丢失可提醒，旧差异与关闭模式不干预',()=>{
 const x={beforeNote:'时间为 5 秒。',note:'中位耗时为 5 秒。',beforeEn:'Time was 5 seconds.',en:'Latency was 5 seconds.'}
 assert.ok(s.audit(x).some(t=>t.id==='stat'))
 assert.deepEqual(s.audit({...x,mode:'off'}),[])
 assert.deepEqual(s.audit({...x,beforeNote:x.note,beforeEn:x.en}),[])
 const multi={note:'中位数提高到95%，未使用校验。',en:'The mean increased by 95\\%.'}
 assert.deepEqual(new Set(s.audit(multi).map(t=>t.id)),new Set(['stat','delta','neg']))
})
test('比较方法与目标方法分别匹配自己的行，避免联动相同数值的不同基线',()=>{
 const text=['OurModel raised recovery on FFHQ from 13\\% with a single table to 98\\%.',
 'Single exact recovery on FFHQ was 13\\%.',
 'OurModel recovery on FFHQ was 13\\%.',
 'OurModel recovery on FFHQ was 98\\%.'].join('\n')
 const a=ix(text),b=L.match(a,{focus:1,from:'13',to:'14',manual:true})
 assert.deepEqual(b.items.map(x=>x.line),[1,2])
 assert.deepEqual(L.match(a,{focus:1,from:'98',to:'99',manual:true}).items.map(x=>x.line),[1,4])
})
test('联动只在两侧都改过且原来对齐时更新双语基准，独立修订与其他手改词保持受保护',()=>{
 const text='We selected 8 images after deduplication.'
 const from=text.indexOf('after')
 const p={note:'抽取 8 张。',en:text}
 const ref={...p,authored:[{old:'',new:'after deduplication',from,to:text.length-1}]}
 const q={note:'抽取 16 张。',en:text.replace('8','16')}
 assert.equal(s.linked(ref,p,{...q,note:p.note}),ref)
 assert.equal(s.linked(ref,p,{...q,en:p.en}),ref)
 assert.equal(s.linked(ref,{...p,en:'Different.'},q),ref)
 const next=s.linked(ref,p,q)
 assert.equal(next.en,q.en)
 assert.equal(next.note,q.note)
 assert.equal(next.authored[0].from,from+1)
 assert.equal(s.linked(next,q,p).authored[0].from,from)
})
test('更改文件范围使旧预演失效，写入前即使在确认框期间也会复查',async t=>{
 const {go,choose,get,extra,main,original,run}=await sample(t)
 const {ticket}=await choose()
 await go('remove',{i:1})
 await assert.rejects(go('apply',{ticket}),/预演|核对/)
 await go('add')
 const q2=await go('query',q)
 run.opts.confirm=async()=>{await fs.appendFile(extra,'author changes\n');return true}
 const p=await go('stage',{selected:[q2.items[0].id]})
 await assert.rejects(go('apply',{ticket:p.ticket}),/变化/)
 assert.equal(await get(main),original)
 assert.equal(await get(extra),secondary+'author changes\n')
})
test('新联动失败时，对已经出现第三方编辑的文件只做日志提示',async t=>{
 let calls=0,file
 const write=async(src,text,guard)=>{
  if(!calls++){file=src.file;return replace(src,text,guard)}
  await fs.appendFile(file,'\nNew author note')
  throw Error('simulated')
 }
 const {go,choose,get,extra,main}=await sample(t,{write})
 const {ticket}=await choose()
 await assert.rejects(go('apply',{ticket}),/未强制覆盖/)
 assert.match(await get(main),/New author note$/)
 assert.equal(await get(extra),secondary)
 assert.ok((await go('history')).some(x=>x.status==='partial'))
})
