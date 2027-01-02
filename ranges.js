'use strict'
// Share sentence boundaries with the desktop reviewer. Continue to use the
// extension's own letter-for-letter insertion/deletion parser where possible.
async function prepare(rows){
 const {locate,sentences}=await import('./core/revision.mjs')
 for(const b of rows){
  if(!b.englishOnly||!b.previous||b.previous===b.note||b.rewriteAbstract||b.rewriteParagraph||b.translateList||b.span)continue
  const r=locate({en:b.merge?.texts.E0||b.en,note:b.previous,window:b.priorWindow},b)
  if(r.kind==='shared')b.scopeHint='英文含有相邻中文的内容，请检查共用的分句。'
  else if(sentences(b.previous,true).length!==r.candidates.length)b.scopeHint='原中英文句数不同，请核对前后句是否也包含要改的内容。'
  if(r.type!=='anchored')continue
  b.editWindow={start:r.start,end:r.end,from:r.from,to:r.to,kind:r.kind,side:r.side,only:b.en.slice(r.from,r.to)}
  if(b.merge?.fixed&&(['insert','group','remove','shared'].includes(r.kind)||r.start!==r.left&&r.left!==undefined))
   b.merge.fixed=b.merge.fixed.filter(s=>s.to<=r.from||s.from>=r.to)
 }
 return rows
}
function outside(item,en){
 const {editWindow:w}=item
 if(!w||!item.englishOnly||item.en===en)return
 const left=item.en.slice(0,w.from),right=item.en.slice(w.to)
 if(w.kind==='shared'&&(left+right).replace(/\s/g,'')===en.replace(/\s/g,''))throw Error('此处还有相邻中文的意思，请保留共用的英文分句。')
 if(w.kind==='insert'){
  const at=w.side==='before'?w.from:w.to,a=item.en.slice(0,at).trimEnd(),b=item.en.slice(at).trimStart()
  if(en.startsWith(a)&&en.endsWith(b)&&en.length>item.en.length)return
 }else{
  if(en.startsWith(left)&&en.endsWith(right)&&en.length>=left.length+right.length)return
  if(w.kind==='remove'&&[left.trimEnd(),right.trimStart()].filter(Boolean).join(' ')===en)return
 }
 throw Error('模型同时修改了所选英文第 '+(w.start+1)+(w.end!==w.start?'–'+(w.end+1):'')+' 句以外的内容。打开写作室可调整跨句范围，或选用整段重译。')
}
module.exports={prepare,outside}
