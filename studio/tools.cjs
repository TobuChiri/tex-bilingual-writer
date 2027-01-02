'use strict'
const path=require('node:path')
const {StudioVault,sum,normal}=require('./vault.cjs')
const {validateZH}=require('./chat.cjs')
const merge=require('../core/merge.cjs')
const science=require('../core/science.cjs')
const load=()=>import('../core/document.mjs')
function glossary(text){
 if(typeof text!=='string'||text.length>100000)throw Error('术语表请限制在 10 万字符以内。')
 const seen=new Map()
 for(const [i,line] of text.split(/\r?\n/).entries()){
  if(!line.trim())continue
  const [cn,en,...rest]=line.trim().split(/\s*(?:\t|=>|→|,|，)\s*/).map(x=>x.trim())
  if(!cn||!en||rest.length||cn.length>110||en.length>180||/[\x00-\x1f]/.test(cn+en))throw Error('第 '+(i+1)+' 行请按“中文 → English”填写。')
  if(seen.has(cn)&&seen.get(cn)!==en)throw Error('第 '+(i+1)+' 行与前面的译法有冲突。')
  seen.set(cn,en)
 }
 if(seen.size>600)throw Error('单个工程最多 600 条术语。')
 return [...seen].map(([zh,en])=>({zh,en}))
}
const relevant=(terms,text)=>terms.filter(t=>text.includes(t.zh)||text.toLowerCase().includes(t.en.toLowerCase())).slice(0,80)
function translateable(doc){return doc.blocks.filter(b=>!b.unsafe&&!b.heading&&!b.note.trim()&&b.en.trim()&&b.en.length<18000&&!/^\s*\\(?:begin|end|input|include|label|bibliograph|newcommand)\b/m.test(b.en))}
async function missing(text){
 const doc=await load(),{text:prepared,added}=doc.addAnnotations(text)
 const parsed=doc.parse(prepared)
 const toSource=new Map()
 let k=0
 for(let j=0;j<parsed.lines;j++){
  if(k<added.length&&added[k]+2*k===j){j++;k++;continue}
  toSource.set(j,j-2*k)
 }
 return {prepared,parsed,toSource,rows:translateable(parsed).map(b=>({id:b.id,line:toSource.get(b.line)+1,en:b.en}))}
}
async function applyAnnotations(text,items){
 const {parsed,rows,toSource}=await missing(text),doc=await load(),plans=new Map(rows.map(b=>[b.id,b]))
 if(!Array.isArray(items)||!items.length||new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!plans.has(x.id)))throw Error('没有有效的中文候选，请刷新。')
 // Add comments for the chosen rows only. Existing comments retain their raw bytes.
 const src=doc.parse(text),originalLines=doc.linesOf(src.src)
 const edits=[],existing=new Map(src.blocks.map(b=>[b.line,b]))
 for(const it of validateZH(items,{items})){
  const b=parsed.blocks[it.id],line=toSource.get(b.line),first=originalLines[line]
  if(!first)throw Error('请重新打开文稿后再试。')
  const old=existing.get(line),eol=first.eol||src.eol||'\n'
  if(old?.note?.trim())throw Error('中文注释已有内容。')
  const at=old?originalLines[old.startLine+1].start:first.start
  edits.push({at,to:first.start,value:(old?'':'% 中文对照'+eol)+'% '+it.zh+eol})
 }
 let source=src.src
 for(const e of edits.sort((x,y)=>y.at-x.at))source=source.slice(0,e.at)+e.value+source.slice(e.to)
 const final=src.bom+source,result=doc.parse(final)
 for(const it of items)if(!result.blocks.some(b=>b.note.trim()===it.zh.trim()&&b.en===plans.get(it.id).en))throw Error('无法确认配对结果，请核对该段空行或宏。')
 return final
}
function selectBlock(doc,line){
 return doc.blocks.find(b=>b.startLine<=line&&b.endLine>=line)||doc.blocks.find(b=>b.startLine>line)||doc.blocks.at(-1)
}
function reviewTerms(terms,text){
 const rows=[]
 for(const [i,line] of text.split(/\r?\n/).entries())for(const t of terms){
  if(!/^\s*%/.test(line)&&line.includes(t.en))rows.push({line:i+1,term:t.en})
  if(rows.length>=100)return rows
 }
 return rows
}
class Tools{
 constructor(client,vault=new StudioVault(client)){this.vault=vault;this.client=client;this.baselines=new (require('./baseline.cjs').Baselines)(vault);this.bindings=new (require('./bindings.cjs').Bindings)(vault)}
 async execute(ctx,req){
  const {file,main=file,text,line=0}=ctx
  if(req.action==='privacy')return require('./privacy.cjs').execute(this.vault,ctx,req)
  if(!file||typeof text!=='string')throw Error('请打开或保存本地稿件。')
  const settings=await this.vault.settings(main)
  const terms=glossary(settings.glossary||'')
  const doc=await load(),parsed=doc.parse(text),digest=sum(text)
  if(req.digest&&req.digest!==digest)throw Error('文稿已变化，请关闭并重新打开工具。')
  const block=selectBlock(parsed,line)
  switch(req.action){
   case 'baseline':return this.baselines.run(ctx,req,parsed,doc)
   case 'evidence':return this.bindings.execute(ctx,req)
   case 'init':{
    const drafts=await this.vault.history(file,'draft',text)
    const history=await this.vault.history(file,'pairs',text)
    const missingRows=/\.tex$/i.test(file)?(await missing(text)).rows:[]
    return {file:path.basename(file),main:path.basename(main),digest,settings,terms,drafts,history,matching:reviewTerms(terms,text),rows:missingRows,info:ctx.info,focus:line+1,blocks:parsed.blocks.length,at:block?.line}
   }
   case 'prefs':{
    const v=req.glossary?.trim()||''
    const normalized=glossary(v).map(t=>t.zh+' → '+t.en).join('\n')
    const value=await this.vault.configure(main,{glossary:normalized,autosave:req.autosave!==false,sharing:req.sharing!==false})
    return {settings:value}
   }
   case 'translate':{
    const sources=(await missing(text)).rows
    if(!Array.isArray(req.ids))throw Error('请选择要翻译的段落。')
    const rows=sources.filter(r=>req.ids.includes(r.id))
    if(!rows.length||rows.length>24)throw Error('每批选 1 到 24 段，未勾选的内容不会发送。')
    const reply=await ctx.ask({kind:'zh',rows,glossary:relevant(terms,rows.map(x=>x.en).join('\n'))})
    const items=validateZH(rows,reply).map((it,i)=>{
     const en=rows[i].en
     const tokens=s=>s.match(/\\(?:cite\w*|ref|eqref|label)\*?\{[^{}]*\}|\$[^$\n]+\$|\\\(.+?\\\)/g)||[]
     const warnings=science.audit({note:it.zh,en,mode:'gentle'}).map(x=>x.title)
     if(JSON.stringify(tokens(en))!==JSON.stringify(tokens(it.zh)))warnings.push('核对公式或引用')
     return {...it,en,line:rows[i].line,warnings}
    })
    return {items}
   }
   case 'fill':return {edit:await applyAnnotations(text,req.items),origin:'notes'}
   case 'history':{
    const type=req.type==='pairs'?'pairs':'draft'
    if(!/^\d{13}-[a-f0-9-]{36}$/.test(req.id))throw Error('请选择有效记录。')
    const v=await this.vault.read(file,type,req.id)
    if(!v)throw Error('该记录已清理。')
    if(req.preview)return {text:v.text,changed:v.hash!==sum(normal(text)),client:v.client,at:v.at}
    if(!await ctx.confirm('载入本地版本','将替换当前编辑区内容，原磁盘文件不变。'+(v.hash!==sum(normal(text))?'当前版本不同，请确认已经核对差异。':''),'载入草稿'))return {cancel:true}
    return {edit:v.text,origin:'recover',refs:v.refs}
   }
   case 'forget':{
    if(!await ctx.confirm('删除这一条本机草稿？','已保存的项目文件不会改动。','删除草稿'))return {cancel:true}
    await this.vault.remove(file,'draft',req.id);return {removed:true}
   }
   case 'scope':{
    if(!block||!block.note||block.unsafe)throw Error('请先把光标放在中文对照块。')
    const ref=ctx.refs?.[block.id]||doc.pair(block)
    const rev=await import('../core/revision.mjs')
    const route=rev.locate(ref,block),spans=rev.sentences(block.en)
    const analysis=merge.analyze(ref,block)
    const uneven=ref.note!==block.note&&rev.sentences(ref.note,true).length!==spans.length
    return {id:block.id,uneven,previous:ref.note,note:block.note,english:block.en,prior:ref.en,start:route.start,end:route.end,why:route.why,kind:route.kind,type:route.type,spans:spans.map(s=>s.text),questions:analysis.questions}
   }
   case 'suggest':case 'take':{
    if(!block||block.id!==req.id||block.unsafe)throw Error('定位的段落已变化，请重新选择。')
    const ref=ctx.refs?.[block.id]||doc.pair(block),p=doc.pair(block)
    const rev=await import('../core/revision.mjs')
    const auto=rev.locate(ref,p)
    if(auto.type==='ambiguous'&&!req.manual&&req.start===auto.start&&req.end===auto.end)throw Error('请先选择需要修订的英文句子。')
     const scope=req.start===auto.start&&req.end===auto.end&&auto.type==='anchored'?auto:rev.rangeFor(p.en,req.start,req.end)
    const target=p.en.slice(scope.from,scope.to),choices=req.choices||{}
    const a=merge.analyze(ref,p,choices)
    if(a.pending.length)throw Error('请先为双语分歧选择处理方式。')
    let reply
    if(req.action==='suggest'){
     reply=await ctx.ask({C0:ref.note,E0:ref.en,C1:p.note,E1:p.en,choices,authored:ref.authored,target,whole:false,context:[],window:{kind:scope.kind,side:scope.side},glossary:relevant(terms,p.note+'\n'+p.en)})
    }else reply={edits:req.edits,warnings:[]}
    const edits=rev.mapEdits(p.en,scope,reply.edits)
    if(!edits.length)throw Error(reply.warnings?.[0]||'模型未提出可用的修改。')
    const r=rev.review(ref,p,scope,edits,'跨句修订',[],choices)
    if(req.action==='suggest')return {result:r.result,edits:edits.map(({old,new:next})=>({old,new:next})),issues:r.blockers.map(x=>x.text),notes:r.checks.filter(t=>t.warn).map(t=>t.text),words:[r.before,r.after]}
    if(r.blockers.length)throw Error(r.blockers[0].text)
    const refs=ctx.refs?.slice()||doc.pairs(parsed),items=doc.pairs(parsed)
    items[block.id]={...p,en:r.result}
    refs[block.id]=rev.approval(r)
    return {edit:doc.render(parsed,items),refs,origin:'revision',id:block.id}
   }
   default:return require('./actions.cjs').execute(ctx,req,this.vault,settings)
  }
 }
}
module.exports={Tools,glossary,relevant,missing,applyAnnotations,selectBlock}
