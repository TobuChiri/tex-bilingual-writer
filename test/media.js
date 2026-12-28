'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {install,html,parseData,currentTable,updateTable,renderFigure,renderTable,planImage,collect}=require('../media')
async function run(){
 const {localUri,insertionLine}=require('../media')
 const sample='\\begin{document}\n% 中文对照\n% 例子\nExample\nline two\n% 中文对照\n% 第二段\nSecond.\n\n\\end{document}'
 for(const line of [1,2,3,4])assert.equal(insertionLine(sample,line),4)
 assert.equal(insertionLine(sample,7),7)
 assert.equal(insertionLine(sample,8),8)
 assert.equal(insertionLine('\\begin{abstract}\nTest\n\\end{abstract}',1),-1)
 assert.equal(insertionLine('\\[\n\n\\]',1),-1)
 assert.equal(insertionLine('A {group\n\n}',1),-1)
 for(const fsPath of ['\\\\host\\share\\file.pdf','//host/share/file.pdf','/%2fhost/path.png'])assert.equal(localUri({scheme:'file',fsPath}),false)
 assert.equal(localUri({scheme:'file',authority:'host',fsPath:__filename}),false)
 const a=parseData('A,B\r\n"multi, line","he said ""hello"""\r\n1,42%\r\n')
 assert.deepEqual(a,[['A','B'],['multi, line','he said "hello"'],['1','42\\%']])
 assert.deepEqual(parseData('A\tB\nC\t'),[['A','B'],['C','']])
 assert.throws(()=>parseData('ab,cd\na,b,c'))
 const latex=renderTable(a,{wide:true,title:'A & B',label:'tab:x'})
 assert.ok(latex.includes('\\begin{table*}'))
 const t=currentTable(latex,latex.indexOf('multi'))
 assert.deepEqual(t.rows,a)
 assert.equal(updateTable(t,t.rows),t.old)
 const legacy=String.raw`\begin{tabular*}{\columnwidth}{@{\extracolsep{\fill}}lr@{}}\toprule
% 中文对照
% 方法 & 数值\\
Model & Value\\\midrule
% 中文对照
% 基线 & 0.91\\
Baseline & 0.91\\
\bottomrule
\end{tabular*}`.replace(/\n/g,'\r\n')
 const orig=currentTable(legacy,legacy.indexOf('Model'))
 assert.equal(updateTable(orig,orig.rows),orig.old)
 assert.equal(updateTable(orig,[orig.rows[0],['Baseline','0.92']]),orig.old.replace('Baseline & 0.91','Baseline & 0.92'))
 assert.throws(()=>updateTable(orig,[['short']]))
 assert.throws(()=>updateTable(orig,[orig.rows[0],['unsafe & changed','0.92']]))
 assert.throws(()=>currentTable(legacy.replace('Baseline','\\multicolumn{2}{l}{Model}'),legacy.indexOf('Model')))
 assert.throws(()=>currentTable(legacy.replace('Baseline','\\begin{array}'),legacy.indexOf('Model')))
 assert.equal(currentTable(legacy,legacy.length),undefined)
 assert.throws(()=>renderFigure('../outside.png',{width:1}))
 assert.throws(()=>renderFigure('figures/x.png',{width:1.01}))
 assert.match(renderFigure('x.png',{width:0.7,title:'Accuracy 90%',zh:'准确率',label:'fig:x'}),/\\caption\{Accuracy 90\\%\}\\label\{fig:x\}/)
 const script=html('https://*.vscode-cdn.net').match(/<script nonce="[a-f0-9]+">([\s\S]*?)<\/script>/)[1]
 assert.doesNotThrow(()=>new Function(script))
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tex-media-test-'))
 const dir=path.join(root,'paper'),local=path.join(dir,'figures','test.png'),external=path.join(root,'external image.pdf')
 await fs.mkdir(path.dirname(local),{recursive:true})
 const png=Buffer.from('89504e470d0a1a0a','hex')
 await fs.writeFile(local,png);await fs.writeFile(external,'test')
 assert.equal((await planImage(dir,local)).file,'figures/test.png')
 assert.match((await planImage(dir,external)).file,/^figures\/external_image-[a-f\d]+\.pdf$/)
 const file=path.join(dir,'main.tex')
 await fs.writeFile(file,'% \\includegraphics{unknown.pdf}\n\\input{sub}\n\\ref{fig:x}')
 await fs.writeFile(path.join(dir,'sub.tex'),renderFigure('figures/test.png',{width:0.9,label:'fig:x',title:'Test'})+'\n\\input{main}')
 const result=await collect(dir,file,()=>undefined)
 assert.equal(result.items.length,1)
 assert.equal(result.items[0].refs.length,1)
 assert.equal(result.items[0].img,local)
 let paste,drop,enabled=true
 const v={workspace:{isTrusted:true},languages:{
  registerDocumentDropEditProvider(_,p){drop=p;return {dispose(){}}},
  registerDocumentPasteEditProvider(_,p){paste=p;return {dispose(){}}}},
  DocumentDropOrPasteEditKind:{Empty:{append:()=>1}},
  DocumentPasteEdit:class{constructor(text){this.text=text}},
  DocumentDropEdit:class{constructor(text){this.text=text}},
  Uri:{file:x=>x,parse:x=>({fsPath:external,scheme:'file'})},
  WorkspaceEdit:class{createFile(dest,opts){this.opts=opts;this.dest=dest}}
 }
 const instance=install({v,register(){},config:()=>({get:()=>enabled})})
 const doc={fileName:file,uri:{scheme:'file',fsPath:file},lineAt:i=>({text:i?'text':''}),getText:()=>'\ntext'},transfer=new Map([['image/png',{asFile:()=>({data:()=>png})}],['text/uri-list',{asString:()=>'file:///img.pdf'}]])
 const [edit]=await paste.provideDocumentPasteEdits(doc,[{isEmpty:true,start:{line:0}}],transfer,{}, {})
 assert.match(edit.text,/figures\/clipboard-/)
 assert.equal(edit.additionalEdit.opts.overwrite,false)
 const extra=await drop.provideDocumentDropEdits(doc,{line:0},transfer,{})
 assert.match(extra.text,/external_image-/)
 assert.equal(await paste.provideDocumentPasteEdits(doc,[{isEmpty:true,start:{line:1}}],transfer,{},{}),undefined)
 assert.equal(await drop.provideDocumentDropEdits(doc,{line:1},transfer,{}),undefined)
 for(const raw of ['file:////share/a.pdf','file://server/share/a.pdf','file:///%2fshare/a.pdf','file:///%5Cshare/a.pdf','file:///%252fshare/a.pdf']){
  assert.equal(await drop.provideDocumentDropEdits(doc,{line:0},new Map([['text/uri-list',{asString:()=>raw}]]),{}),undefined)
 }
 enabled=false
 assert.equal(await drop.provideDocumentDropEdits(doc,null,transfer,{}),undefined)
 instance.dispose()
 for(const x of [local,external,file,path.join(dir,'sub.tex')])await fs.unlink(x)
 for(const x of [path.dirname(local),dir,root])await fs.rmdir(x)
 console.log('PASS: tables, comments, local figure operations, paste/drop and gallery')
}
run().catch(e=>{console.error(e);process.exitCode=1})
