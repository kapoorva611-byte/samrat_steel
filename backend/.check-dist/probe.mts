import fs from 'node:fs';
import path from 'node:path';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {layout} from '../src/modules/catalogue/pdfLayout.ts';
const dir='C:/Users/apoor/Downloads';
const files=['A4 MF Catalogue EAST Final Low Res.pdf','FULLRANGE CATALOGUE OPTION_MAY2026.pdf','READY FURNITURE FINAL PPT NEW PRODUCT.pdf'];
for (const [i,f] of files.entries()){
 const doc=await getDocument({data:new Uint8Array(fs.readFileSync(path.join(dir,f))),verbosity:0}).promise;
 let report=[];
 for(let n=1;n<=doc.numPages;n++){
  let page=await doc.getPage(n), v=page.getViewport({scale:1}), scale=Math.min(2600/Math.max(v.width,v.height),4);
  v=page.getViewport({scale});
  const lines=[];
  for(let t of (await page.getTextContent()).items){
   if(!('str' in t)||!t.str.trim())continue;
   const [x,y]=v.convertToViewportPoint(t.transform[4],t.transform[5]);
   lines.push({x,y,w:t.width*scale,h:t.height*scale,text:t.str.trim().replace(/\s+/g,' ')});
  }
  const {models,library}=layout(lines,v.width,v.height,{brand:'Test',category:'Furniture'});
  report.push({n,w:v.width,h:v.height,lines,models:models.map(m=>({name:m.data.name,variants:m.data.variants,samples:m.samples})),library});
  page.cleanup();
 }
 fs.writeFileSync('.check-dist/labels'+i+'.json', JSON.stringify(report));
 console.log(f,report.length,report.map(r=>[r.n,r.lines.length,r.models.length,r.models.reduce((a,m)=>a+m.samples.length,0),r.library.length].join(':')).join(' '));
 await doc.destroy();
}
