// Shared between the isolated desktop renderer and the VS Code webview.
// No document HTML, scripts, paths, model credentials or TeX commands are evaluated.
function el(tag, cls, ...children) {
 const n=document.createElement(tag)
 if(cls)n.className='sc-'+cls
 for(const t of children.flat())if(t!=null&&t!==false)n.append(t)
 return n
}
const note=(s,c='muted')=>el('p',c,s)
const line=(...a)=>el('div','line',...a)
const flex=(...a)=>el('div','spread',...a)
const flag=(s,kind='tag')=>el('span',kind,s)
function btn(label,key,run,cls='btn'){
 const n=el('button',cls,label)
 n.type='button';n.dataset.sc=key;n.addEventListener('click',run)
 return n
}
const statuses={ok:'已完成',failed:'未写入',partial:'请逐个核对',reverted:'已自动恢复',prepared:'已备份，需核对',unavailable:'记录不可读'}
const verbs={write:'批量写入',undo:'按文件撤回','undo-check':'撤回检查',preflight:'写入检查',log:'日志'}
function field(text,name,init){
 const n=el('input','input')
 n.autocomplete='off';n.spellcheck=false;n.maxLength=72;n.value=init;n.name=name
 n.placeholder=name==='from'?'如 92.4 或 FID':'留空仅查找'
 return [el('label','field',text,n),n]
}
function fragment(item,replace=true){
 const n=el('div','snippet')
 const {cut,before,value,next,after,tail}=item
 if(cut)n.append('…')
 n.append(before)
 if(replace&&next)n.append(el('del','old',value),' ',el('ins','new',next))
 else n.append(el('mark','mark',value))
 n.append(after)
 if(tail)n.append('…')
 return n
}
function details(label,children,open=false){
 const d=el('details','details',el('summary','summary',label),children);d.open=open
 return d
}
export function mountScience(root,send){
 root.classList.add('science')
 let info,plan,choice,prior='',next='',review,marked=new Set(),busy=false,active=true,screen='search',log=[]
 const top=el('div','top'),body=el('div','main'),foot=el('div','foot'),msg=el('div','notice')
 root.replaceChildren(top,msg,body,foot)
 root.setAttribute('aria-label','科学事实与联动')
 msg.setAttribute('role','status');msg.setAttribute('aria-live','polite')
 const pos=file=>info.files[file]?.name||'当前文稿'
 const call=(op,m)=>send({op,revision:info?.revision,...m})
 function notice(t='',err=false){msg.textContent=t;msg.dataset.error=String(err)}
 async function run(job){
  if(!active||busy)return
  busy=true
  root.setAttribute('aria-busy','true')
  const timer=setTimeout(()=>{if(active)notice('正在核对，请稍候…')},420)
  notice()
  try{await job()}catch(e){
   if(!active)return
   if(screen==='preview'){screen=review?.name?'history':'search';draw()}
   notice(e?.message||'未完成操作，请重新核对。',true)
  }finally{
   clearTimeout(timer)
   busy=false;root.removeAttribute('aria-busy')
   if(msg.textContent==='正在核对，请稍候…')notice()
  }
 }
 function choose(x){choice=x?.key;prior=x?.from||'';next=x?.to||'';reset()}
 function reset(){plan=null;review=null;marked=new Set()}
 async function load(op,m={},keep=false){
  const fresh=await call(op,m)
  if(!fresh||!active)return
  info=fresh;screen='search';reset()
  if(!keep)choose(info.choices[0])
  else if(!info.choices.some(x=>x.key===choice&&x.from===prior))choice=undefined
  if(prior&&(next||keep))await query()
  else draw()
  notice(info.notice)
 }
 async function query(){
  reset()
  prior=prior.trim();next=next.trim()
  result()
  plan=await call('query',{choice,from:prior,to:next})
  draw(true)
 }
 async function history(){log=await call('history');screen='history';draw()}
 async function preview(){
  review=await call('stage',{selected:[...marked]})
  screen='preview';draw()
 }
 async function undo(id,i){
  review=await call('undo',{id,i})
  screen='preview';draw()
 }
 async function apply(){
  const answer=await call('apply',{ticket:review.ticket})
  if(answer.cancel){screen=review.name?'history':'search';draw();notice('已取消，文件未改动。');return}
  reset();prior='';next='';choice=undefined
  screen='done';top.replaceChildren();foot.replaceChildren()
  const restored=answer.action==='undo'
  const total=answer.changed.reduce((n,x)=>n+x.count,0)
  body.replaceChildren(el('div','complete',flag('✓','tick'),
   el('h3','heading',restored?'已撤回所选文件的修改':'已写入 '+total+' 处修改'),
   answer.changed.map(x=>note(x.name+'　'+x.count+' 处 · '+x.digest)),
   note('只处理了确认的位置。可在记录里按文件撤回，遇到新编辑会停止。'),
   line(btn('查看联动记录','history',()=>run(history),'primary'),btn('继续查找','refresh',()=>run(()=>load('refresh'))))))
  notice(answer.notice)
 }
 function item(t,mode){
  const preview=mode==='preview',watch=mode==='watch'
  const can=!!(!preview&&!watch&&plan?.to)
  const name=preview&&review?.name?review.name:pos(t.file)
  const loc=name+' · 第 '+t.line+' 行'
  const title=line(flag(t.kind),flag(t.zh?'中文注释':'英文','lang'),el('span','muted',loc))
  if(t.section&&t.section!==t.kind)title.append(el('span','section',t.section))
  if(!preview)title.append(btn('定位','jump',()=>run(async()=>{
   const x=await call('jump',{file:t.file,line:t.line})
   if(x?.notice)notice(x.notice)
  }),'link'))
  const block=el('div','row',title)
  block.dataset.file=name;block.dataset.line=t.line
  if(can){
   const box=el('input','check');box.type='checkbox';box.checked=marked.has(t.id)
   box.setAttribute('aria-label','选择'+loc+' '+t.value+' → '+t.next)
   block.dataset.checked=String(box.checked)
   const sync=()=>{
    if(busy)return
    if(box.checked)marked.add(t.id);else marked.delete(t.id)
    block.dataset.checked=String(box.checked);actions()
   }
   box.onchange=sync;title.prepend(box)
   block.onclick=e=>{
    if(busy||e.target.closest('button,input')||window.getSelection()?.toString())return
    box.checked=!box.checked;sync()
   }
  }
  block.append(fragment(t,!watch),el('div','reason',t.why))
  return block
 }
 function actions(){
  foot.replaceChildren()
  if(screen==='preview'){
   const back=btn('返回核对','back',()=>{if(!busy){screen=review.name?'history':'search';draw()}})
   const yes=btn(review.name?'确认撤回':'确认写入','confirm',()=>run(apply),'primary')
   yes.disabled=!!review.draft
   foot.append(flex(note(review.draft?'有未保存内容，保存后重新打开即可写入。':'写入前再次核对文件并在本机加密备份。'),line(back,yes)))
  }else if(screen==='search'&&plan?.to&&plan.items.length){
   const submit=btn('预演所选修改 · '+marked.size,'stage',()=>run(preview),'primary')
   submit.disabled=!marked.size
   const clear=btn('清除选择','clear',()=>{if(!busy){marked.clear();draw(true)}},'link');clear.disabled=!marked.size
   foot.append(flex(note('已选 '+marked.size+' / '+plan.items.length+' 处 · 中英文独立勾选'),line(clear,submit)))
  }
 }
 const hits=el('div','hits')
 function result(){
  hits.replaceChildren()
  actions()
  if(!plan)return
  if(plan.role.length)hits.append(line(...plan.role.map(t=>flag(t,'chip'))))
  if(plan.source)hits.append(details('查看当前段落 · 第 '+info.focus+' 行',el('div','snippet',plan.source)))
  const count=plan.items.length
  const label=plan.to?'可选位置':'相关位置'
  hits.append(flex(el('h3','heading',label+' · '+count),
   flag((plan.excluded?'已排除 '+plan.excluded+' 处不符项 · ':'')+'另有 '+(plan.watch.length+plan.more)+' 处仅核对','muted')))
  if(!count)hits.append(note('没有足够明确的匹配。请检查原值、大小写或参考文件。'))
  else {
   if(!plan.to)hits.append(note('填写新值并再次查找，才能勾选和预演。'))
   for(const a of plan.items)hits.append(item(a,'match'))
  }
  if(plan.watch.length)hits.append(details('只核对，不写入 · '+(plan.watch.length+plan.more),[
   ...plan.watch.map(a=>item(a,'watch')),plan.more?note('另有 '+plan.more+' 处未展开，可缩小范围。'):null],!count))
 }
 function search(){
  const files=info.files.map((f,i)=>{
   const tag=flag(f.name+(f.dirty?' · 未保存':''),'file')
   tag.title='文件指纹 '+(f.stamp||'草稿')
   if(i)tag.append(btn('移除','remove',()=>run(()=>load('remove',{i},true)),'link'))
   return tag
  })
  const add=btn('＋ 添加 TeX 文件','add',()=>run(()=>load('add',{},true)),'link')
  add.disabled=!info.files[0]?.stamp||info.files.length>=16||!!info.untitled
  body.append(flex(line(...files,add),flag('本地索引 · '+info.paired+' 个对照块 · '+info.counts+' 个数值 · '+info.refs+' 个引用键','muted')))
  if(info.draft)body.append(note('包含未保存的内容，本轮只能查找和预演。','caution'))
  if(info.skipped)body.append(note('有 '+info.skipped+' 处长文本未纳入索引。'))
  if(info.hints?.length)body.append(details('本段事实提示 · '+info.hints.length,info.hints.map(h=>note(h.title+' · '+h.text,'caution')),true))
  if(info.choices.length){
   const drop=el('select','input')
   drop.name='choice'
   drop.setAttribute('aria-label','本段数值或最近修改')
   for(const opt of [{key:'',label:'自定义查找'},...info.choices]){
    const option=el('option','',opt.label);option.value=opt.key;drop.append(option)
   }
   drop.value=choice??''
   drop.onchange=()=>run(async()=>{
    choose(info.choices.find(x=>String(x.key)===drop.value))
    draw();if(next)await query()
   })
   body.append(el('label','choice','第 '+info.focus+' 行',drop))
  }
  const [a,aInput]=field('原值或术语','from',prior),[b,bInput]=field('新值或术语','to',next)
  const submit=btn('查找相关位置','query',()=>run(query),'primary')
  submit.disabled=!prior.trim()
  for(const n of [aInput,bInput]){
   n.oninput=()=>{
    if(busy)return
    if(n===aInput)choice=undefined
    prior=aInput.value;next=bInput.value
    reset();result();submit.disabled=!prior.trim()
   }
   n.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}}
  }
  body.append(el('div','fields',a,flag('→','arrow'),b,submit))
  body.append(note('数值保留原单位，百分数只填数字。术语区分大小写，按原文匹配。'))
  if(info.terms.length){
   const tags=info.terms.map(x=>btn(x.term+' · '+x.count,'term',()=>run(async()=>{choose({from:x.term});await query()}),'term'))
   body.append(details('文中术语 · '+info.terms.length,line(...tags)))
  }
  body.append(hits)
  result()
 }
 function records(){
  body.append(note('本机加密记录。只在该文件与写入后完全一致时允许撤回。'))
  if(!log.length)body.append(note('尚无联动记录。','empty'))
  for(const r of log){
   const card=el('div','row',flex(line(flag(verbs[r.action]||'操作'),new Date(r.when).toLocaleString()),flag(statuses[r.status]||'待确认',r.status==='ok'?'chip':'caution')))
   if(r.detail)card.append(note(r.detail))
   for(const f of r.files){
    const back=btn(r.action==='undo'?'预演恢复':'预演撤回','undo',()=>run(()=>undo(r.id,f.i)))
    card.append(flex(el('span','file',f.name+' · '+f.count+' 处 · '+f.digest),['prepared','partial','ok'].includes(r.status)?back:null))
   }
   body.append(card)
  }
 }
 function stage(){
  body.append(el('h3','heading',review.name?'撤回预演 · '+review.name:'写入预演 · '+review.count+' 处'))
  body.append(note('删除线是原文，下划线是替换内容。此刻仍未改动文件。'))
  const items=review.items||plan.items.filter(x=>marked.has(x.id))
  for(const f of review.preview){
   body.append(flex(el('strong','file',(review.name||pos(f.i))+' · '+f.count+' 处'),el('code','muted',f.from+' → '+f.to)))
   for(const t of items)if(review.name||t.file===f.i)body.append(item(t,'preview'))
  }
  actions()
 }
 function draw(keep=false){
  if(!active)return
  const y=body.scrollTop
  top.replaceChildren();body.replaceChildren();foot.replaceChildren()
  if(screen!=='preview'){
   const tab=btn('相关位置','search',()=>run(async()=>{if(screen==='history')await load('refresh',{},!!prior)}),screen==='search'?'active':'tab')
   top.append(flex(line(tab,btn('联动记录','history',()=>run(history),screen==='history'?'active':'tab')),
    btn('刷新','refresh',()=>run(()=>screen==='history'?history():load('refresh',{},true)),'link')))
  }
  if(screen==='search')search()
  else if(screen==='history')records()
  else if(screen==='preview')stage()
  body.scrollTop=keep?y:0
 }
 body.append(note('正在读取本地文稿…'))
 run(async()=>{
  try{await load('init')}
  catch(e){body.replaceChildren(btn('重新打开','retry',()=>run(()=>load('init'))));throw e}
 })
 return ()=>{active=false;root.replaceChildren()}
}

if(typeof acquireVsCodeApi==='function'){
 const bridge=acquireVsCodeApi(),requests=new Map()
 let seq=0
 window.addEventListener('message',({data:r})=>{
  const pair=requests.get(r?.n)
  if(!pair)return
  requests.delete(r.n)
  if(r.error)pair.reject(new Error(r.error))
  else pair.resolve(r.value)
 })
 mountScience(document.querySelector('#science'),m=>new Promise((resolve,reject)=>{
  const n=++seq;requests.set(n,{resolve,reject});bridge.postMessage({n,m})
 }))
}
