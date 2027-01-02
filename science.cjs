'use strict'
// Local, advisory evidence. No classifier here has authority to accept or veto an edit.
const merge=require('./merge.cjs')
const spaced=s=>s.replace(/\\(?:,|;|!|:| )|~/g,' ').replace(/\s+/g,' ')
const labels={
  cat:'LSUN Cat',bedroom:'LSUN Bedroom',train:'训练集',valid:'验证集',test:'测试集',
  recovery:'完整恢复率',accuracy:'准确率',precision:'精确率',recall:'召回率',time:'时间',
  cost:'开销',rate:'嵌入率',delivery:'交付率',loss:'损失',images:'图像',messages:'消息',samples:'样本',
  mean:'均值',median:'中位数',per:'每类',total:'总计',by:'变化了',to:'变化到',
  up:'上升',down:'下降',negative:'否定',positive:'肯定',pp:'百分点',percent:'百分数',
  lt:'小于',le:'至多',gt:'大于',ge:'至少',eq:'恰好',base:'基线',ours:'本文方法',
  without:'不使用',with:'使用',random:'随机',dedup:'去重',conditional:'前置条件',lossless:'无损',
  cross:'跨设备',same:'同设备',top1:'Top-1',top5:'Top-5',min:'最小值',max:'最大值'
}
const rules=[
 ['data','cat',/LSUN[~\s-]*Cat\b|\bCat\b|猫类/gi],
 ['data','bedroom',/LSUN[~\s-]*Bedroom\b|\bBedroom\b|卧室类/gi],
 ['data',null,/\b(?:FFHQ|CelebA(?:-HQ)?|ImageNet(?:-?\d+[Kk]?)?|COCO(?:\s*(?:2014|2017))?|CIFAR-?(?:10|100)|MNIST|Fashion-MNIST|DIV2K|Kodak|Cityscapes|VOC(?:\s*\d{4})?|SQuAD|GLUE|SVHN|TinyImageNet|WMT\d{2})\b/gi],
 ['split','valid',/验证(?:集|数据|样本|图像|阶段)|\b(?:validation|dev|valid)(?:[-~ ](?:data|set|split|samples?|images?|subset|partition))?\b/gi],
 ['split','train',/训练(?:集|数据|样本|图像|阶段)|\btrain(?:ing)?(?:[-~ ](?:data|set|split|samples?|images?|subset|partition))?\b/gi],
 ['split','test',/测试(?:集|数据|样本|图像|阶段)|\btest(?:ing)?(?:[-~ ](?:data|set|split|samples?|images?|subset|partition))?\b/gi],
 ['metric','recovery',/(?:完整|准确|精确|整条|整消息)?(?:恢复|还原)(?:率|准确率|比例)|恢复了?(?=\s*[\d.]+\s*[%％])|\b(?:recovery|recover(?:ed|s)?|restoration)(?:[-~ ]rate)?\b/gi],
 ['metric','accuracy',/准确率|正确率|\baccuracy\b/gi],
 ['metric','recall',/召回率|\brecall\b/gi],
 ['metric','precision',/精确率|\bprecision\b/gi],
 ['metric','time',/耗时|时延|延迟|用时|时间|\b(?:time|runtime|timing|latency|duration|delay)\b/gi],
 ['metric','rate',/嵌入率|载荷|嵌入(?=[^\n。]{0,12}(?:位|比特))|\b(?:embedding rate|payload|embedding)\b/gi],
 ['metric','delivery',/交付(?:率|量)?|\b(?:delivery|delivered|delivering|deliver)\b/gi],
 ['metric','loss',/损失|\bloss\b/gi],
 ['metric',null,/\b(?:FID|KID|BER|BPP|PSNR|SSIM|MSE|RMSE|MAE|LPIPS|AUC|F1|FNR|FPR|TPR|ROC-AUC|AUROC|mAP|mIoU|BLEU|WER|CER|IoU)\b/g],
 ['metric','BER',/误码率|\bbit error rate\b/gi],
 ['object','images',/图像|图片|照片|\b(?:images?|pictures?|photographs?|photos?)\b/gi],
 ['object','messages',/消息|\bmessages?\b/gi],
 ['object','samples',/样本|\bsamples?\b/gi],
 ['stat','mean',/均值|平均|\b(?:means?|average|averaged|avg)\b/gi],
 ['stat','median',/中位(?:数|值)?|\bmedian\b/gi],
 ['stat','min',/最小(?:值)?|\bminimum\b/gi],
 ['stat','max',/最大(?:值)?|\bmaximum\b/gi],
 ['scope','per',/每[个各一]*类(?:别)?|各类(?:别)?|\b(?:per|each|every)[\s~-]+(?:class|category|group)\b/gi],
 ['scope','total',/总计|总共|合计|一共|共计|总数|\b(?:in total|a total of|overall|altogether|total of)\b/gi],
 ['method','base',/基线(?:法)?|\bbaseline\b/gi],
 ['method','ours',/本文方法|我们的方法|\bours\b/gi],
 ['method','Single',/单表(?:法|完整)|\bsingle[- ]table\b|\bSingle(?= (?:method|baseline|model|exact|[&\\])|$)/g],
 ['method',null,/\b(?!(?:ImageNet|FFHQ|LSUN|CIFAR|COCO|JPEG|BSDS|TinyImageNet|CelebA|SQuAD|PSNR|LPIPS|ImageNetV2)\b)(?:[A-Z]{2,}[a-z][a-zA-Z]+|[A-Z][a-z]+[A-Z][A-Za-z]{2,}|[A-Z]{2,}\-\w+\d)\b/g],
 ['setup','cross',/跨设备|\bcross[- ]device\b/gi],
 ['setup','same',/同设备|\bsame[- ]device\b/gi],
 ['rank','top1',/\btop[-~ ]?1\b/gi],
 ['rank','top5',/\btop[-~ ]?5\b/gi],
 ['condition','without',/不使用|不采用|没有使用|未使用|未采用|无须|无需|不含|去掉|\b(?:without|excluding|no longer|not (?:using|use|used|require)|no (?:additional |extra )?(?:training|data|fine.tuning|labels?))\b/gi],
 ['condition','with',/(?<!未|不|没有)(?:采用|使用)|\b(?:with|using|uses?)\b/gi],
 ['conditional','conditional',/仅当|如果|若|在[^，。\n]{1,22}(?:条件下|时)|\b(?:only if|provided that|when|unless|if)\b/gi],
 ['qualifier','lossless',/无损|\blossless(?:ly)?\b/gi],
 ['qualifier','random',/随机|\brandom(?:ly|ized)?\b|\bat random\b/gi],
 ['qualifier','dedup',/去重|(?:移除|去除|删除|排除|剔除)重复|\b(?:deduplicat\w*|(?:remov\w*|exclud\w*|eliminat\w*) duplicates?)\b/gi],
 ['neg','negative',/没有|未(?:使用|采用|进行|增加|降低|提高|恢复|超过|报告|包含|发现|提供)|不(?:再|使用|采用|含|需要|会|能|可|一致|显著|依赖|做|保证|足以|报告|一定|需要|包含|提供|涉及|存在|要求)|无需|无(?:法|须|有效|可用|额外)|并非|均未|均不|\b(?:not|never|no|without|neither|cannot|fails? to|lack(?:ing|s|ed)?|unavailable|exclude[ds]?)\b/gi]
]
const rawNum=String.raw`[+\-−]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+\-]?\d+)?`
const numericRE=new RegExp('(?<![A-Za-z0-9_.])'+rawNum+'(?![0-9_])','gu')
const unitRules=[
 ['pp',1,/^(?:个百分点|百分点|percentage[\s-]+points?\b|percent[\s-]+points?\b|p\.?p\.?(?![a-z]))/i],
 ['percent',1,/^(?:\\?%|％|percent(?:age)?\b|per cent\b)/i],
 ['time',0.000001,/^(?:微秒|(?:μs|µs|us|microseconds?)\b)/i],
 ['time',0.001,/^(?:毫秒|(?:ms|milliseconds?|msec)\b)/i],
 ['time',1,/^(?:秒|(?:s|sec|secs|seconds?)\b)/i],
 ['time',60,/^(?:分钟|(?:min|minutes?)\b)/i],
 ['time',3600,/^(?:小时|(?:h|hours?)\b)/i],
 ['bpp',1,/^(?:比特\/像素|位\/像素|(?:bpp|bits? per (?:RGB )?pixel)\b)/i],
 ['bits',1,/^(?:比特|位(?:消息)?|bits?\b)/i],
 ['bits',1000,/^kbits?\b/i],['dB',1,/^dB\b/i],
 ['bytes',1,/^(?:字节|bytes?\b|B\b)/],['bytes',1024,/^KiB\b/],['bytes',1048576,/^MiB\b/],
 ['bytes',1000,/^kB\b/],['bytes',1000000,/^MB\b/],['bytes',1000000000,/^GB\b/],
 ['frequency',1,/^Hz\b/i],['frequency',1000,/^kHz\b/i],['frequency',1000000,/^MHz\b/i],
 ['length',1,/^(?:米|met(?:er|re)s?\b|m\b)/i],['length',0.01,/^(?:厘米|cm\b)/i],['length',0.001,/^(?:毫米|mm\b)/i],
 ['mass',1,/^(?:千克|公斤|kg\b)/i],['mass',0.001,/^(?:克|g\b)/i]
]
const normalizeNumber=s=>Number(s.replace(/,/g,'').replace('−','-'))
const equal=(n,m)=>n===m||Math.abs(n-m)<=Number.EPSILON*8*Math.max(Math.abs(n),Math.abs(m))
const normalized=t=>t.unit==='time'||t.unit==='bits'||t.unit==='bytes'||t.unit==='mass'||t.unit==='length'||t.unit==='frequency'?t.num*t.scale:t.num
const sameValue=(x,y)=>equal(normalized(x),normalized(y))
const like=(x,y)=>sameValue(x,y)&&x.unit===y.unit
function unitAt(s){
 const start=s.match(/^(?:(?:\s|~)|\\(?:[,!;: ]|quad\b))*/)[0]
 for(const [id,scale,pattern] of unitRules){
  const m=pattern.exec(s.slice(start.length))
  if(m)return {unit:id,scale,suffix:m[0],gap:start}
 }
 return {unit:'',scale:1,suffix:'',gap:''}
}
function numbers(text){
 const found=[]
 for(const m of text.matchAll(numericRE)){
  let raw=m[0],at=m.index
  if(at&&raw[0]==='-'&&/[\dA-Za-z-]/.test(text[at-1])){raw=raw.slice(1);at++}
  if(!raw||!Number.isFinite(normalizeNumber(raw)))continue
  const next=text.slice(at+raw.length,at+raw.length+50)
  const u=unitAt(next)
  if(!u.unit&&/^[a-zA-Z]/.test(next))continue
  if(/(?:^|\b)(?:top[- ]?|fig(?:ure)?\.?\s*|tab(?:le)?\.?\s*|eq\.?\s*|sec(?:tion)?\.?\s*|[a-z]+-)$/.test(text.slice(Math.max(at-20,0),at).toLowerCase()))continue
  if(/^(st|nd|rd|th)\b/.test(next))continue
  const near=spaced(text.slice(Math.max(0,at-50),at))
  if(u.unit==='bits'&&/每(?:个)?像素(?:完整)?(?:嵌入|交付|携带|承载)?\s*$/.test(near))u.unit='bpp'
  const end=at+raw.length
  const t={raw,at,end,num:normalizeNumber(raw),...u}
  t.bound=bound(near)
  t.delta=changeType(near)
  t.shown=raw+(u.suffix?u.gap+u.suffix:'')
  const prev=found.at(-1)
  if(prev&&/^\s*(?:--?|至|到|to|and|和|与|–|—|～|~)\s*$/i.test(text.slice(prev.end+prev.suffix.length+prev.gap.length,at))){
    const between=text.slice(prev.end,at)
    if(!/and|和|与/i.test(between)||/between\s*$/i.test(text.slice(0,prev.at))){
      if(!prev.unit&&u.unit){prev.unit=u.unit;prev.scale=u.scale}
      prev.range='lower';t.range='upper'
    }
  }
  found.push(t)
 }
 return found
}
function bound(prefix){
 const s=prefix.trimEnd().replace(/(最多|最少|至少|至多)\s*(?:可|可以|能)?(?:恢复|纠正|允许|处理|使用|选择|采样|提取|包含|容纳|携带|保留|需要|重试|增加|减少|删除|达到|观察到)$/,'$1').replace(/(at most|at least)\s+(?:another|about|up to)$/i,'$1')
 for(const [key,re] of [
  ['ge',/(?:至少|最少|不低于|不小于|不少于|大于等于|>=|≥|\\geq?|at least|not (?:less|lower) than|no (?:less|fewer) than|greater than or equal to)$/i],
  ['le',/(?:至多|最多|不超过|不高于|不大于|小于等于|<=|≤|\\leq?|at most|up to|no (?:more|greater) than|not (?:more|greater) than|does not exceed|less than or equal to)$/i],
  ['lt',/(?:小于|低于|少于|不足|<|\\lt|less than|fewer than|below|under)$/i],
  ['gt',/(?:大于|高于|多于|超过|>|\\gt|more than|greater than|above|over|exceeds?)$/i],
  ['eq',/(?:恰好|正好|仅为|exactly)$/i]]){
  if(re.test(s))return key
 }
 return ''
}
function changeType(prefix){
 const m=/(提高|增加|提升|上升|升高|增长|上涨|提|升|降低|减少|下降|降|减小|increas\w*|improv\w*|grow\w*|grew|rais\w*|rose|ris\w*|fell|decreas\w*|reduc\w*|dropp?\w*|declin\w*|lower\w*|fall\w*)\s*(?:(?:了|到|至|by|to)\s*)?$/i.exec(prefix)
 if(m)return {dir:/^(降|减|下|fell|decreas|reduc|dropp?|declin|lower|fall)/i.test(m[1])?'down':'up',how:/(?:到|至|\bto)\s*$/i.test(prefix)?'to':/(?:了|\bby)\s*$/i.test(prefix)||/[\u4e00-\u9fff]/.test(m[1])?'by':''}
 if(/(?:达到|升至|降至|\breached|\bto)\s*$/i.test(prefix))return {how:'to'}
 if(/\bby\s*$/i.test(prefix))return {how:'by'}
 return {}
}

const tag=x=>labels[x]||x
function terms(s){
 const a=[]
 for(const [field,name,re] of rules)for(const m of s.matchAll(re)){
  const id=name||(field==='data'?m[0].toUpperCase().replace(/[-\s]/g,''):m[0])
  if(field==='method'&&/^(?:LaTeX|BibTeX|TikZ|OpenAI|ReLU|PyTorch|GitHub|SyncTeX)$/i.test(id))continue
  a.push({field,id,at:m.index,end:m.index+m[0].length,raw:m[0]})
 }
 // Explicit experiment names (Dataset A, 数据集 A, model B) need not be in
 // the built-in vocabulary. Do not treat articles or units as identifiers.
 for(const m of s.matchAll(/(?:\b(?:[Dd]ataset|[Cc]ohort|[Mm]ethod|[Mm]odel|[Gg]roup|[Ff]old)\b|数据集|队列|方法|模型|组别|分组|折)[\s~:-]*([A-Z](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?|\d+)(?![A-Za-z0-9_])/g)){
   const raw=m[1],name=m[0].slice(0,-raw.length)
   const f=/dataset|数据集/i.test(name)?'data':/fold|折/i.test(name)?'fold':/group|cohort|队列|组/i.test(name)?'cohort':'method'
   if(/^(?:The|An|For|On|In|And|With|Is|Are|From|To|Using|By|Of|We|Our|It|At|As|Has|This|Which|That)$/.test(raw))continue
   const at=m.index+m[0].length-raw.length
   if(a.some(x=>x.at<at+raw.length&&x.end>at&&['data','metric','method'].includes(x.field)))continue
   a.push({field:f,id:(f==='method'?'方法 ':f==='fold'?'折 ':f==='data'?'数据集 ':'分组 ')+raw,at:m.index,end:m.index+m[0].length,raw:m[0]})
 }
 return a.sort((x,y)=>x.at-y.at)
}
function segments(s){
 const out=[]
 let start=0
 const add=end=>{
   const raw=s.slice(start,end),v=raw.trim()
   if(v)out.push({at:start+raw.indexOf(v),s:v})
   start=end
 }
 for(const m of s.matchAll(/[。；！？;!?]|\.(?=\s|$)|\r?\n/g)){
   if(m[0]==='.'&&/\b(?:Fig|Tab|Eq|Sec|al|etc|Dr|No|vs|e\.g|i\.e|[A-Z])\.$/i.test(s.slice(Math.max(0,m.index-7),m.index+1)))continue
   add(m.index+m[0].length)
 }
 add(s.length)
 return out
}
const distinct=rows=>[...new Set(rows)]
const fields=['data','cohort','fold','metric','split','stat','scope','object','method','setup','rank','condition']
function roles(list){
 const r={}
 for(const k of fields){
  const ids=distinct(list.filter(x=>x.field===k).map(x=>x.id))
  if(ids.length===1)r[k]=ids[0]
 }
 return r
}
function bind(t,ns,tags,s){
 const r={}
 for(const k of fields){
  let items=tags.filter(x=>x.field===k)
  if(k==='stat'||k==='scope'||k==='condition'){
   const clause=x=>s.slice(0,x.at).split(/，|,(?!\d)|\b(?:but|whereas|while)\b/i).length
   if(ns.length>1)items=items.filter(x=>clause(x)===clause(t))
   if(k==='stat'&&items.length===1&&items[0].at>t.at&&/\b(?:and|while)\b|并|且/i.test(s.slice(t.end,items[0].at)))continue
  }
  if(k==='method'&&items.length>1){
   // "Method A raises X from 4% with a single table to 90%".
   // The comparator governs the baseline only, not the ensuing result.
   const single=items.find(x=>x.id==='Single')
   const rest=items.filter(x=>x.id!=='Single')
   if(single&&rest.length===1){
    const here=s.slice(0,t.at)
    const by=/^(\s*\\?%|\s*％)?\s*(?:with|using|for)\s+(?:a |the )?single[- ]table\b/i.test(s.slice(t.end))
    if(by||/从单表法?的?\s*$/.test(here)){r[k]='Single';continue}
    if(/(?:从单表法?[^。]{0,85}(?:提至|升至|增至|降至|到)|\bfrom\b.{0,50}\bsingle[- ]table\s+to\b)/i.test(here)){
     r[k]=rest[0].id;continue
    }
   }
   const start=items.find(m=>m.at<s.indexOf('从'))
   if(start&&/从[^，。]{0,60}(?:提至|升至|增至|降至|到)\s*$/.test(s.slice(0,t.at))){r[k]=start.id;continue}
  }
  if(!items.length)continue
  const ids=distinct(items.map(x=>x.id))
  if(ids.length===1){r[k]=ids[0];continue}
  const left=items.filter(x=>x.end<=t.at).at(-1)
  const right=items.find(x=>x.at>=t.end)
  if(/分别|\brespectively\b/i.test(s)&&items.length===ns.length&&
   (items.at(-1).end<=ns[0].at||items[0].at>=ns.at(-1).end)){
    r[k]=items[ns.indexOf(t)].id
    continue
  }
  if(!left||!right){
    // Multiple unqualified entities before a single number are ambiguous.
    if(items.length>1&&(ns.length===1||items.at(-1).end<=ns[0].at||items[0].at>=ns.at(-1).end))continue
    r[k]=(left||right)?.id
    continue
  }
  const pre=s.slice(left.end,t.at),post=s.slice(t.end,right.at)
  const switcher=/[，,;；]|\b(?:and|whereas|but|while|versus|vs)\b|以及|而|和|与/i
  if(switcher.test(pre)!==switcher.test(post)){r[k]=switcher.test(pre)?right.id:left.id;continue}
  if(/^(?:\\?%|％)?\s*(?:on|for|in)\s*$/i.test(post)){r[k]=right.id;continue}
  if(!switcher.test(pre)&&pre.length<post.length+6)r[k]=left.id
 }
 return r
}
function profile(s){
 const tags=terms(s), ns=numbers(s)
 if(ns.length>240||tags.length>440){
  for(const n of ns)n.context={ambiguous:true}
 }else for(const n of ns)n.context=bind(n,ns,tags,s)
 return {s,tags,ns}
}
const vals=(f,k)=>distinct(f.tags.filter(t=>t.field===k).map(t=>t.id))
const one=(f,k)=>{const ids=vals(f,k);return ids.length===1?ids[0]:''}
const roleKeys=['data','cohort','fold','metric','split','object','method','stat','setup','scope','rank']
function conflicts(a,b,keys=roleKeys){
 return keys.filter(k=>a[k]&&b[k]&&a[k]!==b[k])
}
function common(a,b,keys=roleKeys){
 return keys.filter(k=>a[k]&&a[k]===b[k])
}
function strip(s){
 return (s||'').replace(/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|includegraphics|url|input|begin|end|bibliography|bibitem)\*?(?:\[[^\]]*\])*\{[^{}]*\}/g,' ').replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])*\$/g,' ').replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g,' ').replace(/[{}]/g,' ')
}
function facts(s){
 const text=strip(s)
 const parts=segments(text).map(x=>profile(x.s))
 return {s:text,parts,tags:parts.flatMap(x=>x.tags),ns:parts.flatMap(x=>x.ns)}
}
const nearRole=['data','cohort','fold','metric','split','rank','object']
const contextText=c=>distinct(['data','cohort','fold','split','metric','rank','object'].map(k=>tag(c[k])).filter(Boolean)).join(' · ')
function fractionEquivalent(a,b){
 const [pct,rate]=a.unit==='percent'?[a,b]:[b,a]
 if(pct.unit!=='percent'||rate.unit||rate.num<0||rate.num>1||pct.delta.how==='by'||rate.delta.how==='by')return false
 return ['accuracy','precision','recall','BER','recovery','AUC'].includes(pct.context.metric||rate.context.metric)&&equal(rate.num*100,pct.num)
}
function pairNumber(n,list){
 const nearest=list.filter(q=>!conflicts(n.context,q.context,nearRole).length)
 if(!nearest.length)return
 const ordered=nearest.map(t=>({t,score:common(n.context,t.context,nearRole).length*4+Number(n.range&&t.range===n.range||false)*3+Number(t.unit===n.unit)+Number(sameValue(n,t))*2})).sort((a,b)=>b.score-a.score)
 if(ordered[1]?.score===ordered[0]?.score)return
 return ordered[0].t
}
// Only surface a mismatch introduced or exposed by this edit. Older stylistic
// differences in untouched material should not turn every save into a warning.
function audit({beforeNote='',note='',beforeEn='',en='',mode='gentle'}={}){
 if(mode==='off'||!note.trim()||!en.trim()||note.length>40000||en.length>40000)return []
 const zh=facts(note),en2=facts(en),c=facts(beforeNote),e=facts(beforeEn)
 if(Math.max(zh.ns.length,en2.ns.length,c.ns.length,e.ns.length)>160)return []
 const hints=[],single=new Set()
 function warn(id,title,line){
  if(single.has(id))return
  single.add(id);hints.push({id,title,text:line})
 }
 const compare=(key,title)=>{
   const a=one(zh,key),b=one(en2,key),old=one(c,key),prev=one(e,key)
   if(a&&b&&a!==b&&(old!==a||b!==prev)&&(key!=='condition'||mode==='all'||beforeNote||beforeEn))warn(key,title,'中文为“'+tag(a)+'”，英文为“'+tag(b)+'”。')
   if(!b&&a&&['stat','scope','split','data','setup'].includes(key)&&((beforeNote&&old!==a)||(prev===a&&old===a)))warn(key,title,'英文中未识别到“'+tag(a)+'”，请确认是否已有等价表达。')
 }
 for(const [key,title] of [['stat','统计量'],['scope','数量范围'],['data','数据集'],['split','数据划分'],['setup','实验条件'],['rank','排名口径'],['condition','使用条件'],['fold','交叉验证折'],['cohort','样本分组']])compare(key,title)
 const has=(f,k)=>f.tags.some(x=>x.field===k)
 const sg=(f)=>has(f,'neg')&&!/(?:no (?:less|more|fewer|greater) than|not (?:less|more|greater|lower) than|未超过|没有超过)/i.test(f.s)
 const recent=!!(beforeNote||beforeEn)
 const short=Math.max(zh.parts.length,en2.parts.length)<=1&&zh.s.length<=50&&en2.s.length<=125
 const explainAbsence=mode==='all'||recent||short
 if(explainAbsence&&sg(zh)!==sg(en2)&&(sg(zh)!==sg(c)||sg(en2)!==sg(e))&&
  !/\b(?:not only|no more than|not less than|no fewer than)\b|不仅|不但/i.test(note+' '+en)){
  warn('neg','否定语义',(sg(zh)?'中文含否定，英文未发现对应表达。':'英文含否定，中文未发现对应表达。')+'请核对结论方向。')
 }
 if(explainAbsence&&has(zh,'conditional')&&!has(en2,'conditional')&&(!has(c,'conditional')||has(e,'conditional')))warn('when','前置条件','中文有条件限定，英文未识别到相应限定。请核对适用范围。')
 for(const n of zh.ns){
  const target=pairNumber(n,en2.ns),old=pairNumber(n,c.ns)
  const prefix=contextText(n.context), desc=prefix?prefix+' · ':''
  if(!target){
   if(!en2.ns.some(t=>like(t,n))&&!c.ns.some(t=>like(n,t))&&beforeNote)warn('missing','新增数值',desc+'英文未识别到中文新增的 '+n.shown+'，可检查文字数字或换算。')
   continue
  }
  const prev=pairNumber(target,e.ns)
  const stamp=t=>t?[normalized(t),t.unit,t.bound,t.delta.how,t.delta.dir,t.range].join('|'):''
  if(stamp(old)===stamp(n)&&stamp(target)===stamp(prev))continue
  const qty=desc+'中文 '+n.shown+'，英文 '+target.shown+'。'
  if(n.unit&&target.unit&&n.unit!==target.unit){
   if(['pp','percent'].includes(n.unit)&&['pp','percent'].includes(target.unit))warn('points','百分数与百分点',qty+'相对变化与两次百分数之差需区分。')
   else warn('unit','计量单位',qty+'请核对量纲。')
  }else if(!sameValue(n,target)&&!fractionEquivalent(n,target)&&(!zh.ns.some(x=>like(x,target))||!en2.ns.some(x=>like(x,n))||prefix)){
   warn('number','数值与对象',qty+'请确认数值与实验对象对应。')
  }else if(n.unit==='percent'&&!fractionEquivalent(n,target)&&!target.unit&&!/\b(?:percent|rate of)\b/i.test(en)&&prev?.unit==='percent')warn('unit','百分号',qty+'英文似乎缺少百分号。')
  if(n.bound!==target.bound&&(n.bound||target.bound)&&(n.bound!==old?.bound||target.bound!==prev?.bound)){
   warn('bound','上下界',desc+'中文为“'+(tag(n.bound)||'未限定')+'”，英文为“'+(tag(target.bound)||'未限定')+'”。')
  }
  if(n.delta.how&&target.delta.how&&n.delta.how!==target.delta.how)warn('delta','变化量与终值',desc+'中文表示“'+tag(n.delta.how)+'”，英文表示“'+tag(target.delta.how)+'”。')
  if(n.delta.dir&&target.delta.dir&&n.delta.dir!==target.delta.dir)warn('direction','变化方向',desc+'中文表示“'+tag(n.delta.dir)+'”，英文表示“'+tag(target.delta.dir)+'”。')
  if(n.range&&target.range&&n.range!==target.range)warn('range','范围端点',qty+'请核对区间上下界。')
 }
 for(const [k,title] of [['metric','指标名'],['qualifier','附加条件']]){
  const now=vals(zh,k),was=vals(c,k),next=vals(en2,k),last=vals(e,k)
  const missing=now.filter(id=>!next.includes(id)&&(!was.includes(id)&&beforeNote||last.includes(id)))
  if(missing.length&&!(k==='metric'&&['delivery','rate'].includes(missing[0])&&!next.length))warn(k,title,'建议中尚未识别到“'+missing.map(tag).join('、')+'”。请核对是否使用了等价表达。')
 }
 return hints.slice(0,mode==='all'?12:3)
}
function notes(input){
 return audit(input).map(x=>'事实提示 · '+x.title+' · '+x.text)
}
const safeProse=/^[\p{L}\p{M}\p{N} .,\-+−/µμ·()–]+$/u
function validTerm(t){
 return typeof t==='string'&&t===t.trim()&&t.length>0&&t.length<=72&&safeProse.test(t)&&/[\p{L}\p{N}]/u.test(t)
}
// Short changes for the local linkage picker. Do not put this index into a prompt.
function changes(before,after){
 if(!before||!after||before===after||before.length>60000||after.length>60000)return []
 const edits=merge.differences(before,after),found=[]
 for(const x of edits){
   const left=numbers(x.old),right=numbers(x.new)
   if(left.length===1&&right.length===1&&left[0].raw!==right[0].raw){
    const a=left[0],b=right[0]
    if(a.unit===b.unit&&a.scale===b.scale&&validTerm(a.raw)&&validTerm(b.raw))
     found.push({from:a.raw,to:b.raw,at:x.from+b.at,before:x.oldFrom+a.at,numeric:true})
    continue
   }
   if(!validTerm(x.old)||!validTerm(x.new)||x.old===x.new)continue
   const numeric=s=>numbers(s).some(t=>t.raw===s)
   const values=numeric(x.old)&&numeric(x.new)
   if(!values&&([x.old,x.new].some(y=>y.length>52||y.split(/\s+/).length>5||numbers(y).length>0)))continue
   if(!values&&(!/[\p{L}]/u.test(x.old)||!/[\p{L}]/u.test(x.new)))continue
   if(!values&&(/^(?:a|an|to|of|in|yet|on|at|for|we|is|are|was|were|has|have|the|this|these|that|those|its|and|it|our|their|with|from)$/i.test(x.old)||x.old.toLowerCase()===x.new.toLowerCase()))continue
   found.push({from:x.old,to:x.new,at:x.from,before:x.oldFrom,numeric:values})
 }
 return found.sort((a,b)=>Number(b.numeric)-Number(a.numeric)).slice(0,12)
}
// Only a two-sided, explicitly selected change to an aligned pair can become
// the new shared base. Preserve independent edits, including any prior locks.
function linked(ref,before,after){
 if(!ref||ref.unconfirmed||ref.en!==before.en||ref.note!==before.note||before.en===after.en||before.note===after.note)return ref
 const edits=merge.differences(before.en,after.en)
 const authored=(ref.authored||[]).map(pin=>merge.forward(pin,edits,after.en)).filter(Boolean)
 const next={...ref,note:after.note,en:after.en}
 if(authored.length)next.authored=authored
 else delete next.authored
 delete next.lastChange
 return next
}
const prompt='Preserve scientific roles. Match numbers to the correct metric, population, data split and condition, even if clauses are reordered. Distinguish totals from per-class counts, a change by from a final value of, percentages from percentage points, means from medians, bounds, units and negation. Keep existing LaTeX escapes. Do not change related statements outside the requested passage.'
module.exports={audit,linked,notes,changes,terms,roles,numbers,unitAt,normalizeNumber,normalized,like,sameValue,equal,profile,segments,common,conflicts,tag,validTerm,contextText,roleKeys,strip,prompt}
