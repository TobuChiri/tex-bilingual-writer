'use strict'
// File merge is intentionally independent of language/model decisions.
// Keep original line endings, BOM and the absence of a final newline intact.
function lines(text){
 if(typeof text!=='string'||text.length>4194304||text.includes('\0'))throw Error('仅支持 4 MiB 以内的普通 UTF-8 文本。')
 const result=text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g)||[]
 if(result.length>90000)throw Error('文件行数过多，请先另存副本。')
 return result
}
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
function diff(a,b,side){
 let i=0,j=0,m=a.length,n=b.length
 while(i<m&&j<n&&a[i]===b[j]){i++;j++}
 while(i<m&&j<n&&a[m-1]===b[n-1]){m--;n--}
 const edits=[]
 function emit(x,y,split=true){
  if(x===i&&y===j)return
  if(split&&x-i===y-j&&x-i<10000){
    for(let k=0;k<x-i;k++)if(a[i+k]!==b[j+k])edits.push({from:i+k,to:i+k+1,value:[b[j+k]],side})
  }else edits.push({from:i,to:x,value:b.slice(j,y),side})
  i=x;j=y
 }
 const w=n-j+1,h=m-i+1
 if(w*h>1800000||w===1||h===1){emit(m,n,false);return edits}
 const table=new Uint32Array(w*h)
 const left=i,top=j,at=(x,y)=>(x-left)*w+y-top
 for(let x=m-1;x>=i;x--)for(let y=n-1;y>=j;y--){
  table[at(x,y)]=a[x]===b[y]?table[at(x+1,y+1)]+1:Math.max(table[at(x+1,y)],table[at(x,y+1)])
 }
 let x=i,y=j
 while(x<m&&y<n){
  if(a[x]===b[y]){emit(x,y);i=++x;j=++y}
  else if(table[at(x+1,y)]>=table[at(x,y+1)])x++
  else y++
 }
 emit(m,n)
 return edits
}
function plan(baseText,mineText,diskText){
 const base=lines(baseText),mine=lines(mineText),disk=lines(diskText)
 const edits=diff(base,mine,'mine').concat(diff(base,disk,'disk')).sort((a,b)=>a.from-b.from||a.to-b.to)
 const chunks=[]
 let head=0,auto=0,conflicts=0
 for(let i=0;i<edits.length;){
  const first=edits[i++],list=[first],from=first.from
  let to=first.to
  while(i<edits.length&&(edits[i].from<to||(from===to&&edits[i].from===from&&edits[i].to===to))){
    const item=edits[i++];list.push(item);to=Math.max(to,item.to)
  }
  if(head<from)chunks.push({text:base.slice(head,from).join('')})
  const old=base.slice(from,to)
  function apply(side){
   let start=from,value=[]
   for(const e of list.filter(x=>x.side===side)){
    value=value.concat(base.slice(start,e.from),e.value)
    start=e.to
   }
   return value.concat(base.slice(start,to))
  }
  const a=apply('mine'),b=apply('disk')
  const value=same(a,b)?a:same(a,old)?b:same(b,old)?a:null
  const chunk={line:from+1,end:Math.max(from+1,to),base:old.join(''),mine:a.join(''),disk:b.join('')}
  if(value){chunk.text=value.join('');auto++}
  else chunk.id=String(++conflicts)
  chunks.push(chunk)
  head=to
 }
 if(head<base.length)chunks.push({text:base.slice(head).join('')})
 return {chunks,auto,conflicts}
}
function resolve(plan,choices={}){
 return plan.chunks.map(c=>{
   if(c.text!==undefined)return c.text
   const selected=choices[c.id]
   if(selected!=='mine'&&selected!=='disk')throw Error('第 '+c.line+' 行尚未决定保留哪一侧。')
   return c[selected]
 }).join('')
}
module.exports={plan,resolve}
