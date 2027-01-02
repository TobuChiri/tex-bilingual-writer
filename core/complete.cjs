'use strict'
function match(before){
 const clean=before.slice(-1000)
 if(/(?:^|[^\\])%/.test(clean.replace(/\\\\/g,'')))return
 const m=/\\([a-zA-Z]*cite[a-zA-Z]*|(?:auto|page|eq|name|v|c|C|V|cpag|pag|Cpag)?ref)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{((?:[^,{}\n]*,\s*)*)([^,{}\s]*)$/i.exec(clean)
 if(!m||/^(?:href|hyperref)$/i.test(m[1]))return
 return {kind:/cite/i.test(m[1])?'cite':'ref',skip:new Set(m[2].split(',').map(k=>k.trim())),word:m[3]}
}
function options(items,q){
 const seen=new Set()
 return items.filter(e=>{
  if(e.kind!==q.kind||q.skip.has(e.key)||seen.has(e.key))return false
  seen.add(e.key);return true
 }).map(x=>({label:x.key,detail:x.title||x.name,info:x.name+' · '+x.line,type:x.kind==='cite'?'class':'reference'}))
}
module.exports={match,options}
