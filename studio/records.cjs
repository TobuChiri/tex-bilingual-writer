'use strict'
// Strict local tabular input, no spreadsheet formulas and no executable values.
// Numeric values are stored in base units. Display units are kept separately.
const {createHash}=require('node:crypto')
const fields={
 revision:['revision','version','rev','epoch','版本','修订版','修订'],
 run:['run','run_id','experiment','experiment_id','experiment_name','实验','实验名','实验编号','实验组'],
 collection:['collection','dataset','data','group','corpus','集合','数据集','组别','分组'],
 split:['split','subset','partition','子集','子集名','划分','数据划分'],
 metric:['metric','measure','indicator','指标','度量','指标名'],
 value:['value','score','result','value_ratio','value_percent','数值','结果','值','比例','百分比'],
 unit:['unit','units','单位'],
 method:['method','model','algorithm','方法','模型','算法'],
 condition:['condition','setting','config','configuration','条件','设置','实验条件'],
 denominator:['denominator','n','sample_count','样本数','分母','样本量'],
 numerator:['numerator','hits','分子','命中数'],
 baseline:['baseline','reference_value','base','基线','基准值'],
 synthetic:['synthetic','模拟','示例']
}
const names={revision:'版本',run:'实验',collection:'数据集 / 组名',split:'划分',metric:'指标',value:'数值',unit:'单位',method:'方法',condition:'条件',denominator:'分母',numerator:'分子',baseline:'基线',synthetic:'示例'}
const dimensions=['run','collection','split','metric','method','condition']
const normalize=x=>String(x??'').normalize('NFKC').trim().toLowerCase()
const hash=s=>createHash('sha256').update(s).digest('hex')
function csv(input){
 const rows=[],text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
 const sep=text.split('\n',1)[0].includes('\t')?'\t':','
 let field='',line=1,start=1,row=[],quote=false,closed=false
 for(let i=0;i<=text.length;i++){
  const c=text[i]??'\n'
  if(quote){
   if(c==='"'&&text[i+1]==='"'){field+='"';i++}
   else if(c==='"'){quote=false;closed=true}
   else{field+=c;if(c==='\n')line++}
   continue
  }
  if(c===sep||c==='\n'){
   row.push(field.trim());field='';closed=false
   if(c==='\n'){
    if(row.some(Boolean))rows.push({line:start,row})
    line++;start=line;row=[]
   }
  }else if(c==='"'&&!field.length&&!closed)quote=true
  else if(closed&&!/\s/.test(c))throw Error('第 '+line+' 行的引号后缺少分隔符。')
  else field+=c
  if(rows.length>10001||row.length>128||field.length>65536)throw Error('表格过大。请限制在一万行、128 列以内。')
 }
 if(quote)throw Error('CSV 最后一行的引号未闭合。')
 const headers=rows.shift()?.row||[]
 if(rows.some(r=>r.row.length!==headers.length))throw Error('第 '+rows.find(r=>r.row.length!==headers.length).line+' 行的列数与表头不一致。')
 return {headers,items:rows.map(r=>({source:'第 '+r.line+' 行',fields:Object.fromEntries(headers.map((k,i)=>[k,r.row[i]]))}))}
}
function json(input){
 let data
 try{data=JSON.parse(input.replace(/^\uFEFF/,''))}catch{throw Error('JSON 格式无效，请使用记录数组。')}
 const key=['records','rows','results','data'].find(k=>Array.isArray(data?.[k]))
 const arr=Array.isArray(data)?data:key?data[key]:null
 if(!arr||arr.length>10000||arr.some(x=>!x||Array.isArray(x)||typeof x!=='object'))throw Error('请选择记录数组或含 records、rows、results、data 数组的 JSON。')
 const set=new Set()
 const items=arr.map((r,i)=>{
  const out=Object.create(null)
  for(const [k,v] of Object.entries(r)){
   if(v!==null&&typeof v==='object')continue
   if(typeof v==='string'&&v.length>65536)throw Error('单元格过长。')
   set.add(k);out[k]=String(v??'').trim()
  }
  return {source:(key||'$')+'['+i+']',fields:out}
 })
 return {headers:[...set],items}
}
function read(input,format){
 if(typeof input!=='string'||Buffer.byteLength(input)>5*1024*1024||input.includes('\0'))throw Error('请选择不超过 5 MiB 的 UTF-8 表格。')
 const table=format==='json'?json(input):csv(input)
 const {headers,items}=table
 if(!headers.length||headers.length>128||headers.some(k=>!k.trim()||k.length>120||['__proto__','prototype','constructor'].includes(k)))throw Error('表头含空白、特殊名称或过长字段。')
 if(new Set(headers.map(normalize)).size!==headers.length)throw Error('存在重复列名，请先区分列标题。')
 if(!items.length||items.length>10000)throw Error('请选择 1 到 10,000 行记录。')
 const mapping=Object.fromEntries(Object.entries(fields).map(([k,a])=>[k,a.map(t=>headers.find(h=>normalize(h)===t)).find(Boolean)||'']))
 return {...table,mapping,names}
}
const units={
 ratio:['ratio',1,'比例'],percent:['ratio',.01,'%'],pp:['point',1,'百分点'],number:['number',1,'数值'],count:['count',1,'个'],
 s:['time',1,'s'],ms:['time',.001,'ms'],us:['time',.000001,'μs'],min:['time',60,'min'],h:['time',3600,'h'],
 bit:['bits',1,'bit'],kbit:['bits',1000,'kbit'],mbit:['bits',1e6,'Mbit'],byte:['bits',8,'B'],kb:['bits',8000,'kB'],mb:['bits',8e6,'MB'],
 bpp:['bpp',1,'bpp'],db:['db',1,'dB'],px:['px',1,'px'],fps:['fps',1,'fps']
}
const symbols={
 ratio:['fraction','比例','小数','rate'],percent:['%','百分比','pct','百分率'],pp:['p.p.','percentage point','percentage points','百分点'],
 count:['int','integer','个','张','份','行','次','样本','批','枚','数量','计数'],number:['raw','score','数值','value','无','-',''],
 s:['sec','secs','second','seconds','秒'],ms:['millisecond','milliseconds','毫秒','msec'],us:['µs','μs','microsecond','微秒'],min:['minute','minutes','分钟','分'],h:['hours','hour','小时'],
 bit:['bits','比特','位'],kbit:['kbits','千比特'],mbit:['mbits','兆比特'],byte:['bytes','b','字节'],kb:['kbytes'],mb:['mbytes'],
 bpp:['bit/pixel','bits/pixel','bits per pixel','比特/像素','位/像素'],px:['pixels','pixel','像素']
}
function unit(name){
 const v=normalize(name).replace(/^\\/,'')
 const id=Object.hasOwn(units,v)?v:Object.keys(symbols).find(k=>symbols[k].includes(v))
 if(!id)throw Error('不认识单位“'+String(name).slice(0,40)+'”，可手选单位。')
 const [dim,factor,label]=units[id]
 return {id,dim,factor,label}
}
function numeric(raw){
 const s=String(raw??'').normalize('NFKC').replace(/−/g,'-').replace(/\\?%$/,'').trim()
 if(!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(s))throw Error('需要明确的十进制数值。')
 const n=Number(s.replaceAll(',',''))
 if(!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER)throw Error('数字超出处理范围。')
 return n
}
const identity=r=>JSON.stringify([...dimensions.map(k=>normalize(r[k])),r.unit.dim])
const fixed=(x,n=6)=>Number.isFinite(x)?Number(x.toFixed(n)):null
function ingest(table,override={},forced='auto'){
 const mapping=Object.fromEntries(Object.keys(fields).map(k=>[k,Object.hasOwn(override,k)?override[k]:table.mapping[k]]))
 if(!mapping.metric||!mapping.value)throw Error('至少需要选择指标列和数值列。')
 const chosen=Object.values(mapping).filter(Boolean)
 if(new Set(chosen).size!==chosen.length||chosen.some(c=>!table.headers.includes(c)))throw Error('字段映射不唯一，请为每项选择不同的列。')
 const records=[],warnings=[]
 for(const [i,it] of table.items.entries()){
  const get=k=>mapping[k]?it.fields[mapping[k]]||'':''
  try{
   const row=Object.fromEntries(dimensions.map(k=>[k,get(k)]))
   if(!row.metric||dimensions.some(k=>row[k].length>180)||get('revision').length>120)throw Error('缺少指标或实验条件过长。')
   const x=get('value'),v=numeric(x)
   const hint=normalize(mapping.value)
   const percent=/[%％]$/.test(x)
   const u=unit(forced!=='auto'?forced:get('unit')||(percent||['百分比','value_percent'].includes(hint)?'percent':['value_ratio','比例'].includes(hint)?'ratio':'number'))
   if(percent&&u.id!=='percent')throw Error('单元格使用百分数，单位列与之不符。')
   const base=v*u.factor
   const read=k=>get(k)?numeric(get(k)):null
   const denominator=read('denominator'),numerator=read('numerator'),baseline=read('baseline')
   const issues=[]
   if(denominator!==null&&(!Number.isSafeInteger(denominator)||denominator<=0))issues.push('分母必须为正整数')
   if(numerator!==null&&(!Number.isSafeInteger(numerator)||numerator<0||denominator!==null&&numerator>denominator))issues.push('分子超出计数范围')
   if(numerator!==null&&denominator>0&&u.dim==='ratio'){
    const digits=(x.match(/\.(\d+)/)?.[1]||'').length
    if(Math.abs(numerator/denominator-base)>.500001*u.factor*10**-digits)issues.push('分子、分母与所报数值不一致')
   }
   const r={...row,unit:u,raw:x,value:base,revision:get('revision')||'当前',source:it.source,
    synthetic:/^(?:true|yes|是|1)$/i.test(get('synthetic')),denominator,numerator,baseline:baseline==null?null:baseline*u.factor,issues}
   records.push({...r,id:i,key:identity(r)})
   warnings.push(...issues.map(v=>it.source+' · '+v))
  }catch(e){warnings.push(it.source+' · '+e.message)}
 }
 if(!records.length)throw Error(warnings[0]||'没有可识别的实验记录。')
 const revisions=[...new Set(records.map(x=>x.revision))]
 return {records,revisions,warnings,mapping,skipped:table.items.length-records.length}
}
function compare(db,from,to){
 if(!db.revisions.includes(from)||!db.revisions.includes(to))throw Error('请选择表中的版本。')
 const groups=new Map()
 for(const r of db.records){
  if(r.revision!==from&&r.revision!==to)continue
  if(!groups.has(r.key))groups.set(r.key,{a:[],b:[]})
  const t=groups.get(r.key)
  if(r.revision===from)t.a.push(r)
  if(r.revision===to)t.b.push(r)
 }
 const out=[]
 for(const [key,{a,b}] of groups){
  const x=a[0]||b[0],y=b[0]||a[0]
  const reason=a.length>1||b.length>1?'同一版本有多条同名记录，请映射方法、实验或条件列。':!a.length||!b.length?'两个版本中有一侧缺少同条件记录。':
   x.denominator!==y.denominator?'两次记录分母不同。':x.synthetic!==y.synthetic?'记录类型不同。':[...x.issues,...y.issues][0]||''
  const change=y.value-x.value
  const ratio=x.unit.dim==='ratio'
  const delta={absolute:fixed(change/x.unit.factor),points:ratio?fixed(100*change):null,
   relative:x.value>0?fixed(change/x.value*100):null}
  const changed=Math.abs(change)>1e-12*Math.max(1,Math.abs(y.value))||x.baseline!==y.baseline
  const title=dimensions.map(k=>x[k]).filter(Boolean).join(' / ')
  out.push({id:hash(JSON.stringify([from,to,key])).slice(0,24),old:x,next:y,title,reason,changed,delta,from,to,sources:[...new Set([...a,...b].map(z=>z.source))]})
 }
 return out.sort((a,b)=>Number(b.changed)-Number(a.changed)||Number(!!a.reason)-Number(!!b.reason))
}
module.exports={read,csv,json,ingest,compare,numeric,unit,units,fields,names,dimensions,fixed,normalize,identity,hash}
