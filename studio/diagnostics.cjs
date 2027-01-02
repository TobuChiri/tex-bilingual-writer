'use strict'
const path=require('node:path')
function extract(text,info){
 const list=[],seen=new Set()
 if(!info?.sources)return list
 const all=[...info.sources.values()]
 const record=(raw,n,message,level)=>{
  const line=Number(n),name=raw.trim().replace(/\\/g,'/').replace(/^\.\//,'').toLowerCase()
  if(!Number.isSafeInteger(line)||line<1||line>1000000)return
  const match=/(?:^|\/)draft\.tex$/i.test(name)?[info.root]:all.filter(x=>name===x.name.toLowerCase()||name.endsWith('/'+x.name.toLowerCase())).sort((a,b)=>b.name.length-a.name.length)
  if(!match[0]||line>match[0].text.split(/\r?\n/).length)return
  const item={name:match[0].name,line,message:message.trim().slice(0,280),level}
  const id=item.name+':'+line+':'+item.message
  if(!seen.has(id)){list.push(item);seen.add(id)}
 }
 for(const line of String(text).split(/\r?\n/)){
  const m=/(?:^|处理失败。|\s\()(.+?\.tex):(\d+):\s*(.*)$/i.exec(line)
  if(m)record(m[1],m[2],m[3],'error')
  if(list.length>=70)break
 }
 return list
}
function tagged(items,tree){return items.map(x=>({...x,token:tree?.token(x.name),relative:x.name,via:'编译信息'}))}
function logHints(log,info){
 if(!info?.root)return []
 const data=[],lines=String(log).split(/\r?\n/)
 // Only trust lines that can be associated with a known source.
 for(const s of lines){
  const m=/(LaTeX Warning:.*?(?:Citation|Reference)\s+[\x60'"]([^'"\x60]+)['"\x60].*?)on input line (\d+)/i.exec(s)
  if(m){
   const q=Number(m[3])
   const candidates=[...info.sources.values()].filter(x=>x.text.split(/\r?\n/)[q-1]?.includes(m[2]))
   if(candidates.length===1)data.push({name:candidates[0].name,line:q,message:m[1],level:'warning'})
  }
  if(data.length>=30)break
 }
 return data
}
module.exports={extract,tagged,logHints}
