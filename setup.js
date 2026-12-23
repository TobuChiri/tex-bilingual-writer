'use strict'
const {randomBytes}=require('node:crypto')
const api=require('./api')
const props=require('./package.json').contributes.configuration.properties
const field=k=>props['texBilingual.'+k]
const choices=k=>field(k).enum
const option=(k,value)=>{
 if(!choices(k).includes(value))throw Error('请选择有效的推理强度。')
 return value
}
function modelId(s,optional=false){
 if(typeof s!=='string'||(!optional&&!s.trim())||s.length>180||/[\s?#&@]/.test(s.trim())||/^(sk-|ghp_|github_pat_)/i.test(s.trim()))throw Error('请填写模型 ID。密钥只填在密码框中。')
 return s.trim()
}
function changes(input){
 if(input.source==='codex')return {codexModel:modelId(input.model,true),codexEffort:option('codexEffort',input.effort),provider:'codex'}
 if(!['dsh','secret'].includes(input.source))throw Error('请重新选择来源。')
 const apiBaseUrl=input.source==='dsh'?api.official:api.endpoint(input.url)
 const id=modelId(input.model)
 const model=id!=='custom'&&choices('model').includes(id)?id:'custom'
 return {apiBaseUrl,keySource:input.source,model,customModel:model==='custom'?id:'',
  reasoningEffort:option('reasoningEffort',input.effort),provider:'api'}
}
async function configure(input,secrets,locate,update){
 const values=changes(input)
 if(values.provider==='codex')locate()
 else{
  const key=values.keySource==='secret'&&typeof input.password==='string'?input.password.trim():''
  if(key&&!/^[!-~]+$/.test(key))throw Error('密钥含空格或无效字符。')
  if(!key)await api.credentials(values,secrets)
  if(input.type==='save'&&key)await secrets.store(api.secretId(values.apiBaseUrl),key)
 }
 if(input.type==='save'){
  for(const [k,x] of Object.entries(values))await update(k,x)
  return '已保存为本机默认来源。未发送请求。'
 }
 return '本地配置检查通过。尚未验证远程权限或模型可用性。'
}
function controller(v,ctx,options,locate){
 let panel
 return ()=>{
  if(panel){panel.reveal();return}
  const p=panel=v.window.createWebviewPanel('texBilingual.source','TeX · 来源与 API',v.ViewColumn.Active,
    {enableScripts:true,localResourceRoots:[]})
  const web=p.webview
  let busy=false
  const sub=web.onDidReceiveMessage(async m=>{
   if(!m||busy)return
   if(m.type==='ready'){
    const o=options()
    const info={source:o.provider==='codex'?'codex':o.keySource,url:o.apiBaseUrl,
     model:o.model==='custom'?o.customModel:o.model,effort:o.reasoningEffort,codexModel:o.codexModel,
     codexEffort:o.codexEffort,preset:api.official,models:choices('model').filter(x=>x!=='custom'),
     apiLevels:choices('reasoningEffort'),cliLevels:choices('codexEffort')}
    return web.postMessage({info})
   }
   if(!['save','check'].includes(m.type))return
   busy=true
   try{
    const message=await configure(m,ctx.secrets,locate,(k,x)=>v.workspace.getConfiguration('texBilingual').update(k,x,v.ConfigurationTarget.Global))
    if(panel===p)await web.postMessage({message,saved:m.type==='save'})
   }catch(e){
    const message=/^(请|无法读取 DSH|找不到 Codex|密钥|DSH )/.test(e.message)?e.message:'配置未完成。请检查本机用户设置和安全存储权限。'
    if(panel===p)await web.postMessage({error:message})
   }finally{busy=false}
  })
  p.onDidDispose(()=>{sub.dispose();panel=undefined})
  ctx.subscriptions.push(p)
  web.html=html(randomBytes(24).toString('base64'))
 }
}
function html(nonce){
 return `<!DOCTYPE html><html lang="zh-CN"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'">
<style nonce="${nonce}">
body{max-width:620px;margin:0 auto;padding:34px 26px;line-height:1.6}
h1{font-size:22px;font-weight:550;letter-spacing:.02em;margin:2px 0 8px}
small,p{color:var(--vscode-descriptionForeground)}p{margin:6px 0 15px}
label{display:block;margin-top:16px;font-weight:550}
input,select,button{font:inherit;box-sizing:border-box;padding:7px 10px;border-radius:4px;border:1px solid var(--vscode-input-border,transparent)}
input,select{display:block;width:100%;background:var(--vscode-input-background);color:var(--vscode-input-foreground)}
button{cursor:pointer;color:var(--vscode-button-foreground);background:var(--vscode-button-background);margin:4px 8px 0 0}
button:hover{background:var(--vscode-button-hoverBackground)}
#check{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
#msg{margin-top:16px;color:var(--vscode-textLink-foreground)}
#msg.bad{color:var(--vscode-errorForeground)}
footer{margin-top:26px;border-top:1px solid var(--vscode-panel-border);padding-top:12px}
</style></head><body>
<small>TeX 中英写作助手　/　本机设置</small><h1>默认来源与 API</h1>
<p>默认来源用于手动同步、保存翻译和行内建议。切换来源后请保存。</p>
<label for="source">默认来源</label>
<select id="source"><option value="dsh">OpenCode Go · DSH 本机订阅</option><option value="secret">自填 API · OpenAI 兼容接口</option><option value="codex">Codex CLI · 本机登录</option></select>
<p id="hint"></p>
<div id="server"><label for="url">API 基址</label>
<input id="url" type="url" spellcheck="false" autocomplete="off" placeholder="https://example.org/v1">
<small>自动补齐 /chat/completions。请勿在地址中放密钥。</small></div>
<div id="secret"><label for="password">API 密钥</label>
<input type="password" id="password" autocomplete="new-password" placeholder="留空沿用此地址已保存的密钥">
<small>仅保存在 VS Code 安全存储中，按基址区分。不会回显。</small></div>
<label for="model">模型 ID</label><input id="model" list="models" spellcheck="false" autocomplete="off">
<datalist id="models"></datalist>
<label for="effort">推理强度</label><select id="effort"></select>
<p id="note"></p>
<button id="save" disabled>保存为默认来源</button><button id="check" disabled>仅检查本机配置</button>
<div id="msg" role="status" aria-live="polite"></div>
<footer><small>本页不会向模型发送正文。切换基址会清空未保存的密钥。要移除已保存的密钥，请对当前基址运行「设置或清除当前 API 密钥」。</small></footer>
<script nonce="${nonce}">
const vscode=acquireVsCodeApi(),el=id=>document.getElementById(id)
let prefs
function lock(flag){for(const id of ['source','model','effort','url','password','save','check'])el(id).disabled=flag}
function draw(){
 const source=el('source').value,cli=source==='codex',preset=source==='dsh'
 el('server').hidden=cli
 el('secret').hidden=cli||preset
 el('url').readOnly=preset
 el('url').value=preset?prefs.preset:prefs.url
 el('password').value=''
 el('msg').textContent=''
 el('hint').textContent=cli?'使用已登录的本机 CLI。请先确认 codex 可执行文件可用。':preset?'使用本机 DSH 凭据，仅连接 OpenCode Go 官方端点。':'服务需支持 Chat Completions 和 JSON 对象响应。'
 el('model').placeholder=cli?'留空使用 CLI 默认模型':'可从列表选择，也可输入自定义模型 ID'
 el('model').value=cli?prefs.codexModel:preset&&prefs.url!==prefs.preset?prefs.models[0]:prefs.model
 el('models').replaceChildren(...(cli?[]:prefs.models).map(x=>new Option(x,x)))
 el('effort').replaceChildren(...(cli?prefs.cliLevels:prefs.apiLevels).map(x=>new Option(x,x)))
 el('effort').value=cli?prefs.codexEffort:preset&&prefs.url!==prefs.preset?'none':prefs.effort
 el('note').textContent=cli?'请根据 CLI 模型支持的强度选择。':'不确定兼容性时选择 default。DeepSeek 可选 none 关闭思考。'
 lock(false)
}
el('source').onchange=draw
el('url').oninput=()=>{el('password').value=''}
for(const type of ['check','save'])el(type).onclick=()=>{
 lock(true)
 const m={type}
 for(const id of ['source','url','password','model','effort'])m[id]=el(id).value
 vscode.postMessage(m)
 if(type==='save')el('password').value=''
}
window.addEventListener('message',({data})=>{
 if(data.info){prefs=data.info;draw();return}
 if(data.saved){
  prefs.source=el('source').value
  if(prefs.source==='codex'){prefs.codexModel=el('model').value;prefs.codexEffort=el('effort').value}
  else{prefs.url=el('url').value;prefs.model=el('model').value;prefs.effort=el('effort').value}
 }
 el('msg').className=data.error?'bad':''
 el('msg').textContent=data.error||data.message
 lock(false)
})
vscode.postMessage({type:'ready'})
</script></body></html>`
}
module.exports={controller,configure,changes,html}
