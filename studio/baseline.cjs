'use strict'
// A baseline changes the reference pair, never the manuscript. A renderer can
// select reviewed indices only. Neither source paths nor new pairs come from it.
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {normal,fileKey,sum}=require('./vault.cjs')
const {snapshot}=require('../native/files.cjs')
const fingerprint=v=>sum(JSON.stringify(v))
const usable=b=>!!b&&!b.unsafe&&!b.unconfirmed&&typeof b.note==='string'&&typeof b.en==='string'&&b.note.trim()&&b.en.trim()
const keys=b=>[normal(b.note),normal(b.en),JSON.stringify([normal(b.note),normal(b.en)])]
function index(blocks){
 const maps=[new Map(),new Map(),new Map()]
 blocks.forEach((b,i)=>keys(b).forEach((k,j)=>maps[j].set(k,maps[j].has(k)?-1:i)))
 return maps
}
function same(a,b){
 return normal(a.en)===normal(b.en)&&normal(a.note)===normal(b.note)&&!!a.unconfirmed===!!b.unconfirmed&&
  ['authored','decisions','window'].every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]))
}
function candidates(source,refs,target,current){
 if(source.length!==refs.length||target.length!==current.length)throw Error('记录与段落数量不符，请重新选择来源。')
 const before=index(source),after=index(target),claims=new Map()
 const rows=[]
 for(const [i,b] of target.entries()){
  if(!usable(b))continue
  const pair=keys(b)
  const id=pair.map((k,j)=>after[j].get(k)===i?before[j].get(k):undefined)
  const both=id[2]>=0
  const sides=new Set(id.slice(0,2).filter(n=>n>=0))
  if(!both&&sides.size!==1)continue
  const prior=both?id[2]:[...sides][0],old=source[prior],ref=refs[prior]
  if(!usable(old)||!usable(ref))continue
  claims.set(prior,(claims.get(prior)||0)+1)
  if(same(current[i],ref))continue
  rows.push({i,prior,line:b.line+1,oldLine:old.line+1,match:both?'中英都相符':id[0]===prior?'中文相符':'英文相符',before:current[i],after:ref})
 }
 return rows.filter(x=>claims.get(x.prior)===1)
}
function undoable(v,text,refs){
 return v?.baseline&&v.hash===sum(normal(text))&&Array.isArray(v.undo)&&v.undo.length>0&&
  v.refs.length===refs.length&&v.refs.every((x,i)=>same(x,refs[i]))
}
class Baselines{
 constructor(vault){this.vault=vault;this.windows=new Map()}
 async run(ctx,req,parsed,doc){
  const {file,text,main=file}=ctx,v=this.vault
  if(!/\.tex$/i.test(file)||!parsed.blocks.length)throw Error('请先打开有中文对照的 TeX 文稿。')
  const refs=ctx.refs||doc.pairs(parsed),hash=fingerprint(refs),owner=ctx.id
  const fresh=async()=>{
   if((await v.settings(main)).sharing===false)throw Error('本工程已关闭基准共享，请先在工程术语页核对设置。')
   if(normal((await snapshot(file)).text)!==normal(text))throw Error('当前内容与磁盘版本不同，请先保存并重新打开稿件。')
   ctx.checkBaseline()
  }
  await fresh()
  const head=await v.head(file)
  if(req.op==='apply'){
   const plan=this.windows.get(owner)
   if(!plan||plan.token!==req.token||plan.file!==file||plan.text!==sum(text)||plan.hash!==hash||head.id!==plan.head||Date.now()>plan.until)throw Error('预览已过期，请重新核对来源与段落。')
   const {rows,undo}=plan
   const ids=undo?rows.map(x=>x.i):req.ids
   if(!Array.isArray(ids)||!ids.length||ids.length>rows.length)throw Error('请先选择要导入的基准。')
   const keep=new Set(ids),selection=rows.filter(x=>keep.has(x.i))
   if(selection.length!==ids.length)throw Error('只能应用这次预览中的段落。')
   const title=undo?'撤销最近的基准导入':'导入双语基准'
   if(!await ctx.confirm(title,'仅更新本机 '+selection.length+' 段双语参考记录。当前中英文正文均不改动，后续模型请求可能引用新的历史内容。',undo?'确认撤销':'确认导入'))return {cancel:true}
   const next=refs.slice()
   for(const r of selection)next[r.i]=r.after
   if(JSON.stringify(next).length>8*1024*1024)throw Error('所选基准过大，请减少勾选的段落。')
   await v.commitBaseline(file,text,next,head.id,undo?null:selection.map(r=>({i:r.i,ref:r.before})),async()=>{
    await plan.verify()
    await fresh()
   })
   this.windows.delete(owner)
   return {origin:'baseline',refs:next,notice:(undo?'已撤销':'已导入')+' '+selection.length+' 段基准。正文保持不变。'}
  }
  const token=randomUUID()
  const offer=(rows,title,verify,undo=false)=>{
   if(!rows.length)return {empty:true,notice:'没有可迁移的差异。重复、两侧同时变化或缺少唯一对应的段落会跳过。'}
   const until=Date.now()+10*60*1000
   this.windows.set(owner,{token,file,hash,text:sum(text),head:head.id,until,verify,rows,undo})
   return {token,title,undo,rows:rows.map(({i,line,oldLine,match,before,after})=>({i,line,oldLine,match,from:{en:before.en,note:before.note},to:{en:after.en,note:after.note},pins:after.authored?.length||0})),total:parsed.blocks.length}
  }
  this.windows.delete(owner)
  for(const [id,r] of this.windows)if(r.until<Date.now())this.windows.delete(id)
  if(this.windows.size>=8)this.windows.delete(this.windows.keys().next().value)
  if(req.op==='undo'){
   if(!undoable(head.value,text,refs))throw Error('仅能在正文和基准都没有后续变更时撤销上次导入。')
   return offer(head.value.undo.map(({i,ref})=>({i,line:parsed.blocks[i].line+1,before:refs[i],after:ref,match:'恢复原基准'})),'撤销上一次导入',async()=>{},true)
  }
  if(req.op==='choose'){
   const source=await ctx.pick('baseline','选择作为基准的旧版 TeX 稿件')
   if(!source)return {cancel:true}
   if(!/\.tex$/i.test(source)||fileKey(source)===fileKey(file))throw Error('请另选一份旧版 .tex 文件。')
   const old=await snapshot(source),p=doc.parse(old.text)
   const rows=candidates(p.blocks,doc.pairs(p),parsed.blocks,refs)
   return offer(rows,path.basename(source),async()=>{
    if((await snapshot(source)).digest!==old.digest)throw Error('所选旧稿已变化，请重新预览。')
   })
  }
  if(req.op==='moved'){
   const {hits,omitted}=await v.findMoved(file,text)
   const opts=hits.sort((a,b)=>b.v.at-a.v.at).map(({src,v:x})=>({src,x,rows:candidates(doc.parse(x.text).blocks,x.refs,parsed.blocks,refs)})).filter(x=>x.rows.length)
   if(!opts.length)return {empty:true,notice:'没有找到完全同稿且基准不同的近期记录。'+(omitted?'有 '+omitted+' 份记录因容量或读取限制跳过。':'')+'可手动选择一份旧稿。'}
   const {src,x,rows}=opts[0]
   const info=x.client+' · '+new Date(x.at).toLocaleString('zh-CN')+(opts.length>1?' · 多份相符，展示最近匹配的一份':'')
   return offer(rows,info,async()=>{
    const old=await v.readSealed(src)
    if(!old||old.hash!==x.hash||fingerprint(old.refs)!==fingerprint(x.refs))throw Error('改名前的记录已变化，请重新查找。')
   })
  }
  throw Error('请选择恢复方式。')
 }
}
module.exports={Baselines,candidates,undoable}
