'use strict'
const merge=require('./merge.cjs')
const three=require('./threeway.cjs')
const {TextDecoder}=require('node:util')
const {parse}=require('./core')
const {createHash}=require('node:crypto')
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const label=b=>'第 '+(b.line+1)+' 行'
const shorten=text=>text.length>160?text.slice(0,157)+'…':text
function describe(b) {
 const a=b.merge
 if(!a)return []
 const info=['% 双语独立修订 · 保护 '+a.locked.length+' 处 · 未确认前不写入',
  '% 上次中文　'+a.texts.C0,'% 上次英文　'+a.texts.E0]
 for(const pin of a.locked)info.push('% 英文第 '+(pin.from+1)+' 位 · '+merge.displayPin(pin)+(pin.carried?'（上次保留）':''))
 for(const q of a.questions)info.push('% 决定　'+q.what+' · '+(q.choice?q.options[q.choice==='keep'?0:1]:'尚未解决'))
 for(const e of merge.explain(a,b.nextEn))info.push('% '+e.kind+' · 英文第 '+(e.oldFrom+1)+' 位 “'+(e.old||'空')+'” → “'+(e.new||'空')+'” · '+e.reason)
 for(const v of merge.guard(a,b.nextEn))info.push('% 待处理　'+v.text)
 return info
}
function issues(b){
 return b.merge?merge.guard(b.merge,b.nextEn).map(x=>label(b)+' · '+x.text):[]
}
function diskReview({v,ctx,register,eligible,rootOf,active}){
 const {workspace:ws,window:w}=v
 const base=new WeakMap()
 const known=d=>eligible(d)||!!rootOf(d)
 const remember=d=>{if(known(d)&&!d.isDirty)base.set(d,d.getText())}
 ws.textDocuments.forEach(remember)
 ctx.subscriptions.push(ws.onDidOpenTextDocument(remember),ws.onDidSaveTextDocument(remember))
 async function read(d){
  const stat=await ws.fs.stat(d.uri)
  if(stat.type!==v.FileType.File||stat.size>4194304)throw Error('只能合并 4 MiB 以内的本地普通 TeX 文稿。')
  return new TextDecoder('utf-8',{fatal:true}).decode(await ws.fs.readFile(d.uri))
 }
 const normalize=t=>t.replace(/\r\n?/g,'\n')
 async function check(d){
  if(!d||!known(d)||!base.has(d))return
  const disk=normalize(await read(d))
  if(disk!==normalize(base.get(d))&&disk!==normalize(d.getText())){
   throw Error('磁盘上已有其他修改。请放弃当前预览，在文稿中选择「与磁盘版本合并为新草稿」，双方原文都会保留。')
  }
 }
 register('mergeDisk',async()=>{
  active()
  const d=w.activeTextEditor?.document
  if(!d||!known(d)||!base.has(d))throw Error('需要有打开时基准的本地文稿。')
  const mine=d.getText(),original=base.get(d),other=await read(d),choices={}
  if(normalize(other)===normalize(original)||normalize(other)===normalize(mine)){
   w.setStatusBarMessage('磁盘没有需要合并的新改动。',4500)
   return false
  }
  const plan=three.plan(original,mine,other)
  if(plan.conflicts>200)throw Error('文件改动太多，请先另存再比较。')
  for(const r of plan.chunks.filter(c=>c.id)){
   const pick=await w.showQuickPick([{label:'保留编辑区',detail:r.mine||'删除',key:'mine'},{label:'使用磁盘',detail:r.disk||'删除',key:'disk'}],{
    title:'冲突 '+r.id+'/'+plan.conflicts+' · 原稿第 '+r.line+' 行',
    placeHolder:'原文　'+shorten(r.base||'插入点'),ignoreFocusOut:true})
   if(!pick)return false
   choices[r.id]=pick.key
  }
  const action=await w.showQuickPick([{label:'查看合并草稿',detail:'创建未保存的新草稿，编辑区与磁盘原文均保持不变。'}],
   {title:'可直接合并 '+plan.auto+' 处，已选择 '+plan.conflicts+' 处冲突。按 Esc 取消。',ignoreFocusOut:true})
  if(!action)return false
  if(d.isClosed||base.get(d)!==original||d.getText()!==mine||other!==await read(d))throw Error('编辑区或磁盘再次变化，请重新比较。')
  const merged=three.resolve(plan,choices)
  const draft=await ws.openTextDocument({content:merged,language:d.languageId})
  await w.showTextDocument(draft,{viewColumn:v.ViewColumn.Beside,preview:false})
  return true
 })
 return {check}
}
function integration({v,ledger,snapshots,lens,eligible,watch,active,preview,register,details}){
 const w=v.window,decisions=new WeakMap()
 function reference(d,b,index,all){
  const rows=snapshots.get(d.uri.toString())
  const prior=rows?.length===all.length?rows[index]:null
  const ref=b.lastPair?.en===b.en?b.lastPair:ledger.base(d,index,b,prior||b)
  const key=digest([index,ref.note,ref.en,ref.authored,b.note,b.en])
  const choices=decisions.get(d)?.get(key)||{}
  return {ref,key,choices}
 }
 function inspect(d,b,index,all,whole=false){
  const {ref,key,choices}=reference(d,b,index,all)
  const a=merge.analyze(ref,b,choices,whole)
  return {...b,index,previous:ref.note,priorWindow:ref.en===b.en?ref.window:undefined,merge:a.enabled?a:undefined,mergeKey:key}
 }
 function remember(d,key,value){
  if(!decisions.has(d))decisions.set(d,new Map())
  const m=decisions.get(d)
  if(m.size>64)m.clear()
  m.set(key,value)
  lens.fire()
 }
 async function decide(d,b,all,advanced=false){
  const guard=watch(d)
  const {ref,key,choices}=reference(d,b,b.index,all)
  let a=merge.analyze(ref,b,choices)
  if(!a.enabled)throw Error('当前段落没有待合并的独立英文或条件分歧。')
  const updates={...choices}
  const check=()=>{if(guard()||w.activeTextEditor?.document!==d)throw Error('文稿已变化，已放弃旧的合并决定。')}
  if(advanced&&!a.pending.length){
   const action=await w.showQuickPick([
    {label:'保留英文补充，生成建议',id:'keep'},
    {label:'逐处选择允许改动的英文',id:'pick'},
    {label:'撤回本段的合并决定',id:'reset'},
    {label:'稍后再决定',id:'later'}],
    {title:'双语独立修订 · '+label(b),placeHolder:a.pins.map(merge.displayPin).join(' · '),ignoreFocusOut:true})
   check()
   if(!action||action.id==='later')return false
   if(action.id==='reset'){remember(d,key,{});return false}
   if(action.id==='pick'){
    const selected=await w.showQuickPick(a.pins.map(t=>({label:'第 '+(t.from+1)+' 位 · '+shorten(merge.displayPin(t)),detail:'勾选表示允许改写这一处，其他手改继续保护',id:t.id,picked:updates[t.id]==='zh'})),
      {title:'只勾选你明确允许改写的内容',canPickMany:true,ignoreFocusOut:true})
    check();if(!selected)return false
    for(const pin of a.pins)delete updates[pin.id]
    for(const item of selected)updates[item.id]='zh'
   }else for(const pin of a.pins)delete updates[pin.id]
  }
  for(const q of a.pending){
   const choice=await w.showQuickPick([
    {label:q.options[0],detail:'保留当前英文 “'+q.e.map(t=>t.text).join('、')+'”，其余修改仍可合并。',id:'keep'},
    {label:q.options[1],detail:q.omit?'仅删除此条件，仍然保护其他手改英文。':'只对这一项采用中文要求，保留其他手改。',id:'zh'},
    {label:'稍后再决定',detail:'两侧原文保持不变，不发送这一段。',id:'later'}
   ],{title:label(b)+' · '+q.detail,ignoreFocusOut:true})
   check()
   if(!choice||choice.id==='later')return false
   updates[q.id]=choice.id
  }
  check()
  remember(d,key,updates)
  return true
 }
 async function prepare(d,rows,all,fromSave,skipped){
  const out=[]
  for(const b of rows){
   if(!b.merge?.pending.length){out.push(b);continue}
   if(fromSave||rows.length>1){
    const reason=label(b)+' · '+b.merge.pending.map(q=>q.detail).join(' ')+' 点注释上方的「双语合并」处理。这段未发给模型。'
    skipped.push(reason)
    if(fromSave)void w.showInformationMessage('TeX · '+reason,'处理分歧').then(action=>{
     if(action&&w.activeTextEditor?.document===d)void v.commands.executeCommand('texBilingual.resolveMerge',b.start)
    })
    continue
   }
   if(await decide(d,b,all))out.push({...b,...inspect(d,b,b.index,all,b.merge.whole)})
  }
  return out.map(b=>merge.keepOnly(b.merge)?{...b,confirmPair:true}:b)
 }
 function selected(line){
  active()
  const ed=w.activeTextEditor,d=ed?.document
  if(!eligible(d))throw Error('请先打开带注释的英文稿。')
  const all=parse(d.getText()),target=Number.isInteger(line)?line:ed.selection.active.line
  const i=all.findIndex(t=>t.start<=target&&t.line>=target)
  if(i<0)throw Error('请选择包含中文对照的段落。')
  return {d,all,b:inspect(d,all[i],i,all)}
 }
 register('resolveMerge',async line=>{
  const {d,all,b}=selected(line)
  if(!await decide(d,b,all,true))return false
  return preview(d,[all[b.index]])
 })
 register('mergeEvidence',line=>{
  const {b,d}=selected(line)
  const a=b.merge
  if(!a)throw Error('当前没有独立修订。')
  const info=[...describe({...b,nextEn:b.en}), '当前中文　'+b.note,'当前英文　'+b.en]
  for(const src of ['C1','E1'])for(const f of a.facts[src].filter(x=>x.added)){
    info.push((src==='C1'?'中文':'英文')+'第 '+(f.from+1)+' 位 · 新增'+f.label+'　'+f.text)
  }
  info.push(...a.questions.map(q=>q.detail))
  details('双语独立修订 · '+label(b),info,d)
  return v.commands.executeCommand('texBilingual.details')
 })
 register('confirmPair',async line=>{
  const {d,b}=selected(line),check=watch(d)
  if(d.isDirty)throw Error('请先保存当前文稿。')
  const ok=await w.showWarningMessage('将这一段的当前中英文设为新基准并清除旧的保护记录？正文不会改变。',{modal:true},'确认本段')
  if(!ok||check())return false
  await ledger.accepted(d,[{...b,merge:undefined,confirmPair:true,nextEn:b.en}])
  decisions.delete(d);lens.fire();return true
 })
 return {inspect,prepare,forget:d=>decisions.delete(d),reference}
}
module.exports={integration,describe,issues,diskReview}
