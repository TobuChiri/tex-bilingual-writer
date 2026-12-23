'use strict'
const {changes}=require('../inlineDiff')
const assert=require('node:assert/strict')
function check(a,b){
 const result=changes(a,b)
 let text=a,limit=a.length
 for(const {start,end,text:s} of result.reverse()){
  assert(start>=0&&start<=end&&end<=limit)
  text=text.slice(0,start)+s+text.slice(end)
  limit=start
 }
 assert.equal(text,b)
}
for(const [a,b] of [
 ['B can locate','we want B to locate'],['An image.','An image. Add text.'],
 ['A. B. C.','A. C.'],['4.05\\% vs. 3.02\\%','4.50\\% vs. 3.03\\%'],
 ['','abc'],['old',''],['🖼 A ⬆','🖼 B ⬆'],['a '.repeat(500),'b '.repeat(500)]
]){check(a,b);check(b,a)}
let seed=42
function rand(){seed=seed*16807%2147483647;return seed}
const row=()=>Array.from({length:rand()%40},()=>['a','B','3','%',' ','\\cite{x}',',','😀','b','...'][rand()%10]).join('')
for(let i=0;i<2000;i++)check(row(),row())
const c=require('../package.json').contributes
assert.equal(c.configuration.properties['texBilingual.inlineSuggest'].default,false)
for(const key of ['tab','escape']){
 const b=c.keybindings.find(row=>row.key===key)
 for(const test of ['texBilingual.inlineReady','!suggestWidgetVisible','!inlineSuggestionVisible','!inSnippetMode','editorTextFocus'])assert(b.when.includes(test))
}
console.log('PASS: inline change reconstruction, 2000 randomized pairs, shortcut guards')
