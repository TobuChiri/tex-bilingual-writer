// All offsets are UTF-16 offsets into the original, unnormalised editor string.
const marker = /^(\s*)%\s*中文对照(?:(?:[\s：:]+)(.*)|$)/u
const hard = /^\s*\\(?:begin|end|input|include|includegraphics|maketitle|tableofcontents|paragraph|subparagraph|title|author|affil|part|chapter|section|subsection|subsubsection|caption|label|item|centering|vspace|hspace|hline|cline|midrule|cmidrule|toprule|bottomrule|footnotesize|scriptsize|small|noindent|par|bibliographystyle|bibliography|bibitem|printbibliography|newcommand|renewcommand|appendix|documentclass|usepackage|newpage|clearpage|setlength|def|addlinespace|multicolumn|resizebox)\b/u
const excluded = /^\s*\\(?:begin|end|input|include|bibliography|bibliographystyle|bibitem|includegraphics|centering|label|newcommand|renewcommand|setlength|documentclass|usepackage|def|printbibliography)\b/u
const opaque = /^\s*\\begin\{(verbatim\*?|lstlisting|minted|comment|filecontents\*?|Verbatim)\}/
export function linesOf(text) {
  const lines = []
  for (const m of text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
    if (!m[0]) break
    const raw = m[1], i = m.index
    lines.push({raw, eol:m[2], start:i, end:i+raw.length})
  }
  return lines
}
function braceDepth(s) {
  let n = 0
  for (let i=0;i<s.length;i++) {
    if (s[i]==='\\') {i++;continue}
    if (s[i]==='%') break
    if (s[i]==='{') n++
    if (s[i]==='}') n--
  }
  return n
}
function comment(s) {
  for (let i=0;i<s.length;i++) {
    if (s[i]==='\\') {i++;continue}
    if (s[i]==='%') return i
  }
  return -1
}
export function stripTex(s) {
  return s.replace(/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|includegraphics|input|include|begin|end|bibliography|bibliographystyle|documentclass|usepackage|(?:this)?pagestyle)\*?(?:\[[^\]]*\])*\{[^{}]*\}/g,' ')
    .replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])*\$/g,' ')
    .replace(/\\(?:[a-zA-Z@]+\*?|.)/g,' ').replace(/[{}~]/g,' ').replace(/\s+/g,' ').trim()
}
export function countWords(s) {
  const raw=s.split(/\r\n?|\n/).map(line=>{const at=comment(line);return at<0?line:line.slice(0,at)}).join('\n')
  const body=(raw.split(/\\begin\{document\}/)[1]??raw).split(/\\(?:end\{document\}|begin\{thebibliography\})/)[0]
  return (stripTex(body).match(/[A-Za-z0-9]+(?:[-.’',][A-Za-z0-9]+)*/g)||[]).length
}
export function parse(text) {
  if (typeof text!=='string') throw Error('源文件必须是文本。')
  const bom=text.startsWith('\uFEFF')?'\uFEFF':''
  const src=text.slice(bom.length), lines=linesOf(src), eol=lines.find(l=>l.eol)?.eol||'\n'
  const headings=[], blocks=[], issues=[], counters=[0,0,0], skip=new Set()
  let environment='', section=-1
  for (let i=0;i<lines.length;i++) {
    const s=lines[i].raw
    if (environment) {
      skip.add(i)
      if(s.includes('\\end{'+environment+'}')) environment=''
      continue
    }
    const op=s.match(opaque)
    if (op) { environment=op[1]; skip.add(i);continue }
    if (/^\s*%/.test(s))continue
    const sec=s.match(/^\s*\\(section|subsection|subsubsection)(\*?)(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/)
    const abs=/^\s*\\begin\{abstract\}/.test(s)
    if (sec||abs) {
      const depth=abs?0:['section','subsection','subsubsection'].indexOf(sec[1])
      let number=''
      if (sec&&!sec[2]) {
        counters[depth]++
        counters.fill(0,depth+1)
        number=counters.slice(0,depth+1).join('.')
      }
      section++
      headings.push({id:section,line:i,depth,number,title:abs?'Abstract':stripTex(sec[3])||sec[3]})
    }
  }
  let h=-1
  for (let i=0;i<lines.length;i++) {
    if(skip.has(i)) continue
    const match=marker.exec(lines[i].raw)
    if(!match)continue
    const start=i, noteLines=[], prefix=match[1]
    const inline=!!match[2]?.trim()
    if (inline) noteLines.push({raw:lines[i].raw,body:match[2].trim(),lead:lines[i].raw.slice(0,lines[i].raw.indexOf(match[2].trim(),lines[i].raw.indexOf('中文对照')+4)),eol:lines[i].eol})
    while (i+1<lines.length) {
      const s=lines[i+1].raw
      if(marker.test(s)||/^\s*%\s*(?:!|TC:|region\b|endregion\b|arara:)/i.test(s))break
      const m=/^(\s*%\s*)(.*)$/.exec(s)
      if(!m)break
      i++
      noteLines.push({raw:s,lead:m[1],body:m[2].trimEnd(),eol:lines[i].eol})
    }
    const first=i+1, firstLine=lines[first]?.raw||''
    if(!firstLine.trim()||/^\s*%/.test(firstLine)||excluded.test(firstLine)) {
      issues.push({line:start,reason:'标记后没有可安全配对的正文，请在源文件中查看。'})
      continue
    }
    let last=first,depth=braceDepth(firstLine)
    const heading= /^\s*\\(?:section|subsection|subsubsection|title|caption|multicolumn)\b/.test(firstLine)
    while(last+1<lines.length) {
      const next=lines[last+1].raw
      if (!next.trim()||/^\s*%/.test(next)||skip.has(last+1)||hard.test(next)||/^\s*\\(?:\[|\])/.test(next))break
      if (depth<=0&&(heading||/\\\\(?:\s*\[[^\]]*\])?\s*(?:%.*)?$/.test(lines[last].raw)||comment(lines[last].raw)>=0)) break
      last++
      depth+=braceDepth(next)
    }
    while(h+1<headings.length && headings[h+1].line<=first)h++
    const note=noteLines.map(l=>l.body).join('\n'),bodyStart=lines[first].start
    let end=lines[last].end
    const at=comment(lines[last].raw)
    if(at>=0)end=lines[last].start+lines[last].raw.slice(0,at).trimEnd().length
    const en=src.slice(bodyStart,end)
    const empty=depth!==0
    if(empty)issues.push({line:start,reason:'段落括号跨越边界，建议在源文件核对。'})
    blocks.push({id:blocks.length,line:first,startLine:start,endLine:last,section:h,
      from:lines[start].start,to:end,bodyStart,note,en,noteLines,inline,prefix,
      marker:lines[start].raw,ending:lines[start].eol||eol,unsafe:empty,heading})
    i=last
  }
  return {bom,src,eol,blocks,headings,issues,lines:lines.length}
}
const asLines=s=>s.replace(/\r\n?/g,'\n')
export function render(doc, edits) {
  let out=doc.bom, head=0
  for(const b of doc.blocks) {
    const e=edits?.[b.id]
    if(!e || (e.note===b.note && e.en===b.en)) continue
    if (b.from<head)throw Error('段落范围重叠，请切换到源文件核对。')
    out+=doc.src.slice(head,b.from)
    if (e.note===b.note)out+=doc.src.slice(b.from,b.bodyStart)
    else {
      const parts=asLines(e.note).split('\n')
      if(!b.inline) out+=b.marker+b.ending
      for(let j=0;j<parts.length;j++){
        const old=b.noteLines[j]
        out+=(old?.body===parts[j]?old.raw:(old?.lead??b.prefix+'% ')+parts[j])+(old?.eol||b.ending)
      }
    }
    if(e.en===b.en)out+=b.en
    else {
      const previous=linesOf(b.en), next=asLines(e.en).split('\n')
      out+=next.map((s,i)=>s+(i===next.length-1?'':previous[i]?.eol||b.ending)).join('')
    }
    head=b.to
  }
  return out+doc.src.slice(head)
}
export const pair=b=>({note:b.note,en:b.en})
export function pairs(doc) {return doc.blocks.map(pair)}
export const same=(a,b)=>!!(a&&b&&a.note===b.note&&a.en===b.en)
// Only unique exact pairs, or a unique unchanged side, can inherit a reference.
// If both sides changed in the raw source, never infer lineage from row number alone.
export function remap(old, refs, now) {
  const maps=['note','en','both'].map(()=>new Map()), sizes=maps.map(()=>new Map())
  const keys=b=>[b.note,b.en,JSON.stringify([b.note,b.en])]
  old.forEach((b,i)=>keys(b).forEach((k,j)=>maps[j].set(k,maps[j].has(k)?-1:i)))
  now.forEach(b=>keys(b).forEach((k,j)=>sizes[j].set(k,(sizes[j].get(k)||0)+1)))
  return now.map((b,i)=>{
    if(old.length===now.length && same(old[i],b))return refs[i]??pair(b)
    const ids=keys(b).map((k,j)=>k.trim()&&sizes[j].get(k)===1?maps[j].get(k):undefined)
    const found=ids[2]>=0?[ids[2]]:[...new Set(ids.slice(0,2).filter(x=>x>=0))]
    if(found.length===1&&refs[found[0]])return refs[found[0]]
    return {...pair(b),unconfirmed:true}
  })
}
export function addAnnotations(text) {
  const doc=parse(text), taken=new Set(), insert=[], added=[]
  for(const b of doc.blocks)for(let n=b.startLine;n<=b.endLine;n++)taken.add(n)
  const lines=linesOf(doc.src)
  let start=!doc.src.includes('\\begin{document}'), env=''
  for(let i=0;i<lines.length;i++) {
    const s=lines[i].raw
    if(/^\s*\\begin\{document\}/.test(s)){start=true;continue}
    if(/^\s*\\(?:end\{document\}|begin\{thebibliography\})/.test(s))break
    if(env){if(s.includes('\\end{'+env+'}'))env='';continue}
    const m=s.match(/^\s*\\begin\{(?!abstract\}|document\})([^}]+)\}/)
    if(m){if(!s.includes('\\end{'+m[1]+'}'))env=m[1]; continue}
    if(!start||taken.has(i)||!/^\s*[A-Za-z]/.test(s)||comment(s)>=0)continue
    if(i&&lines[i-1].raw.trim()&&!/^\s*\\(?:begin\{(?:abstract|document)\}|(?:sub)*section\*?\{.*\}|maketitle)\s*$/.test(lines[i-1].raw))continue
    insert.push(lines[i].start);added.push(i)
  }
  let t=doc.src
  for(const i of insert.reverse())t=t.slice(0,i)+'% 中文对照'+doc.eol+'% '+doc.eol+t.slice(i)
  return {text:doc.bom+t, count:insert.length,added}
}
