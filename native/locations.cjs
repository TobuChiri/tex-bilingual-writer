'use strict'
const fs=require('node:fs/promises')
const zlib=require('node:zlib')
const path=require('node:path')
const {promisify}=require('node:util')
const {key,relative,same}=require('./project.cjs')
const {validate}=require('./files.cjs')
const {relativeName}=require('./incremental.cjs')
const inflate=promisify(zlib.gunzip)
// Stage actual .tex files (including unchanged chapters) so every input tag
// names a stable path. Figures and packages still resolve via TEXINPUTS.
async function stage(dir,info,extra=new Map()){
  if(!info)return
  const put=async (name,text)=>{
    if(!name||relativeName(name)!==name||!/\.(?:tex|cls|sty|bst|bib)$/i.test(name)||/^draft\.tex$/i.test(name))
      throw Error('子文件路径无效或与临时主文件 draft.tex 重名，请调整文件名。')
    validate(text)
    const dest=path.join(dir,name)
    await fs.mkdir(path.dirname(dest),{recursive:true})
    await fs.writeFile(dest,text,{encoding:'utf8',flag:'wx'})
  }
  for(const source of info.sources.values())if(!same(info.main,source.file))await put(source.name,source.text)
  for(const [file,text] of extra){
    if(!/\.(?:cls|sty|bst|bib)$/i.test(file))throw Error('不支持的临时文件。')
    await put(relative(info.base,file),text)
  }
}
function resolveTag(dir,raw){return key(path.resolve(dir,raw.trim().replace(/^"(.+)"$/,'$1')))}
// Map independently verified paths to the exact tag spellings emitted by TeX.
// No opening a path supplied by a PDF, its SyncTeX file or the renderer.
async function indexFor(pdf,info,temporary){
  if(!info)return null
  const dir=path.dirname(pdf),files=new Map(),byTag=new Map()
  for(const [id,item] of info.sources){
    const dest=temporary?path.join(dir,item===info.root?'draft.tex':item.name):item.file
    const record={file:item.file,name:item.name,digest:item.digest,tag:temporary?path.relative(dir,dest).split(path.sep).join('/'):item.file}
    files.set(id,record)
    byTag.set(key(dest),record)
  }
  const index={files,byTag,dir}
  for(const ext of ['.synctex.gz','.synctex']){
    const file=pdf.replace(/\.pdf$/i,ext)
    try{
      const st=await fs.lstat(file)
      if(!st.isFile()||st.isSymbolicLink()||st.size>24*1024*1024)continue
      const data=await fs.readFile(file)
      const raw=ext.endsWith('.gz')?await inflate(data,{maxOutputLength:56*1024*1024}):data
      for(const match of raw.toString('utf8').matchAll(/^Input:\d+:([^\r\n]+)$/gm)){
        const tag=match[1].trim()
        if(tag.includes('\0')||tag.length>1600)continue
        const record=byTag.get(resolveTag(dir,tag))
        if(record){record.tag=tag;record.tracked=true}
      }
      break
    }catch{}
  }
  return index
}
const fromTag=(index,name)=>index?.byTag.get(resolveTag(index.dir,name))
module.exports={stage,indexFor,fromTag}
