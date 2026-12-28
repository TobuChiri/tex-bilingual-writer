'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs/promises')
const {inflateRawSync}=require('node:zlib')
const {safeName,recorded,matchesPattern,clean,collect,report,zip,sensitive,install,compareHtml}=require('../submission')

async function test(){
 const root=await fs.mkdtemp(path.join(__dirname,'tw-test-'))
 try{
  for(const name of ['../main.tex','./../secrets.tex','foo/.env','C:/secret.tex','fig\\..\\f.pdf','/home/secret.pdf','x:whatever.tex','.git/secret.tex','backup/old.tex','nul.tex','x.exe','a. /a.tex','../sample.png','./.vscode/settings.json'])
   assert.throws(()=>safeName(name),name)
  assert.equal(safeName('./figures/图 1.pdf'),'figures/图 1.pdf')
  assert.deepEqual([...recorded('INPUT ../m.tex\nINPUT main.tex\nINPUT ./figures/m.png\nINPUT main.log',root)],['main.tex','figures/m.png'])
  assert(matchesPattern('figures/#1_a.png','figures/plot_a.png'))
  assert(!matchesPattern('figures/#1_a.png','figures/old/sub_a.png'))
  assert.equal(clean('% 中文对照\n% 不进入源码\n61.7\\% text%inline\n \\\\%end'),'%\n%\n61.7\\% text%\n \\\\%')
  for(const line of ['api_key = xxx','C:\\Users\\a\\f.tex','\\input{/home/me/file.tex}','access_token: 123','Bearer '+'x'.repeat(15)])assert(sensitive(line),line)
  assert(!sensitive('Smith. https://example.test/a'))
  const source=[
   '\\documentclass{article}','% 中文对照','% 此处不输出',
   '\\newcommand{\\pic}[1]{\\includegraphics{fig/#1.png}}',
   '\\input{part}','\\bibliography{refs}','\\pic{plot}','\\label{fig:missing}','% TODO'
  ].join('\n')
  await fs.mkdir(path.join(root,'fig'))
  const write=(name,text)=>fs.writeFile(path.join(root,name),text)
  for(const [k,body] of Object.entries({'main.tex':source,'part.tex':'Part','refs.bib':'@article{}','fig/plot.png':'abc','unused.tex':'no','.env':'never'}))
   await write(k,body)
  const bundle=await collect(root,'main.tex','INPUT ./fig/plot.png\nINPUT ../extra.png\nINPUT ./unused.tex\nINPUT .env')
  assert.deepEqual([...bundle.data.keys()].sort(),['fig/plot.png','main.tex','part.tex','refs.bib'])
  assert.equal(bundle.issues.length,0)
  assert(!bundle.data.get('main.tex').toString().includes('中文'))
  const issues=report(bundle,'Overfull \\hbox (4pt too wide)',{author:'Test',pages:7},6,1).join('\n')
  for(const k of ['6 页','Overfull','作者','待办','fig:missing'])assert(issues.includes(k))
  assert.equal((await fs.readFile(path.join(root,'main.tex'),'utf8')),source)
  const archive=await zip(bundle.data)
  let offset=0
  for(const [k,b] of bundle.data){
   assert.equal(archive.readUInt32LE(offset),0x04034b50)
   const size=archive.readUInt32LE(offset+18),method=archive.readUInt16LE(offset+8),len=archive.readUInt16LE(offset+26)
   assert.equal(archive.toString('utf8',offset+30,offset+30+len),k)
   offset+=30+len
   const buf=archive.subarray(offset,offset+size)
   assert.deepEqual(method===8?inflateRawSync(buf):buf,b)
   offset+=size
  }
  assert.equal(archive.readUInt32LE(offset),0x02014b50)
  assert.equal(archive.readUInt32LE(archive.length-22),0x06054b50)
  const library='\uFEFF'+[
   '@comment{private review text}',
   '% working note',
   '@article{alpha, title = {A}, note = {Published version}}',
   '@inproceedings(beta, title = {B}, keywords = "Example")',
   '@book{extra, title = {C}}'
  ].join('\r\n')
  await write('refs.bib',library)
  const audit=()=>collect(root,'main.tex','INPUT ./fig/plot.png')
  await write('part.tex','\\citep[see][p. 3]{alpha, beta}% \\cite{extra}')
  const checked=await audit()
  assert.equal(checked.issues.length,0)
  const warnings=report(checked,'build ok').join('\n')
  for(const field of ['@comment','% 注释','note','keywords','1 项未发现直接引用'])assert(warnings.includes(field),field)
  assert(!warnings.includes('private review text'))
  assert.equal(checked.data.get('refs.bib').toString(),library)
  assert.equal(await fs.readFile(path.join(root,'refs.bib'),'utf8'),library)
  await write('part.tex','\\nocite{*}')
  assert(!(await audit()).bibWarnings.some(w=>w.includes('未发现直接引用')))
  await write('refs.bib','@book{manual, TITLE={OK}, FiLe={attachment.pdf}, owner="private name",\n annote={confidential}}')
  const blocked=(await audit()).issues.join('\n')
  for(const field of ['file','owner','annote'])assert(blocked.includes(field))
  assert(!blocked.includes('private name')&&!blocked.includes('attachment.pdf')&&!blocked.includes('confidential'))
  await write('part.tex','\\input{../secret}')
  await assert.rejects(()=>collect(root,'main.tex'))
  await write('part.tex','password=abc')
  assert((await collect(root,'main.tex')).issues.some(x=>x.includes('密钥')))
  const commands={}
  const d=install({v:{window:{}},register:(k,f)=>{commands[k]=f}})
  assert.deepEqual(Object.keys(commands).sort(),['packagePaper','pdfCompare','preflight'])
  d.dispose()
  const html=compareHtml()
  assert(html.includes("default-src 'none'"))
  new Function(html.match(/<script[^>]*>([\s\S]*)<\/script>/)[1])
  console.log('PASS: local submission allowlist, sanitized dependencies, checks, ZIP, PDF comparison script')
 }finally{
  if(path.dirname(root)===__dirname&&path.basename(root).startsWith('tw-test-'))
   await fs.rm(root,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
