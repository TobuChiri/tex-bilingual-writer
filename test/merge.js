'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const m=require('../merge.cjs')
const three=require('../threeway.cjs')
const ref={note:'我们随机抽取 24 张图像。所有图像均以 PNG 格式保存。',en:'We randomly selected 24 images from the dataset. All images were saved in PNG format.'}
const note='我们从每类随机抽取 32 张图像。所有图像均以 PNG 格式保存。'
const en='After removing duplicates, we randomly selected 24 images from the validation set. All images were saved in lossless PNG format.'
const safe=en.replace('24 images','32 images per class')
const draft={note,en}
const invalid=(a,s)=>assert.throws(()=>m.approved(a,s))
test('手改与中文修订落在同一句，保留手改并确认新的数字和范围',()=>{
  const a=m.analyze(ref,draft)
  assert.equal(a.pending.length,0)
  assert.deepEqual(m.policy(a).keep,['After removing duplicates, we','validation set','lossless'])
  assert.equal(m.approved(a,safe).authored.length,3)
  for(const hit of a.pins)assert.equal(en.slice(hit.from,hit.to),hit.new)
  for(const fact of a.facts.E1)assert.equal(en.slice(fact.from,fact.to),fact.text)
  for(const t of ['dedup','validation','lossless'])assert.ok(a.facts.E1.some(e=>e.id===t&&e.added))
  assert.ok(a.facts.C1.some(e=>e.id==='each'&&e.added))
  for(const token of ['After removing duplicates, ','validation set','lossless '])invalid(a,safe.replace(token,''))
  invalid(a,safe.replace('All images','The images'))
})
test('模型仅改范围、泛称每类都有参与或把总量和每类同时写入时不能算完成',()=>{
  const a=m.analyze(ref,draft)
  invalid(a,en.replace('set.','set per class.'))
  invalid(a,en.replace('24','32').replace('set.','set, with each category sampled.'))
  invalid(a,en.replace('24','32'))
  assert.equal(m.guard(a,safe).length,0)
  assert.equal(m.guard(a,safe.replace('per class from','from each class in')).length,0)
  assert.equal(m.guard(a,safe.replace('32 images per class','32 images per class in total')).length>0,true)
})
test('同段两轮连续修订，保存后重开仍保护未写在中文里的三个条件',()=>{
  const first=m.approved(m.analyze(ref,draft),safe)
  const next={note:note.replace('32','48'),en:safe}
  const a=m.analyze(JSON.parse(JSON.stringify(first)),next)
  assert.equal(a.pins.length,3)
  assert.equal(a.pins.every(t=>t.carried),true)
  invalid(a,safe.replace('32','48').replace('lossless ',''))
  const done=m.approved(a,safe.replace('32','48'))
  assert.equal(done.authored.length,3)
  done.authored.forEach(t=>assert.equal(done.en.slice(t.from,t.to),t.new))
})
test('英文主动删除后不允许回填，也不能顺带丢掉旧的数据集或新增定语',()=>{
  const p={note:ref.note.replace('24 张图像','36 张自然图像'),en:ref.en.replace('randomly ','')}
  const a=m.analyze(ref,p)
  const ok=p.en.replace('24 images','36 natural images')
  assert.ok(m.policy(a).doNotRestore.includes('randomly'))
  invalid(a,ok.replace('We ','We randomly '))
  invalid(a,ok.replace(' from the dataset',''))
  invalid(a,ok.replace('natural ',''))
  const first=m.approved(a,ok)
  invalid(m.analyze(first,{note:p.note.replace('36','48'),en:ok}),ok.replace('36','48').replace('We ','We randomly '))
})
test('总量与每类冲突，分别按英文和按中文处理，只解锁争议部分',()=>{
  const p={note,en:en.replace('24 images','24 images in total')}
  const a=m.analyze(ref,p)
  assert.deepEqual(a.pending.map(q=>q.id),['change-scope'])
  invalid(a,safe)
  const b=m.analyze(ref,p,{'change-scope':'zh'})
  assert.equal(m.approved(b,safe).decisions[0].action,'按中文改写')
  invalid(b,safe.replace('lossless ',''))
  const c=m.analyze(ref,p,{'change-scope':'keep'})
  assert.equal(m.approved(c,p.en.replace('24','32')).decisions[0].action,'保留英文补充')
  invalid(c,safe)
})
test('省略随机并非删除指令，允许明确保留或删除；撤回后恢复待定',()=>{
  const p={note:note.replace('随机',''),en}
  const a=m.analyze(ref,p),keep=m.analyze(ref,p,{'omit-sampling':'keep'}),drop=m.analyze(ref,p,{'omit-sampling':'zh'})
  assert.equal(a.pending[0].omit,true)
  invalid(a,safe)
  invalid(keep,safe.replace('randomly ',''))
  invalid(drop,safe)
  assert.equal(m.approved(keep,safe).decisions[0].action,'只简写中文')
  assert.equal(m.approved(drop,safe.replace('randomly ','')).decisions[0].action,'同步删除此条件')
  assert.ok(m.analyze(ref,p,{}).pending.length)
})
test('双方独立改同一个数字要决议，双方相同则不重复询问',()=>{
  const p={note:ref.note.replace('24','56'),en:ref.en.replace('24','40')}
  const a=m.analyze(ref,p)
  assert.equal(a.pending[0].id,'number-0')
  invalid(a,p.en)
  assert.equal(m.approved(m.analyze(ref,p,{'number-0':'zh'}),p.en.replace('40','56')).en.includes('56'),true)
  assert.equal(m.approved(m.analyze(ref,p,{'number-0':'keep'}),p.en).en,p.en)
  assert.equal(m.analyze(ref,{...p,en:p.en.replace('40','56')}).pending.length,0)
})
test('明确保留英文数值时只记录决定；同时新增的中文抽样范围仍要处理',()=>{
  const p={note:ref.note.replace('24','44'),en:en.replace('24','29')}
  const opt={'number-0':'keep'}
  const a=m.analyze(ref,p,opt)
  assert.equal(m.keepOnly(a),true)
  assert.equal(m.approved(a,p.en).decisions[0].action,'保留英文补充')
  invalid(a,p.en.replace('29','44'))
  const more=m.analyze(ref,{...p,note:note.replace('32','44')},opt)
  assert.equal(m.keepOnly(more),false)
  invalid(more,p.en)
  invalid(more,safe.replace('32','44'))
  assert.equal(m.guard(more,safe.replace('32','29')).length,0)
  const newTerm=m.analyze(ref,{...p,note:p.note.replace('44 张图像','44 张独立的图像')},opt)
  assert.equal(m.keepOnly(newTerm),false)
})
test('已删除的随机条件跨轮保留，第二轮也不应以 at random 的形式补回',()=>{
  const p={note:ref.note.replace('24','36'),en:ref.en.replace('randomly ','')}
  const out=p.en.replace('24','36')
  const prior=m.approved(m.analyze(ref,p),out)
  const again={note:p.note.replace('36','48'),en:out}
  const a=m.analyze(prior,again)
  const ok=out.replace('36','48')
  assert.ok(m.policy(a).doNotRestore.includes('randomly'))
  invalid(a,ok.replace('from the','at random from the'))
  invalid(a,ok.replace('We ','We randomly '))
  assert.equal(m.guard(a,ok).length,0)
})
test('术语替换、删除、任意英文插入与明确放行单处',()=>{
  const p={note:ref.note.replace('24','30'),en:ref.en.replace('selected','sampled').replace('PNG format','PNG format using ArchiveTool')}
  const a=m.analyze(ref,p),safe=p.en.replace('24','30')
  assert.equal(m.approved(a,safe).en,safe)
  const rewrite=safe.replace('sampled','selected')
  invalid(a,rewrite)
  const key=a.pins.find(x=>x.new==='sampled').id
  const allow=m.analyze(ref,p,{[key]:'zh'})
  assert.equal(m.approved(allow,rewrite).en,rewrite)
  invalid(allow,rewrite.replace(' using ArchiveTool',''))
})
test('冲突选择不释放同次新增的相邻英文条件',()=>{
  const p={note,en:ref.en.replace('24 images','24 images in total after removing duplicates')}
  const a=m.analyze(ref,p,{'change-scope':'zh'})
  const result=p.en.replace('24 images in total','32 images per class')
  assert.equal(m.guard(a,result).length,0)
  invalid(a,result.replace(' after removing duplicates',''))
})
test('同义的跨语言事实只作定位，证据覆盖数据集、单位、统计、比较、否定和条件',()=>{
 const s='When applied to FFHQ, mean accuracy was not lower than 95% compared with Base. AUC increased by 0.1.'
 const facts=m.evidence(s,'E1')
 for(const key of ['dataset','unit','stat','metric','compare','negation','condition','delta'])assert.ok(facts.some(f=>f.group===key),key)
 assert.equal(m.evidence('平均准确率提高到 95%。','C1').some(t=>t.id==='to'),true)
})
test('跨行双向文件合并，UTF-8 BOM、CRLF、末尾无换行和未触及内容不变',()=>{
 const base='\ufeffintro\r\n% 原文\r\nEnglish 1.\r\nSecond.\r\nend'
 const a=base.replace('% 原文','% 修订'),b=base.replace('English 1','Edited English')
 const plan=three.plan(base,a,b)
 assert.equal(plan.conflicts,0)
 assert.equal(three.resolve(plan),a.replace('English 1','Edited English'))
 assert.equal(three.resolve(three.plan(base,b,b)),b)
})
test('文件同一行冲突、同位置插入与重叠删除必须人工选择，双方不变时原样',()=>{
 for(const [base,a,b] of [['A\nB\nC\n','A\nx\nC\n','A\ny\nC\n'],['A\n','Z\nA\n','Q\nA\n'],['A\nB\nC\n','A\n','A\nx\nC\n']]){
  const p=three.plan(base,a,b)
  assert.equal(p.conflicts,1)
  assert.throws(()=>three.resolve(p),/尚未决定/)
  assert.equal(three.resolve(p,{1:'mine'}),a)
  assert.equal(three.resolve(p,{1:'disk'}),b)
  assert.equal(three.resolve(three.plan(base,base,base)),base)
 }
})
test('三方文件合并在两处不同冲突上可做不同决定',()=>{
 const p=three.plan('A\nB\nC\nD\n','x\nB\ny\nD\n','z\nB\nq\nD\n')
 assert.equal(p.conflicts,2)
 assert.equal(three.resolve(p,{1:'mine',2:'disk'}),'x\nB\nq\nD\n')
})
