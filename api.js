'use strict'
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {buildPrompt}=require('./codex')
const {restore}=require('./sentences')
const manifest=require('./package.json')
const official='https://opencode.ai/zen/go/v1'
const session=randomUUID()
function endpoint(input){
 let u
 try{u=new URL(input.trim())}catch{throw Error('请填写有效的 API 地址。')}
 if(u.username||u.password||u.search||u.hash||
    !(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))
  throw Error('请使用 HTTPS 或回环地址，不要在 URL 中包含密钥、查询或片段。')
 return u.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
}
const secretId=base=>'texBilingual.apiKey:'+endpoint(base)
function dshKey(text){
 // Read only the simple scalar in DSH's refs section. Never evaluate YAML tags.
 const section=text.replace(/^\uFEFF/,'').split(/^refs:\s*$/m)[1]?.split(/^\S/m)[0]
 const match=section?.match(/^  ["']?(?:OPENCODE_GO_API_KEY|OPENCODEGO_API_KEY)["']?:[ \t]*["']?([a-zA-Z0-9_.-]+)["']?[ \t]*\r?$/m)
 return match?.[1]
}
async function credentials(opts,secrets){
 const base=endpoint(opts.apiBaseUrl)
 let key
 if(opts.keySource==='dsh'){
  if(base!==official)throw Error('DSH 订阅仅可用于 OpenCode Go 官方地址。请为新地址设置独立 API 密钥。')
  try{key=dshKey(await fs.readFile(path.join(os.homedir(),'.dsh','.credentials.yaml'),'utf8'))}catch{}
  if(!key)throw Error('无法读取 DSH 的 OpenCode Go 订阅。请检查 DSH 登录或设置独立 API 密钥。')
 }else if(opts.keySource==='secret')key=await secrets.get(secretId(base))
 if(!key||!/^[!-~]+$/.test(key))throw Error('请先为该 API 地址设置有效密钥。')
 return {base,key}
}
function reasoning(model,effort){
 if(effort==='default')return {}
 if(!['none','low','high','max'].includes(effort))throw Error('未知的推理强度。')
 if(/(^|\/)deepseek-(?:v4|flash|pro)/i.test(model))
  return effort==='none'?{thinking:{type:'disabled'}}:{thinking:{type:'enabled'},reasoning_effort:effort}
 return {reasoning_effort:effort}
}
function post(base,key,body,signal,object=false){
 require('./studio/privacy.cjs').guard()
 const url=new URL(base+'/chat/completions')
 const client=require(url.protocol==='https:'?'node:https':'node:http')
 return new Promise((resolve,reject)=>{
  const headers={'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
    Authorization:'Bearer '+key,'User-Agent':'TeX-Bilingual-Writer/'+manifest.version}
  if(base===official)headers['x-opencode-session']=session
  let done=false,timer
  const finish=(error,data)=>{
   if(done)return
   done=true;clearTimeout(timer)
   if(error)reject(Error(error))
   else resolve(data)
  }
  const req=client.request(url,{method:'POST',headers,signal},resp=>{
   const status=resp.statusCode
   if(status!==200)return require('./studio/connection.cjs').rejectResponse(resp,base,finish)
   let raw=''
   resp.setEncoding('utf8')
   resp.on('error',()=>finish('接收 API 响应失败。'))
   resp.on('data',s=>{raw+=s;if(raw.length>2000000){finish('API 响应过大。');resp.destroy()}})
   resp.on('end',()=>{
    try{
     const reply=JSON.parse(raw).choices[0]
     if(reply.finish_reason!=='stop')return finish('模型未正常完成，请减少选区或调整推理强度。')
     const data=JSON.parse(reply.message.content)
      finish(null,object?data:data.items)
    }catch{finish('模型未返回有效 JSON。请检查模型是否支持结构化回复。')}
   })
  })
  req.on('error',e=>finish(signal?.aborted?'已取消同步。':'连接 API 失败，请检查网络或代理设置。'+(e.code||'')))
  timer=setTimeout(()=>{finish('API 请求超过 150 秒。');req.destroy()},150000)
  req.end(body)
 })
}
async function request(prompt,options,secrets,signal){
 require('./studio/privacy.cjs').guard()
 const {base,key}=await credentials(options,secrets)
 const model=options.model==='custom'?options.customModel.trim():options.model
 if(!model)throw Error('请填写自定义模型 ID。')
 const idx=prompt.lastIndexOf('\n')
 const instruction=prompt.slice(0,idx)+'\nReturn only the requested unit for each id. Respect the special insert/remove output rules. Return a JSON object using this schema. Escape LaTeX backslashes in JSON.\n'+JSON.stringify(require('./reply.json'))
 const body=JSON.stringify({model,messages:[{role:'system',content:instruction},{role:'user',content:prompt.slice(idx+1)}],
  ...reasoning(model,options.reasoningEffort),response_format:{type:'json_object'},stream:false})
 return post(base,key,body,signal)
}
async function translate(job,terms,options,secrets,signal){
 const rows=await request(buildPrompt(job.units,terms,options.reference),options,secrets,signal)
 return restore(job,rows,terms)
}
module.exports={post,official,endpoint,credentials,reasoning,secretId,dshKey,translate,request}
