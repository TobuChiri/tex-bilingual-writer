'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {archive,storage}=require('../context')
const merge=require('../merge.cjs')
const {buildPrompt}=require('../codex')
const {plan}=require('../sentences')
const {issues}=require('../integration')
const base={note:'我们抽取 24 张图像。',en:'We selected 24 images.'}
const english={...base,en:'After the quality checks, we selected 24 images.'}
const pair={...english,note:'我们抽取 36 张图像。'}
const doc={uri:{toString:()=>'file:///private/main.tex'}}
function local(){
 const storage=new Map()
 return {get:(k,d)=>storage.get(k)??d,update:async(k,v)=>storage.set(k,structuredClone(v))}
}
function files(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tbw-record-test-'))
 t.after(()=>{if(path.dirname(folder)===path.resolve(os.tmpdir())&&/^tbw-record-test-[a-z0-9]{6}$/i.test(path.basename(folder)))fs.rmSync(folder,{recursive:true,force:true})})
 const keys=new Map()
 return {folder,ctx:{storageUri:{scheme:'file',fsPath:folder},secrets:{get:async k=>keys.get(k),store:async(k,v)=>keys.set(k,v)}}}
}
test('先英文、重启、再中文，保留最早的双语基准和最近作者用词',async()=>{
 const st=local(),a=archive(st)
 await a.saved(doc,[base],[english])
 const b=archive(st)
 await b.saved(doc,[english],[pair])
 assert.equal(b.base(doc,0,pair).en,base.en)
 assert.equal(b.base(doc,0,pair).note,base.note)
 const next={...pair,en:pair.en.replace('quality','manual quality')}
 await b.saved(doc,[pair],[next])
 assert.equal(archive(st).base(doc,0,next).en,base.en)
 assert.equal(archive(st).lookup(doc,0,english.en),undefined)
})
test('同一次保存、反向顺序、不同文稿和行号重排',async()=>{
 for(const mode of ['combined','reverse']){
  const a=archive(local())
  const zh={...base,note:pair.note}
  if(mode==='reverse')await a.saved(doc,[base],[zh])
  await a.saved(doc,[mode==='reverse'?zh:base],[pair])
  assert.equal(a.base(doc,0,pair).note,base.note)
  assert.equal(a.base(doc,0,pair).en,base.en)
  assert.equal(a.lookup({uri:{toString:()=>'file:///other/main.tex'}},0,pair.en),undefined)
  await a.saved(doc,[pair],[{note:'第一段',en:'Other.'},pair])
  assert.equal(a.base(doc,1,pair).en,base.en)
  assert.equal(a.lookup(doc,0,pair.en),undefined)
 }
})
test('手改后的整段重译、完整指令、单一请求和落盘前拦截',()=>{
 const a=merge.analyze(base,pair)
 const item={merge:a,...pair,previous:base.note,englishOnly:true,rewriteParagraph:true,zh:base.note,validationMode:'review'}
 const units=plan([item]).units
 const prompt=buildPrompt(units)
 const sent=JSON.parse(prompt.split('\n').at(-1)).items[0]
 assert.equal(sent.mode,'merge')
 assert.equal(sent.E0,base.en)
 assert.equal(sent.previous,base.note)
 assert.equal(sent.note,pair.note)
 assert.equal(sent.en,pair.en)
 assert.ok(sent.keep.some(s=>s.includes('quality checks')))
 assert.ok(issues({...item,nextEn:'We selected 36 images.'}).length)
 assert.equal(issues({...item,nextEn:pair.en.replace('24','36')}).length,0)
})
test('确认、再次修改、撤销合并都保留正确的对应关系',async()=>{
 const st=local(),a=archive(st),analysis=merge.analyze(base,pair)
 const nextEn=pair.en.replace('24','36'),p={note:pair.note,en:nextEn}
 await a.accepted(doc,[{...pair,merge:analysis,index:0,previous:base.note,nextEn}])
 const b=archive(st),last=b.lookup(doc,0,nextEn)
 assert.equal(last.authored.length,1)
 assert.equal(last.rollback.en,pair.en)
 assert.equal(b.base(doc,0,p).en,nextEn)
 await b.accepted(doc,[{...p,rollback:last.rollback,index:0,confirmPair:true,nextEn:pair.en}])
 assert.equal(b.base(doc,0,pair).en,base.en)
 assert.equal(b.base(doc,0,pair).note,base.note)
})
test('只简写中文时保留条件，无需模型；混合数值修改不能漏掉',async()=>{
 const ref={...base,note:base.note.replace('抽取','随机抽取'),en:base.en.replace('selected','randomly selected')}
 const a=merge.analyze(ref,{...ref,note:base.note},{'omit-sampling':'keep'})
 assert.equal(merge.keepOnly(a),true)
 const b=merge.analyze(ref,{...ref,note:pair.note},{'omit-sampling':'keep'})
 assert.equal(merge.keepOnly(b),false)
 assert.equal(merge.approved(a,ref.en).authored[0].new,'randomly')
})
test('加密记录可跨重启读回，旧记录平滑迁移，失败绝不覆盖',async t=>{
 const {folder,ctx}=files(t),file=path.join(folder,'record.json')
 const payload=[[0,{note:base.note,original:english.en}]]
 fs.writeFileSync(file,JSON.stringify(payload))
 const st=await storage(ctx)
 assert.deepEqual(st.get('record'),payload)
 await st.update('record',payload)
 const raw=fs.readFileSync(file,'utf8')
 assert.ok(!raw.includes(base.note)&&!raw.includes(english.en))
 assert.deepEqual((await storage(ctx)).get('record'),payload)
 const noKey=files(t).ctx
 let warnings=0
 const other=await storage({...ctx,secrets:noKey.secrets},()=>warnings++)
 assert.deepEqual(other.get('record'),[])
 assert.equal(warnings,1)
 await other.update('record',[])
 assert.equal(fs.readFileSync(file,'utf8'),raw)
 const missing=await storage({...ctx,secrets:{}},()=>warnings++)
 await missing.update('record',payload)
 assert.equal(warnings,2)
 assert.equal(fs.readFileSync(file,'utf8'),raw)
})
test('导入基准跨重启保留确认过的句子范围，改过英文后清除范围',async()=>{
 const st=local(),a=archive(st),window={left:0,right:0,zhCount:1,start:0,end:1}
 await a.importRows(doc,[base],[{...base,window}])
 const b=archive(st)
 assert.deepEqual(b.base(doc,0,base).window,window)
 const changed={...base,note:pair.note}
 await b.saved(doc,[base],[changed])
 assert.deepEqual(b.base(doc,0,changed).window,window)
 await b.saved(doc,[changed],[pair])
 assert.equal(b.base(doc,0,pair).window,undefined)
})
test('共用的英文分句不能按整句删除，确认过的范围可继续复用',async()=>{
 const api=require('../ranges')
 const b={englishOnly:true,previous:'我们训练一个模型，也保存文件。验证集保持不变。之后开始测试。',note:'验证集保持不变。之后开始测试。',en:'We trained a model. We saved the file, but the validation set remained unchanged. Testing began later.'}
 await api.prepare([b])
 assert.equal(b.editWindow.kind,'shared')
 assert.equal(require('../delta').operation(b),undefined)
 assert.throws(()=>api.outside(b,'Testing began later.'),/共用/)
 assert.doesNotThrow(()=>api.outside(b,'The validation set remained unchanged. Testing began later.'))
 const item={...b,previous:'训练模型。验证不变。之后测试。',note:'使用新模型。验证不变。之后测试。',priorWindow:{left:0,right:2,start:0,end:1,zhCount:3}}
 await api.prepare([item])
 assert.deepEqual([item.editWindow.kind,item.editWindow.end],['saved',1])
})
test('plugin opens its own GitHub releases only after confirmation',async()=>{
 const privacy=require('../studio/privacy.cjs')
 const url='https://github.com/TobuChiri/tex-bilingual-writer/releases'
 const vault={client:'plugin',root:fs.mkdtempSync(path.join(os.tmpdir(),'writer-release-'))}
 const opened=[]
 const ctx={confirm:async()=>false,openReleases:async value=>opened.push(value)}
 const request={op:'release',endpoint:'https://example.invalid'}
 assert.equal((await privacy.execute(vault,ctx,{op:'status'})).endpoint,url)
 assert.equal((await privacy.execute(vault,ctx,request)).cancel,true)
 assert.deepEqual(opened,[])
 ctx.confirm=async(_,detail)=>detail.startsWith(url+'\n')
 assert.equal((await privacy.execute(vault,ctx,request)).openedBrowser,true)
 assert.deepEqual(opened,[url])
})
