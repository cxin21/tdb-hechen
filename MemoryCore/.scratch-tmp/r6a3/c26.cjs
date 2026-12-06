const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
// 1) compaction passes inside current process window
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const cut='2026-11-20T10:23';
const inside=rows.filter(r=>r.ts>=cut);
console.log('PASSES_SINCE_1023',new Set(inside.map(r=>r.ts)).size,'ROWS',inside.length,'BLOCKS',new Set(inside.map(r=>r.block)).size,'dc',inside.reduce((s,r)=>s+(r.droppedClaims||0),0),'de',inside.reduce((s,r)=>s+(r.droppedEvents||0),0));
// 2) orphan successor derivable?
for(const id of ['human:pp-0a9ee8daa417-10a01280','values:d78f6c2d13faeb1c']){
  const r=all("select item_id,layer,state,valid_from,valid_to,updated_time,substr(text,1,60) t from soul_persona where item_id=?",id)[0];
  const next=all("select item_id,state,valid_from from soul_persona where layer=? and valid_from>=? order by valid_from limit 3",r.layer,r.valid_to);
  console.log('ORPHAN',id,JSON.stringify(r),'NEXT='+JSON.stringify(next));
}
// 3) similarity of the 3 recent near-dup pairs
function norm(s){return String(s||'').toLowerCase().replace(/[\s\u3000]+/g,'')}
function bg(s){const o=new Set();for(let i=0;i<s.length-1;i++)o.add(s.slice(i,i+2));if(s.length===1)o.add(s);return o}
function jac(a,b){if(!a.size&&!b.size)return 1;let i=0;for(const x of a)if(b.has(x))i++;return i/(a.size+b.size-i)}
const pairs=[['m_1795160901488_c86257a3','m_d17f71aae4e615befeb551ea'],['m_1795153368634_58fd7c71','m_79b3f9cfe11b732677487867'],['m_f2c8d853a8f64726e99a4383','m_b76af82a79b5b02750943cfa']];
for(const [a,b] of pairs){const ra=all("select content from l1_records where record_id=?",a)[0],rb=all("select content from l1_records where record_id=?",b)[0];
 const sim=jac(bg(norm(ra.content)),bg(norm(rb.content)));
 const edge=all("select type,strength from l1_links where (source_id=? and target_id=?) or (source_id=? and target_id=?)",a,b,b,a);
 console.log('PAIR',a.slice(0,12),b.slice(0,12),'SIM',sim.toFixed(3),'EDGE',JSON.stringify(edge));}
