'use strict'
// The response from an error page can include identifiers and links. Use a
// small set of approved messages, never relay its text or headers to the UI.
const official='https://opencode.ai/zen/go/v1'
const sample='We reviewed the two drafts.'
function failure(status,base,fragment=''){
 let message
 if(status===403&&base===official&&/renewal (?:hasn.t|has not) been paid|unpaid renewal/i.test(fragment))message='OpenCode Go 提示续费尚未支付，请核对订阅状态。可在模型设置中自行切换来源。'
 else if(status===401||status===403)message='请核对登录、密钥和订阅权限。'
 else if(status===404)message='请检查接口地址和模型 ID。'
 else if(status===429)message='额度或速率受限，请稍后重试。'
 else if(status===413)message='请求内容过长，可减少段落或切换上下文。'
 else if(status>=500)message='模型服务暂时不可用，可稍后重试。'
 else message='请核对接口、模型及推理设置。'
 return '模型请求失败（HTTP '+status+'）。'+message
}
function rejectResponse(resp,base,finish){
 const status=resp.statusCode
 if(status!==403||base!==official){resp.resume();return finish(failure(status,base))}
 let raw='',ready=false
 const done=()=>{if(ready)return;ready=true;finish(failure(status,base,raw))}
 resp.setEncoding('utf8');resp.on('error',done);resp.on('end',done);resp.on('aborted',done)
 resp.on('data',s=>{raw+=s.slice(0,8192-raw.length);if(raw.length>=8192)done()})
}
async function probe(ask){
 const rows=[{id:0,en:sample}]
 const start=Date.now()
 const answer=await ask({kind:'zh',rows,glossary:[],probe:true})
 const [item]=require('./chat.cjs').validateZH(rows,answer)
 if(!/[\u3400-\u9fff]/.test(item.zh))throw Error('已连接，但未收到有效中文。请核对模型和 JSON 设置。')
 return {probe:true,seconds:Math.round((Date.now()-start)/10)/100}
}
module.exports={sample,probe,rejectResponse,failure}
