'use strict'
const {execFile}=require('node:child_process')
const {createHash}=require('node:crypto')
const {split,parse}=require('./core')
const cache=new Map()
const input=/^[ \t]*\\input\s*\{(?:\.\/)?comparison(?:\.tex)?\}/gm
const needsComparison=text=>new RegExp(input.source,'m').test(text)
const clean=text=>text.replace(/^\uFEFF/,'').replace(/^[ \t]*%[^\n]*/gm,'')

// TeXcount reads only stdin, with no shell or automatic include traversal.
// Hash the full document because an edit can affect TeX parsing downstream.
function measure(source,signal){
 const key=createHash('sha256').update(source).digest('hex')
 if(cache.has(key))return Promise.resolve(cache.get(key))
 return new Promise((resolve,reject)=>{
  const proc=execFile('texcount',['-utf8','-sum=1,1,1','-sub=none',
   '-template=TOTAL={SUM}\\n{SUB?{TITLE}={SUM}\\n?SUB}','-'],
   {windowsHide:true,cwd:__dirname,timeout:5000,signal,env:{...process.env,LC_ALL:'C'}},
   (err,stdout)=>{
    if(err)return reject(err)
    const num=stdout.match(/^TOTAL=(\d+)\s*$/m)
    if(!num)return reject(Error('TeXcount 输出无法识别'))
    const result={total:Number(num[1]),segments:new Map()}
    for(const m of stdout.matchAll(/^TEXBIL(\d+)=(\d+)\s*$/gm))
     result.segments.set(Number(m[1]),Number(m[2]))
    if(cache.size>=24)cache.delete(cache.keys().next().value)
    cache.set(key,result)
    resolve(result)
   })
  proc.stdin.on('error',reject)
  proc.stdin.end(source,'utf8')
 })
}
async function count(text,signal){
 return (await measure(clean(text),signal)).total
}
function documentText(files){
 const main=files['main.tex']??Object.values(files)[0]
 if(!main)throw Error('缺少英文主稿')
 if(needsComparison(main)&&!files['comparison.tex'])throw Error('缺少 comparison.tex')
 return main.replace(input,()=>'\n'+files['comparison.tex']+'\n')
}
function render({before,after},label='英文总词数'){
 const n=x=>x.toLocaleString('en-US'),delta=after-before
 return label+' '+n(before)+' → '+n(after)+'（'+(delta>0?'+':'')+n(delta)+'）'
}
function paragraphText({before,after}){
 const n=x=>x.toLocaleString('en-US'),change=after-before
 return '改前 '+n(before)+' 词 → 改后 '+n(after)+' 词（'+(change>0?'+':'')+n(change)+'）'
}
async function compare(files,file,items,signal){
 if(file==='comparison.tex'&&!needsComparison(files['main.tex']))throw Error('主稿未引用 comparison.tex')
 const cleaned=Object.fromEntries(Object.entries(files).map(([name,text])=>[name,clean(text)]))
 const lines=split(cleaned[file])
 // Insert boundaries in the private stdin copy only. Subcounts inherit the
 // surrounding TeX state, so table cells, captions and formulas use the
 // exact same rules as the full manuscript. No extra process per paragraph.
 function snapshot(next){
  const draft=lines.slice()
  for(const row of items){
   if(lines[row.line]!==row.en)throw Error('段落内容已变动')
   draft[row.line]='%TC:break TEXBIL'+row.line+'\n'+(next?row.nextEn:row.en)+'\n%TC:break rest'
  }
  // TeXcount hides a lone subcount. One inline formula creates a zero-word
  // group even for a document consisting of just the edited paragraph.
  return '$0$\n%TC:break rest\n'+documentText({...cleaned,[file]:draft.join('\n')})
 }
 const [a,b]=await Promise.all([measure(snapshot(false),signal),measure(snapshot(true),signal)])
 // TeXcount omits empty sections, including ignored table bodies.
 const paragraphs=items.map(({line})=>({line,before:a.segments.get(line)??0,after:b.segments.get(line)??0}))
 return {before:a.total,after:b.total,paragraphs}
}

// Mark all translation groups in the active file at once. Chinese notes belong
// to the corresponding English group, including on the standalone marker line.
async function live(files,file,signal){
 if(file==='comparison.tex'&&!needsComparison(files['main.tex']))throw Error('主稿未引用 comparison.tex')
 const cleaned=Object.fromEntries(Object.entries(files).map(([k,text])=>[k,clean(text)]))
 const source=split(files[file]),draft=split(cleaned[file])
 const pairs=new Map(parse(files[file]).map(b=>[b.line,b]))
 const ranges=[]
 const prose=s=>/^[\s]*[A-Za-z0-9('"“‘]/.test(s)&&!s.includes('&')&&!/\\\\\s*$/.test(s)
 for(let i=0;i<source.length;i++){
  const pair=pairs.get(i)
  if(!pair&&!prose(source[i]))continue
  const start=pair?.start??i,line=i
  if(prose(source[i]))while(i+1<source.length&&!pairs.has(i+1)&&prose(source[i+1]))i++
  draft[line]='%TC:break TEXBIL'+line+'\n'+draft[line]
  draft[i]+='\n%TC:break rest'
  ranges.push({start,line,end:i})
 }
 const result=await measure('$0$\n%TC:break rest\n'+documentText({...cleaned,[file]:draft.join('\n')}),signal)
 const byLine=new Map()
 for(const r of ranges){
  r.words=result.segments.get(r.line)??0
  r.text=source.slice(r.line,r.end+1).join('\n')
  for(let i=r.start;i<=r.end;i++)byLine.set(i,r.words)
 }
 return {total:result.total,byLine,ranges}
}
module.exports={paragraphText,live,compare,render,needsComparison,count}
