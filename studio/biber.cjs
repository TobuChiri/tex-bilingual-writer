'use strict'
const fs=require('node:fs/promises'),path=require('node:path')
const {createHash}=require('node:crypto')
const {member}=require('../native/project.cjs')
const {relativeName}=require('../native/incremental.cjs')
async function source(dir,name,max){
 const f=dir&&await member(dir,name)
 if(!f)return
 const st=await fs.stat(f)
 if(!st.isFile()||st.size>max)throw Error('文献数据量过大，请拆分后重试。')
 return fs.readFile(f)
}
async function biberControl(dir,base){
 const ctrl=await source(dir,'draft.bcf',12*1024*1024)
 if(!ctrl)return null
 const xml=ctrl.toString('utf8')
 if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('请使用由当前编译生成的标准 BCF 文件。')
 const list=[...xml.matchAll(/<bcf:datasource\b([^>]*)>([^<]*)<\/bcf:datasource>/g)]
 if(!list.length)return null
 if(list.length>256)throw Error('文献来源数量过多。')
 const hash=createHash('sha256').update('biber1').update(ctrl),sources=new Map()
 for(const [,attrs,raw] of list){
  const name=relativeName(raw.trim().replaceAll('&amp;','&'))
  if(!name||!/\.bib$/i.test(name)||name.split('/').some(x=>x.startsWith('.'))||/&(?:#|[a-z]+\;)/i.test(name)||/\btype=(?:"(?!file")|'(?!file'))/.test(attrs))throw Error('Biber 仅支持工程内的本地 .bib 文件。远程和动态来源请先另存至工程目录。')
  if(sources.has(name))continue
  const overlay=await source(dir,name,16*1024*1024)
  const buf=overlay||await source(base,name,16*1024*1024)
  if(!buf)throw Error('Biber 找不到工程内的文献库 '+name+'。')
  sources.set(name,buf);hash.update(name).update(buf)
 }
 return {key:hash.digest('hex'),sources}
}
async function stageBibs(dir,record){
 for(const [name,buf] of record.sources){
  if(await member(dir,name))continue
  const file=path.join(dir,name)
  await fs.mkdir(path.dirname(file),{recursive:true})
  await fs.writeFile(file,buf,{flag:'wx'})
 }
}
module.exports={biberControl,stageBibs}
