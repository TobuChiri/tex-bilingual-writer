'use strict'
// Side-effect free alignment. Single- and multi-sentence edits share the same
// evidence. A suggested window is never permission to rewrite its neighbours.
// Chinese counts can appear as English words. Numbers inside identifiers,
// ranges, dates or decimals are not interchangeable with standalone counts.
const smallWords='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ')
const tiny=new Map(smallWords.map((k,i)=>[k,String(i)]))
function spokenCounts(zh,en){
 const digits=new Set(zh.match(/(?<![.\-+/\dA-Za-z])(?<!\d,)\d{1,2}(?![.\dA-Za-z/\-]|,\d)/g)||[])
 if(digits.size<2&&!/\d\s*(?:次|个|种|类|份|名|项|批|张|组|行|列|轮|倍|层|步|例)/.test(zh))return []
 const all=en.toLowerCase().match(/(?<![\w-])[a-z]+(?![\w-]|\s+(?:hundred|thousand|million|billion)\b)/g)||[]
 return all.flatMap(k=>digits.has(tiny.get(k))?[tiny.get(k)]:[])
}
const aliases=[
 [/边界/,/\bboundar(?:y|ies)\b/i],[/假设/,/\b(?:assum\w*|hypothes\w*)\b/i],
 [/携带|承载/,/\b(?:carry|carried|carries|carrying)\b/i],[/文件/,/\bfiles?\b/i],
 [/不变/,/\b(?:unchanged|invariant|unaffected)\b/i],[/配对/,/\bpaired\b/i],
 [/分布/,/\b(?:distribution\w*|law)\b/i],[/实验/,/\bexperiments?\b/i],
 [/置信/,/\bconfidence\b/i],[/字节/,/\bbytes?\b/i],[/长度/,/\blengths?\b/i],
 [/误收|有误|错误/,/\b(?:wrong|mistaken|incorrect|false|error\w*)\b/i],[/唯一/,/\b(?:unique|sole)\b/i],
 [/正文/,/\b(?:body|bodies|text)\b/i],[/冲突/,/\b(?:conflict\w*|disagree\w*)\b/i],
 [/末.{0,3}步|最后/,/\b(?:last|final)\b/i],[/输出层/,/\boutput layer\b/i],[/接收端|接收方/,/\breceiver\w*\b/i],
 [/熵/,/\bentropy\b/i],[/固定/,/\bfixed\b/i],[/至多|上界/,/\b(?:at most|bounds?|upper bound)\b/i],[/允许/,/\ballow\w*\b/i],[/默认/,/\bdefault\b/i],[/样本量/,/\bsample size\b/i],
 [/发送端|发送方/,/\bsender\w*\b/i],[/读出|读取/,/\bread\w*\b/i],[/擦除/,/\beras\w*\b/i],
 [/空记录|空行/,/\bempty (?:records?|rows?)\b/i], [/独立|单独/,/\b(?:separately|independent\w*|individual\w*)\b/i],
 [/重复项|重复记录/,/\bduplicates?\b/i], [/丢弃|剔除/,/\bdiscard\w*\b/i],
 [/终止|结束位/,/\bterminat\w*\b/i],[/不足|仍缺位/,/\b(?:short|missing|incomplete)\b/i],
 [/拒绝|排除/,/\b(?:reject|exclud)\w*\b/i],[/标号|标签/,/\blabels?\b/i],[/改标号/,/\brelabel\w*\b/i],
 [/归档/,/\barchiv\w*\b/i],[/打开/,/\bopen\w*\b/i],[/输入/,/\binputs?\b/i],[/结果/,/\bresults?\b/i],
 [/起点|开始/,/\b(?:start|begin)\w*\b/i],[/最后|最后一步/,/\bfinally\b/i],
 [/共同|共享/,/\bshar\w*\b/i],[/预测/,/\bpredict\w*\b/i],[/生成/,/\bgenerat\w*\b/i],
 [/壁钟|运行时间|耗时|延迟/,/\b(?:wall[- ]clock|time|latenc\w+|duration|runtime)\b/i],
 [/窗口/,/\bwindows?\b/i],[/重试/,/\bretr(?:y|ie)\w*\b/i],[/交付/,/\bdeliver\w*\b/i],
 [/完整恢复/,/\b(?:recover\w*|intact)\b/i],[/顺序/,/\border\b/i],[/报告/,/\breport\w*\b/i],
 [/样本/,/\bsamples?\b/i],[/图像/,/\bimages?\b/i],[/批次|每批/,/\bbatch\w*\b/i],
 [/抽取|采样/,/\b(?:sampl|select|drew)\w*\b/i],[/保存/,/\b(?:sav|stor)\w*\b/i], [/种子/,/\bseeds?\b/i],
 [/分组/,/\bgroups?\b/i],[/去重/,/\b(?:deduplicat\w*|duplicates?)\b/i],
 [/训练/,/\btrain\w*/i],[/测试/,/\btest\w*/i],[/验证/,/\bvalidat\w*/i]
]
function extra(zh,en){
 const out=spokenCounts(zh,en)
 for(const [a,b] of aliases){const m=zh.match(a);if(m&&b.test(en))out.push(m[0])}
 return out
}
function best(row){
 const scores=row.map((hits,i)=>({i,n:hits.length})).sort((a,b)=>b.n-a.n)
 return scores[0]?.n&&scores[0].n>(scores[1]?.n||0)?scores[0].i:-1
}
function align(before,after,en,score,confirmed){
 if(!before.length||!en.length||before.length>120||en.length>120||before.length*en.length>1200)return
 let i=0,k=0
 while(i<before.length&&i<after.length&&before[i].text===after[i].text)i++
 while(k+i<before.length&&k+i<after.length&&before.at(-1-k).text===after.at(-1-k).text)k++
 const j=before.length-1-k,n=j-i+1,m=after.length-i-k
 if(!n&&!m)return
 if(confirmed&&confirmed.left===i&&confirmed.right===k&&Number.isInteger(confirmed.start)&&Number.isInteger(confirmed.end)&&confirmed.start>=0&&confirmed.end<en.length&&confirmed.end>=confirmed.start)
  return {...confirmed,why:'复用已确认的句子范围',kind:'saved'}
 const memo=new Map()
 const hits=h=>{
  if(!memo.has(h))memo.set(h,en.map(e=>{
    const x=before[h]?.text||''
    return [...new Set([...score(x,e.text),...extra(x,e.text)])]
  }))
  return memo.get(h)
 }
 const index=h=>h<0?-1:h>=before.length?en.length:best(hits(h))
 const left=i>0?index(i-1):-1,right=k?index(j+1):en.length
 const leftOk=!i||left>=0, rightOk=!k||right>=0
 const gap=right-left-1
 const make=(start,end,kind,why)=>({start,end,kind,why,left:i,right:k})
 if(n===0){
  // At an outer edge the adjacent translation can itself span several
  // sentences. A supporting match at that edge permits insertion only.
  if(i===before.length&&hits(i-1).at(-1).length&&index(i-1)>=0&&index(i-1)>=en.length-2)
   return {...make(en.length-1,en.length-1,'insert','建议追加在最后一句之后，保留全部原文'),side:'after'}
  if(!i&&hits(0)[0].length&&index(0)===0)
   return {...make(0,0,'insert','建议在第一句之前插入'),side:'before'}
  if(leftOk&&rightOk&&gap===0){
   const q=left<0?right:left
   return {...make(q,q,'insert',left<0?'建议在第一句之前插入':'建议在英文第 '+(q+1)+' 句之后插入'),side:left<0?'before':'after'}
  }
  return
 }
 // Use the gap bounded by unchanged anchors for insertions, deletions and
 // many-to-many edits. In an unbounded paragraph require positive evidence.
 const picks=Array.from({length:n},(_,t)=>index(i+t)),peak=picks[0]
 const editKind=m===0?'remove':n>1?'group':'single'
 const ok=leftOk&&rightOk&&gap>0&&gap<=Math.max(3,n+1)&&
   picks.every(x=>x<0||x>left&&x<right)&&(i||k)
 // Ignore a cue that belongs equally well to an adjacent unchanged
 // sentence. Such a cue must not expand a deletion across a boundary.
 const distinct=(h,t)=>hits(h)[t].filter(c=>!(i>0&&hits(i-1)[t].includes(c))&&!(k&&hits(j+1)[t].includes(c)))
 // A subject can continue into an adjacent English clause that also
 // translates the next (or previous) Chinese sentence. Never ask for
 // wholesale deletion of both English sentences in this situation.
 if(n===1&&peak>=0){
  const chunks=before[i].text.split(/[，；]|[;,]\s+|(?:而且|并且|以及)/).map(x=>x.trim()).filter(Boolean)
  if(chunks.length>1&&chunks.length<=10){
   const uniquePart=(piece,t,u)=>{
    const supported=new Set([...score(piece,en[t].text),...extra(piece,en[t].text)])
    const specific=distinct(i,t).filter(h=>supported.has(h)&&!hits(i)[u].includes(h)&&!/^(?:ref|fig|eq|label|emph|textbf|\d+)$/.test(h))
    // A generic subject word repeated in a neighbour is not a reason
    // to broaden the target into a sentence with a different translation.
    return specific.length>=(t===left||t===right?2:1)
   }
   for(const [a,b] of [[peak,peak+1],[peak-1,peak]]){
    if(a<0||b>=en.length||!((i>0&&a===left)||(k>0&&b===right)))continue
    if(!(/[,:;]/.test(en[a===left?a:b].text)||/\b(?:yet|but|while|whereas|although|and)\b/i.test(en[a===left?a:b].text)))continue
    if(uniquePart(chunks[0],a,b)&&uniquePart(chunks.at(-1),b,a)){
     return make(a,b,'shared','英文第 '+(a+1)+'–'+(b+1)+' 句包含相邻中文的意思，只改相关分句，请核对保留内容')
    }
   }
  }
 }
 if(ok&&gap>1&&(n>1||before.length!==en.length)){
  const shared=new Set()
  for(let h=i;h<=j;h++)for(let t=left+1;t<right;t++)if(distinct(h,t).length)shared.add(t)
  if(shared.size>=Math.min(2,gap)||n>1&&gap===n&&shared.size){
   // With a single changed clause, keep both unsupported edge sentences out.
   const lo=n===1?Math.min(...shared):left+1,hi=n===1?Math.max(...shared):right-1
   return make(lo,hi,m===0?'remove':'group','前后句与术语支持英文第 '+(lo+1)+'–'+(hi+1)+' 句，核对后采纳')
  }
 }
 if(n>1&&picks.every(x=>x>=0)){
  const a=Math.min(...picks),b=Math.max(...picks)
  if(b-a+1<=n&&new Set(picks).size===b-a+1)return make(a,b,editKind,'多处中文修改对应英文第 '+(a+1)+(a===b?'':'–'+(b+1))+' 句')
 }
 if(ok&&gap===1&&(n>1||peak<0)&&(i&&k||i&&left===i-1||k&&right===j+1)&&!hits(i).some((x,t)=>t!==left+1&&x.length>0))return make(left+1,left+1,editKind,'根据相邻的未改句推定第 '+(left+2)+' 句，请检查')
 if(n===1){
  const indices=hits(i).flatMap((a,t)=>distinct(i,t).length?[t]:[])
  if(en.length>before.length&&indices.length===2&&indices[1]===indices[0]+1&&/[，、；,]|并|以及|因此|故/.test(before[i].text)){
    const [a,b]=indices
    const independent=hits(i)[a].some(t=>!hits(i)[b].includes(t))&&hits(i)[b].some(t=>!hits(i)[a].includes(t))
    if(independent&&(!i||left!==a)&&(!k||right!==b)&&(!i||a||left<0)&&(!k||b<en.length-1||right<0))return make(a,b,m===0?'remove':'group','同一句中文的不同线索分布在英文第 '+(a+1)+'–'+(b+1)+' 句')
  }
  // A lone cue outside two distinct, stronger neighbours is ambiguous.
  if(i&&k&&left>=0&&right>left+1&&peak>=0&&(peak<left||peak>right)&&hits(i)[peak].length===1&&hits(i-1)[left].length>=2&&hits(j+1)[right].length>=2)
    return {ambiguous:true,why:'唯一匹配点在相邻未改句的范围外，请手选对应英文。'}
  if(peak>=0)return make(peak,peak,editKind,'第 '+(peak+1)+' 句匹配 '+hits(i)[peak].slice(0,6).join('、'))
 }
}
function windowRule(scope){
 if(scope?.kind==='insert')return scope.side==='before'?'Insert the new sentence BEFORE the first word of target. Keep every existing word and punctuation unchanged.':'Append the new sentence AFTER the entire target sentence. Keep the original anchor unchanged, including punctuation.'
 if(scope?.kind==='shared')return 'Only edit the changed clause in the target. At least one English sentence ALSO covers an unchanged Chinese sentence. Preserve that other proposition, its details and all unrelated words. Never delete the whole target.'
 if(scope?.kind==='remove')return 'Remove only the omitted propositions in target. Do not paraphrase surviving sentences. If all of target should be removed, use its exact text and new="".'
 if(scope?.kind==='group')return 'The Chinese differs across a group or one Chinese sentence maps to more than one English sentence. Apply only the changed propositions, across target sentences if needed.'
 return ''
}
module.exports={align,windowRule,extra}
