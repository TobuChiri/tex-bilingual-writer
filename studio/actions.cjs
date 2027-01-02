'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const toolbox=require('./project-tools.cjs')
const {exportPlan,starter}=require('./exchange.cjs')
const {writeZip,unpackFile,writeNew}=require('./archive.cjs')
const {member}=require('../native/project.cjs')
async function importProject(ctx,req){
 const builtin=req.kind!=='zip'
 let spec,name
 if(!builtin){
  const zip=await ctx.pick('zip','选择 Overleaf 工程或模板 ZIP')
  if(!zip)return {cancel:true}
  spec=await unpackFile(zip)
  name=path.basename(zip,'.zip')
 }else{
  spec=starter(req.kind)
  name=req.kind
 }
 const {entries,mains,ignored}=spec
 const main=mains.length===1?mains[0]:await ctx.choose(mains)
 if(!main||!mains.includes(main))return {cancel:true}
 if(!builtin&&!await ctx.confirm('在新文件夹中导入 '+name+'？','主文件 '+main+'\n'+entries.length+' 个工程文件，跳过 '+ignored.length+' 个非工程或隐藏文件。保留源 ZIP。导入后不会自动执行模板。仅编译可信来源。','选择存放位置'))return {cancel:true}
 const dir=await ctx.pick('dir','选择存放位置 · 自动建立新目录')
 if(!dir)return {cancel:true}
 const dest=await writeNew(dir,name,entries)
 const result=await ctx.open(path.join(dest,main),1,true)
 return {...result,notice:'已创建 '+path.basename(dest)+' · '+entries.length+' 个文件 · 跳过 '+ignored.length+' 个文件'}
}
async function execute(ctx,req,vault,settings){
 switch(req.action){
  case 'inspect':return toolbox.inspect(ctx,settings,true)
  case 'buildConfig':{
   const cfg=toolbox.setup(req)
   const value=await vault.configure(ctx.main,cfg)
   ctx.reset?.()
   return {settings:value}
  }
  case 'testBuild':return toolbox.testBuild(ctx,settings)
  case 'projectJump':{
   const info=await toolbox.collect(ctx)
   const sources=[...info.sources.values()].map(r=>r.name)
   if(!sources.includes(req.name)&&!(await toolbox.index(info)).bib.includes(req.name))throw Error('此文件已不在当前工程依赖中。')
   if(!Number.isSafeInteger(req.line)||req.line<1||req.line>1000000)throw Error('行号无效。')
   const f=await member(info.base,req.name)
   if(!f)throw Error('目标文件不可用。')
   return ctx.open(f,req.line,false)
  }
  case 'exportPreview':return (await exportPlan(ctx,req.mode)).summary
  case 'export':{
   const {entries,summary}=await exportPlan(ctx,req.mode)
   if(!req.fingerprint||req.fingerprint!==summary.fingerprint)throw Error('依赖文件或草稿已有变化，请刷新文件清单。')
   if(summary.issues.some(x=>x.level==='error'))throw Error('存在未找到的文件或不安全路径，请在清单中核对。')
   const suffix={zh:'-中文稿',en:'-英文稿',clean:'-投稿副本',full:'-双语工程'}[req.mode]
   const file=await ctx.saveZip(path.parse(summary.main).name+suffix+'.zip')
   if(!file)return {cancel:true}
   const hash=await writeZip(file,entries)
   return {name:path.basename(file),files:entries.length,hash}
  }
  case 'newProject':return importProject(ctx,req)
  default:throw Error('没有该操作。')
 }
}
module.exports={execute,importProject}
