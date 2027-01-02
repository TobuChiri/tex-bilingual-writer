'use strict'
const path=require('node:path'),fs=require('node:fs/promises')
const {promisify}=require('node:util')
const execFile=promisify(require('node:child_process').execFile)
const groups=[
 ['修改与审阅','editEnglish','preview','rewriteParagraph','chinese','science','consistency','comment','tasks'],
 ['版本与投稿','snapshot','history','pdfCompare','preflight','packagePaper'],
 ['插图、表格与引用','table','figure','figures','citeLocal','connectBib','unlinkBib'],
 ['编译与定位','build','pdf','outline','mathPanel','draft','rebuild','log','settings']
]
async function draft(dir,root){
 if(!['main.tex','chinese.tex'].includes(root))throw Error('不支持的主稿文件。')
 const out='preview-vscode/draft'
 for(const sub of ['preview-vscode',out]){
  const target=path.join(dir,sub)
  await fs.mkdir(target,{recursive:true})
  if((await fs.lstat(target)).isSymbolicLink())throw Error('草稿目录不能为链接。')
 }
 const args=['-norc',root==='main.tex'?'-pdf':'-xelatex','-no-shell-escape','-halt-on-error','-interaction=nonstopmode','-file-line-error','-usepretex=\\PassOptionsToPackage{draft}{graphicx}','-outdir='+out,root]
 await execFile('latexmk',args,{cwd:dir,windowsHide:true,timeout:120000,maxBuffer:8*1024*1024,env:{...process.env,LC_ALL:'C'}})
 const result=path.join(dir,out,path.parse(root).name+'.pdf')
 await fs.access(result)
 return result
}
function install({v,ctx,register,prefix,rootOf,output,eligible}){
 const w=v.window,cmd=v.commands,ws=v.workspace
 const titles=new Map(ctx.extension.packageJSON.contributes.commands.map(c=>[c.command,c.title]))
 register('workbench',async()=>{
  const d=w.activeTextEditor?.document
  if(!rootOf(d))throw Error('请在左侧打开英文稿、中文稿或对照表。')
  const choices=groups.flatMap(([label,...ids])=>[{label,kind:v.QuickPickItemKind.Separator},
   ...ids.filter(id=>eligible(d)||!['editEnglish','preview','rewriteParagraph','chinese'].includes(id))
    .map(id=>({label:titles.get(prefix+'.'+id),id}))])
  const item=await w.showQuickPick(choices,{title:'TeX 写作工具 · '+path.basename(path.dirname(d.fileName)),placeHolder:'搜索功能，或直接选择一项'})
  if(item&&d===w.activeTextEditor?.document)return cmd.executeCommand(prefix+'.'+item.id)
 })
 register('outline',()=>cmd.executeCommand('outline.focus'))
 register('mathPanel',()=>cmd.executeCommand('latex-workshop.openMathPreviewPanel'))
 register('rebuild',async()=>{
  const d=w.activeTextEditor?.document
  if(!rootOf(d)||rootOf(d)!==path.basename(d.fileName))throw Error('请在主稿中重新编译。')
  if(!await w.showWarningMessage('按 LaTeX Workshop 的清理规则删除本稿的编译缓存并重新编译？',{modal:true},'清理并编译')||w.activeTextEditor?.document!==d)return
  await cmd.executeCommand('latex-workshop.clean')
  if(w.activeTextEditor?.document===d)return cmd.executeCommand('latex-workshop.build')
 })
 const jobs=new Set()
 register('draft',async()=>{
  const d=w.activeTextEditor?.document,root=rootOf(d)
  if(!root)throw Error('请先打开可信的本地稿件。')
  const dir=path.dirname(d.fileName)
  if(jobs.has(dir))throw Error('此稿件正在生成草稿。')
  if(ws.textDocuments.some(t=>t.uri.scheme==='file'&&t.fileName.startsWith(dir+path.sep)&&t.isDirty))throw Error('请先保存修改，草稿读取已保存的文件。')
  jobs.add(dir)
  try{
   const file=await w.withProgress({location:v.ProgressLocation.Notification,title:'本地编译 · 用占位框代替图片'},()=>draft(dir,root))
   await cmd.executeCommand('vscode.openWith',v.Uri.file(file),'latex-workshop-pdf-hook',{viewColumn:v.ViewColumn.Beside,preserveFocus:true})
   return true
  }catch(e){
   output.appendLine((e.stdout||e.message).slice(-2500))
   throw Error('草稿生成或打开失败，请检查 latexmk、LaTeX Workshop 和 preview-vscode/draft 日志。')
  }finally{jobs.delete(dir)}
 })
}
module.exports={install,draft,groups}
