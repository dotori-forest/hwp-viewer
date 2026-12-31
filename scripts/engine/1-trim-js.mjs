import fs from 'fs';import {parse} from 'acorn';
let s=fs.readFileSync('node_modules/@rhwp/core/rhwp.js','utf8');
// 지울 클래스에 딸린 최상위 구문
s=s.replace(/^if \(Symbol\.dispose\) (DocumentExport|HwpViewer|Pdf\w+)\..*\n/gm,'').replace(/^const (DocumentExport|HwpViewer|Pdf\w+)Finalization = [\s\S]*?;\n(?=const|\n|function)/gm,'');
const cut=(s,rs)=>{rs.sort((a,b)=>b[0]-a[0]);for(const[a,b]of rs)s=s.slice(0,a)+s.slice(b);return s};
const KEEP=new Set(['__wrap','__destroy_into_raw','free','constructor','pageCount','getPageInfo','renderPageSvg','openWithPassword']);
let t=parse(s,{ecmaVersion:'latest',sourceType:'module'}),rs=[];
for(const n of t.body){const d=n.type==='ExportNamedDeclaration'&&n.declaration;if(!d)continue;
 if(d.type==='FunctionDeclaration')rs.push([n.start,n.end]);
 if(d.type==='ClassDeclaration'){if(d.id.name!=='HwpDocument')rs.push([n.start,n.end]);
  else for(const m of d.body.body)if(!KEEP.has(m.key.name))rs.push([m.start,m.end]);}}
s=cut(s,rs).replace(/(?:\s*\/\*\*(?:[^*]|\*(?!\/))*\*\/)+(?=\s*(?:\/\*\*|\n\s*\n))/g,'');
fs.writeFileSync('build/rhwp.stage.js',s);
const ex=[...new Set([...s.matchAll(/\bwasm\.([A-Za-z_]\w*)/g)].map(m=>m[1]))].filter(x=>!/^__wbg_(documentexport|hwpviewer|pdf)/.test(x));
fs.writeFileSync('build/keep.txt',ex.join('\n'));console.log(ex.join(' '),s.length);
