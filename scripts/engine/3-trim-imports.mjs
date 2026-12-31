import fs from 'fs';import {parse} from 'acorn';
const b=fs.readFileSync('build/rhwp_bg.wasm');const m=new WebAssembly.Module(b);
const need=new Set(WebAssembly.Module.imports(m).map(i=>i.name));console.log('imports',need.size,'exports',WebAssembly.Module.exports(m).length);
let s=fs.readFileSync('build/rhwp.stage.js','utf8');
const cut=(s,rs)=>{rs.sort((a,b)=>b[0]-a[0]);for(const[a,b]of rs)s=s.slice(0,a)+s.slice(b);return s};
const P=s=>parse(s,{ecmaVersion:'latest',sourceType:'module'});
let rs=[],have=new Set;
(function w(n){if(!n||typeof n!=='object')return;if(Array.isArray(n))return n.forEach(w);
 if(n.type==='ObjectExpression'&&n.properties.length>20)for(const p of n.properties){const k=p.key?.name??p.key?.value;have.add(k);if(!need.has(k)&&k!=='__proto__'){let e=p.end;if(s[e]===',')e++;rs.push([p.start,e]);}}
 for(const k in n)if(k!=='type')w(n[k])})(P(s));
s=cut(s,rs);console.log('missing',[...need].filter(x=>!have.has(x)));
for(;;){const t=P(s);rs=[];for(const n of t.body){const names=n.type==='FunctionDeclaration'?[n.id.name]:n.type==='VariableDeclaration'&&n.declarations.length===1?[n.declarations[0].id.name]:null;if(!names)continue;
 const rest=s.slice(0,n.start)+s.slice(n.end);if(!new RegExp('(?<![\\w$])'+names[0].replace(/\$/g,'\\$')+'(?![\\w$])').test(rest))rs.push([n.start,n.end]);}
 if(!rs.length)break;s=cut(s,rs);}
s='// @rhwp/core 0.9.3 (MIT)에서 뷰어가 쓰는 부분만 남긴 파일. 원본: https://github.com/edwardkim/rhwp\n'+s.replace(/\n[ \t]*(?=\n[ \t]*\n)/g,'').replace(/\n(\s*\n)+/g,'\n\n');
P(s);fs.writeFileSync('build/rhwp.js',s);console.log('js',s.length);
