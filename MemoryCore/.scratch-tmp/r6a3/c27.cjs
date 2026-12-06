const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('COLS', all("select name from pragma_table_info('soul_persona')").map(r=>r.name).join(','));
const orph=['human:pp-2717f18fed4f','human:pp-0a9ee8daa417-3d5121da','human:pp-0a9ee8daa417-7869daa7','human:pp-0a9ee8daa417-10a01280','values:d78f6c2d13faeb1c'];
for(const id of orph){
  const r=all("select item_id,layer,state,valid_from,valid_to,substr(text,1,40) t from soul_persona where item_id=?",id)[0];
  if(!r||r.error){console.log('MISS',id,JSON.stringify(r));continue;}
  const nx=all("select item_id,state,valid_from from soul_persona where layer=? and valid_from>=? order by valid_from limit 2",r.layer,r.valid_to);
  console.log('ORPH',id,'| layer='+r.layer,'state='+r.state,'to='+r.valid_to,'| NEXT='+JSON.stringify(nx));
}
// per-block compaction intervals for busiest block
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const byBlock={};for(const r of rows){(byBlock[r.block]=byBlock[r.block]||[]).push(r.ts)}
const sorted=Object.entries(byBlock).sort((a,b)=>b[1].length-a[1].length);
for(const [b,ts] of sorted.slice(0,3)){
  const gaps=[];for(let i=1;i<ts.length;i++)gaps.push((new Date(ts[i])-new Date(ts[i-1]))/1000);
  gaps.sort((x,y)=>x-y);
  console.log('BLOCK',b,'passes='+ts.length,'minGap_s='+gaps[0],'medianGap_s='+gaps[Math.floor(gaps.length/2)],'maxGap_s='+gaps[gaps.length-1]);
}
