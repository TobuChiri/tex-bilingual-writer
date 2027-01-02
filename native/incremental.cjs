'use strict'
// Only generated controls from a successful build in this process are reused.
// No .aux, .bbl, project RC, etc. from VS Code or the source tree are imported.
const fs=require('node:fs/promises')
const path=require('node:path')
const {hash}=require('./files.cjs')
const MAX_SEED=8*1024*1024,MAX_FILES=384,MAX_CACHE=24*1024*1024
const extensions=/\.(?:aux|out|toc|lof|lot|bbl|brf|loa|nav|snm)$/i
const unsafePart=/^(?:\.{1,2}|(?:con|aux|nul|prn|lpt[0-9]|com[0-9])(?:\..*)?)$/i
function relativeName(s){
  if(typeof s!=='string'||s.length>600||/[\x00-\x1f\\:*?"<>|{}%#$]/.test(s)||s.startsWith('/'))return ''
  const parts=s.replace(/^(?:\.\/)+/,'').split('/')
  if(parts.some(p=>!p||unsafePart.test(p)||/[. ]$/.test(p)))return ''
  return parts.join('/')
}
// Some Windows TeX distributions convert environment variables via the ANSI
// code page. Keep the lookup path ASCII, outside the writable working folder.
// The link itself is removed before any recursive scratch cleanup.
async function workspace(root,base){
  if(process.platform!=='win32'||!base||!/[^ -~]|[!$%{}]/.test(base))return {dir:root,search:base}
  const dir=path.join(root,'job')
  await fs.mkdir(dir)
  try{await fs.symlink(path.resolve(base),path.join(root,'project'),'junction')}
  catch{throw Error('无法为项目创建临时搜索路径。请检查本机临时目录权限，或改用不含特殊字符的本地路径。')}
  return {dir,search:'../project'}
}
async function detach(root){
  const alias=path.join(root,'project')
  const st=await fs.lstat(alias).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(st?.isSymbolicLink())await fs.unlink(alias)
}
function preamble(text){
  const n=text.indexOf('\\begin{document}')
  return hash(n<0?text:text.slice(0,n))
}
function identity(file,engine){
  return file?engine+'\0'+path.resolve(file):engine+'\0<untitled>'
}
class BuildCache{
  constructor(){this.entries=new Map()}
  clear(){this.entries.clear()}
  clearUnnamed(){
    for(const key of this.entries.keys())if(key.endsWith('\0<untitled>'))this.entries.delete(key)
  }
  find(key,text){
    const record=this.entries.get(key)
    return record?.head===preamble(text)?record:null
  }
  put(key,record){
    this.entries.delete(key)
    if(!record)return
    this.entries.set(key,record)
    let total=0
    for(const x of this.entries.values())total+=x.bytes
    while(this.entries.size>6||total>MAX_CACHE){
      const first=this.entries.keys().next().value
      total-=this.entries.get(first).bytes
      this.entries.delete(first)
    }
  }
}
async function normalFile(file,limit){
  const st=await fs.lstat(file).catch(()=>null)
  return st?.isFile()&&!st.isSymbolicLink()&&st.size<=limit?st:null
}
// Recursively referenced children may have their own .aux files. Never follow
// an absolute path or a parent traversal supplied by TeX or the manuscript.
async function collectAux(dir,labelsOnly=false) {
  const seen=new Set()
  let bytes=0
  async function visit(name){
    if(seen.has(name)||seen.size>=MAX_FILES||!name||!name.endsWith('.aux'))return ''
    seen.add(name)
    const file=path.join(dir,name)
    const st=await normalFile(file,MAX_SEED-bytes)
    if(!st)return ''
    bytes+=st.size
    const src=await fs.readFile(file,'utf8')
    const parts=[]
    for(const line of src.split(/\r?\n/)){
      const m=line.match(/^\s*\\(bibdata|bibstyle|citation|@input)\s*\{([^{}]*)\}/)
      if(m?.[1]==='@input')parts.push(await visit(relativeName(m[2])))
      else if(!labelsOnly&&m)parts.push('\\'+m[1]+'{'+m[2]+'}')
      else if(labelsOnly&&/^\s*\\(?:newlabel|bibcite|zref@newlabel|@newl@bel|abx@aux@refcontext)\b/.test(line))parts.push(line)
    }
    return parts.filter(Boolean).join('\n')
  }
  return visit('draft.aux')
}
function bibEntries(aux){
  const names=[]
  for(const m of aux.matchAll(/\\(bibdata|bibstyle)\{([^}]*)\}/g)){
    const ext=m[1]==='bibdata'?'bib':'bst'
    for(const entry of m[2].split(',')){
      const raw=entry.trim().replace(/^"(.+)"$/,'$1')
      const name=relativeName(raw.toLowerCase().endsWith('.'+ext)?raw:raw+'.'+ext)
      if(!name||name.startsWith('-'))return null
      names.push({name,ext})
    }
  }
  return names.length>0&&names.length<100?names:null
}
// Hash ordered citations (order is relevant to unsrt), database bytes and
// actual styles. If anything cannot be identified, do not skip BibTeX.
async function bibliographyKey(aux,base,resolveStyle,overlay){
  const entries=bibEntries(aux)
  if(!entries)return null
  const inputs=[aux]
  for(const {name,ext} of entries){
    let file=base&&path.join(base,name)
    const staged=overlay&&path.join(overlay,name)
    if(staged&&await normalFile(staged,32*1024*1024)){
      inputs.push(file||name,hash(await fs.readFile(staged)))
      continue
    }
    if(!file||!await normalFile(file,32*1024*1024)){
      if(ext!=='bst'||!/^[a-z0-9_][a-z0-9_.-]*\.bst$/i.test(name)||!resolveStyle)return null
      file=await resolveStyle(name)
      if(!file||!path.isAbsolute(file)||file.startsWith('\\\\')||!await normalFile(file,4*1024*1024))return null
    }
    inputs.push(file,hash(await fs.readFile(file)))
  }
  return hash(JSON.stringify(inputs))
}
// \include writes chapters/x.aux relative to the compilation directory.
// Create directories for literal nested includes, never the project files.
async function prepareIncludes(dir,base,text){
  const seen=new Set(),folders=new Set()
  let left=MAX_SEED
  async function walk(src,depth){
    if(depth>12)return
    const clean=src.replace(/(^|[^\\])%.*/gm,'$1')
    for(const m of clean.matchAll(/\\(input|include)\s*\{\s*([^{}\r\n]+?)\s*\}/g)){
      if(seen.size>=128||folders.size>=128)return
      const key=relativeName(m[2].replace(/^"(.+)"$/,'$1'))
      if(!key)continue
      const folder=path.posix.dirname(key)
      if(m[1]==='include'&&folder!=='.'&&!folders.has(folder)){
        folders.add(folder)
        await fs.mkdir(path.join(dir,folder),{recursive:true})
      }
      if(!base)continue
      const name=key.endsWith('.tex')?key:key+'.tex'
      if(seen.has(name))continue
      seen.add(name)
      const target=path.join(base,name)
      const st=await normalFile(target,left)
      if(st){
        left-=st.size
        await walk(await fs.readFile(target,'utf8'),depth+1)
      }
    }
  }
  await walk(text,0)
}
async function seed(dir,record){
  for(const [name,bytes] of record.files){
    if(!extensions.test(name)||relativeName(name)!==name)throw Error('编译缓存不可用。')
    const file=path.join(dir,name)
    await fs.mkdir(path.dirname(file),{recursive:true})
    await fs.writeFile(file,bytes,{flag:'wx'})
  }
}
// Restrict reusable state to known controls written underneath this private
// working directory. Never copy input TeX files or sync, log, PDF, font data.
async function snapshot(dir,text,bibKey){
  const files=new Map()
  let bytes=0,seen=0
  async function walk(folder,relative,depth){
    if(depth>16)return false
    for(const entry of await fs.readdir(folder,{withFileTypes:true})){
      if(++seen>MAX_FILES)return false
      const name=relativeName(relative+entry.name)
      if(!name||entry.isSymbolicLink())continue
      const p=path.join(dir,name)
      if(entry.isDirectory()){
        if(!await walk(p,name+'/',depth+1))return false
      }else if(entry.isFile()&&extensions.test(name)&&(name.endsWith('.aux')||name.startsWith('draft.'))){
        if(!await normalFile(p,MAX_SEED-bytes))return false
        const data=await fs.readFile(p)
        bytes+=data.length
        if(bytes>MAX_SEED)return false
        files.set(name,data)
      }
    }
    return true
  }
  if(!await walk(dir,'',0)||!files.has('draft.aux'))return null
  return {head:preamble(text),files,bytes,bibKey:files.has('draft.bbl')?bibKey:null}
}
// A changed .toc, list of figures, or bookmark file can require another pass
// even when LaTeX issues no label warning.
async function lists(dir){
  const hashes=await Promise.all(['toc','lof','lot','out','loa','brf','nav','snm'].map(async ext=>{
    const p=path.join(dir,'draft.'+ext)
    if(!await normalFile(p,MAX_SEED))return '-'
    return hash(await fs.readFile(p))
  }))
  // A removed reference may not trigger a rerun warning. Compare the label
  // definitions, including the auxiliary files of included chapters.
  hashes.push(hash(await collectAux(dir,true)))
  return hashes.join('|')
}
module.exports={preamble,workspace,detach,BuildCache,identity,seed,snapshot,prepareIncludes,collectAux,bibliographyKey,lists,relativeName}
