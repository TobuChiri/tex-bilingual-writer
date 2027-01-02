'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {parse,pair,validate,signature}=require('../core')
// Method names provided by an author remain protected without shipping any manuscript terminology.
assert.notEqual(signature('We use AlderSample.', ['AlderSample']),signature('We use a sampler.', ['AlderSample']))
assert.equal(signature('We use AlderSample.'),signature('We use a sampler.'))
const {configure,html,changes}=require('../setup')
const {buildPrompt}=require('../codex')
const {literal}=require('../delta')
const api=require('../api')
const read=n=>fs.readFileSync(path.join(__dirname,'..','example',n+'.tex'),'utf8')
const main=read('main'),cn=read('chinese')
const blocks=pair(main,cn,'main.tex',parse(main))
assert.equal(blocks.length,6)
const b={...blocks[2],englishOnly:true,validationMode:'review'}
const item={...b,previous:b.note,note:b.note.replace('12','14')}
assert.equal(literal(item),'We checked 14 images. Each image passed the check.')
const prompt=buildPrompt([{...item,rewriteParagraph:true}])
assert.equal(JSON.parse(prompt.split('\n').at(-1)).items[0].mode,'retranslateParagraph')
assert.throws(()=>validate(item,{en:'\\input{unsafe}',zh:''}))
assert.equal(validate({...b,en:'We saved 10%.'},{en:'We saved 10\\%.',zh:''}).nextEn,'We saved 10\\%.')
assert.equal(validate({...b,en:'\\item Read.'},{en:'Read again.',zh:''}).nextEn,'\\item Read again.')
async function run(){
 const memory=new Map(),writes={}
 const store={get:k=>memory.get(k),store:(k,v)=>memory.set(k,v)}
 const fake=require('node:crypto').randomUUID()
 const base={source:'secret',url:'https://example.org/v1/chat/completions',type:'check',model:'example',effort:'default',password:fake}
 const save=x=>configure(x,store,()=>{},(k,v)=>{writes[k]=v})
 assert.throws(()=>changes({...base,url:'http://example.org'}))
 assert.throws(()=>changes({...base,url:'https://example.org/?key=x'}))
 assert.equal(changes({...base,source:'dsh'}).apiBaseUrl,api.official)
 await save(base)
 assert.equal(memory.size,0)
 await save({...base,type:'save'})
 assert.equal(writes.apiBaseUrl,'https://example.org/v1')
 assert(!JSON.stringify(writes).includes(fake))
 assert.equal(memory.get(api.secretId(writes.apiBaseUrl)),fake)
 await save({...base,password:''})
 await assert.rejects(save({...base,password:'',url:'https://example.net/v1'}))
 await save({source:'codex',type:'save',model:'',effort:'low'})
 assert.equal(writes.provider,'codex')
 const content=html('nonce123')
 assert(content.includes('type="password"'))
 assert(!content.includes(fake))
 const els={},messages=[]
 const element=id=>els[id]??={value:'',replaceChildren(){}}
 let message
 vm.runInNewContext(content.match(/<script nonce="nonce123">([\s\S]+?)<\/script>/)[1],{
  document:{getElementById:element},window:{addEventListener:(_,fn)=>message=fn},
  acquireVsCodeApi:()=>({postMessage:m=>messages.push(m)}),Option:class{}
 })
 assert.equal(messages[0].type,'ready')
 message({data:{info:{...base,preset:api.official,models:['example'],cliLevels:['low'],apiLevels:['default']}}})
 assert.equal(els.password.value,'')
 els.password.value=fake
 els.save.onclick()
 assert.equal(els.password.value,'')
 assert.equal(messages[1].password,fake)
 els.source.value='codex'
 els.source.onchange()
 assert(els.secret.hidden&&els.server.hidden)
 console.log('PASS: local edits, full translation, examples, validation, provider form and secret isolation')
}
run().catch(e=>{console.error(e);process.exitCode=1})
