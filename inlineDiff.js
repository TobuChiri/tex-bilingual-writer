'use strict'
// Token offsets are UTF-16 indices, as required by VS Code. Bound work on
// long lines, keeping unchanged text out of the replacement wherever possible.
const tokenize=s=>s.match(/\\[A-Za-z]+|[\p{L}\p{N}_]+|\s+|./gu)||[]
function changes(before,after){
 const a=tokenize(before),b=tokenize(after)
 let first=0,n=a.length,m=b.length,offset=0
 while(first<n&&first<m&&a[first]===b[first])offset+=a[first++].length
 while(n>first&&m>first&&a[n-1]===b[m-1]){n--;m--}
 if(first===n&&first===m)return []
 const width=m-first+1,size=(n-first+1)*width
 const whole=()=>[{start:offset,end:offset+a.slice(first,n).join('').length,text:b.slice(first,m).join('')}]
 if(size>200000||first===n||first===m)return whole()
 const lengths=new Uint16Array(size)
 const at=(i,j)=>(i-first)*width+j-first
 for(let i=n-1;i>=first;i--)for(let j=m-1;j>=first;j--){
  const k=at(i,j)
  lengths[k]=a[i]===b[j]?1+lengths[k+width+1]:Math.max(lengths[k+1],lengths[k+width])
 }
 const out=[]
 let i=first,j=first,pos=offset
 while(i<n||j<m){
  if(i<n&&j<m&&a[i]===b[j]){pos+=a[i++].length;j++;continue}
  const start=pos,from=j
  while((i<n||j<m)&&!(i<n&&j<m&&a[i]===b[j])){
   if(j===m||(i<n&&lengths[at(i+1,j)]>=lengths[at(i,j+1)]))pos+=a[i++].length
   else j++
  }
  const last=out.at(-1)
  if(last&&/^\s*$/.test(before.slice(last.end,start))){
   last.text+=before.slice(last.end,start)+b.slice(from,j).join('')
   last.end=pos
  }else out.push({start,end:pos,text:b.slice(from,j).join('')})
 }
 return out.length>18?whole():out
}
module.exports={changes}
