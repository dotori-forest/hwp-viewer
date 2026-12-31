import fs from 'fs';import {createHash} from 'crypto';
import path from 'path';import {pathToFileURL} from 'url';
// 사용: node scripts/engine/compare.mjs <rhwp.js> <wasm> <결과.json> <샘플폴더>
const [,,js,wasm,out,dir]=process.argv;const {initSync,HwpDocument}=await import(pathToFileURL(path.resolve(js)));
globalThis.measureTextWidth=(f,t)=>{const z=parseFloat(f.match(/([\d.]+)px/)?.[1]||10);let w=0;for(const c of t)w+=c.codePointAt(0)<128?z*.5:z*.95;return w};
initSync({module:fs.readFileSync(wasm)});const R={},S=path.resolve(dir)+'/';
const fs_=fs.readdirSync(S,{recursive:true}).filter(f=>/\.(hwp|hwpx|hml)$/i.test(f)&&fs.statSync(S+f).size<4e6).sort();
const T=Date.now();
fs_.forEach((f,i)=>{if(i%(+process.env.EVERY||4))return;let r;try{const b=new Uint8Array(fs.readFileSync(S+f));let d;try{d=new HwpDocument(b)}catch(e){r='E:'+String(e).slice(0,80);if(/password-123456/.test(f)&&!/nopass/.test(f))d=HwpDocument.openWithPassword(b,'123456');else throw e}
 const n=d.pageCount(),h=createHash('sha1');h.update(String(n));for(let p=0;p<Math.min(n,8);p++){h.update(d.renderPageSvg(p));h.update(d.getPageInfo(p))}r=n+':'+h.digest('hex');d.free()}catch(e){r='E:'+String(e).slice(0,80)}R[f]=r});
fs.writeFileSync(out,JSON.stringify(R));console.log(Object.keys(R).length,'ms',Date.now()-T,Object.values(R).filter(x=>x[0]=='E').length);
