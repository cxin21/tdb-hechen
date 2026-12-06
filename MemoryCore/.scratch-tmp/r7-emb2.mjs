
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const raw=await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json();
const s=raw.data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
const hashes=new Set(), sigs=new Set(); let lrows=0, firstTs=null;
for(const line of fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(typeof p.textHash!=='string'||!/^[0-9a-f]{64}$/u.test(p.textHash))continue;
  const at=Date.parse(p.ts); if(!Number.isFinite(at)||at<fromMs)continue;
  if(p.teamId!==undefined&&p.teamId!==T)continue;
  if(p.agentId!==undefined&&p.agentId!==A)continue;
  if(p.userId!==undefined&&p.userId!==U)continue;
  lrows++; hashes.add(p.textHash);
  if(firstTs===null||at<firstTs)firstTs=at;
  if(Array.isArray(p.signatures))for(const g of p.signatures){if(typeof g!=='string')continue;const t=g.trim();if(t.length<2||t.length>12)continue;sigs.add(t);}
}
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const rows=db.prepare("SELECT message_text, timestamp FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND timestamp<=? AND team_id=? AND user_id=? AND agent_id=? ORDER BY timestamp ASC LIMIT 5000").all(fromMs,toMs,T,U,A);
const seen=[]; for(const r of rows){ if(typeof r.message_text!=='string'||r.message_text.trim()==='')continue; seen.push({text:r.message_text,hits:[...sigs].filter(x=>r.message_text.includes(x)),atMs:r.timestamp}); }
const seg=(rs)=>{const n=rs.length,w=rs.filter(r=>r.hits.length>0).length;const ch=rs.reduce((a,r)=>a+r.text.replace(/\s/gu,'').length,0);const st=rs.reduce((a,r)=>a+Math.max(1,r.text.split(/[。！？!?\n]+/u).map(x=>x.trim()).filter(Boolean).length),0);return{replies:n,withSignature:w,hitRate:n===0?0:Math.round(w/n*1000)/1000,avgSentenceLen:st===0?0:Math.round(ch/st*10)/10}};
const by={}; for(const r of seen)for(const h of r.hits)by[h]=(by[h]||0)+1;
const e=s.embodiment;
console.log(JSON.stringify({
 prod:{signatures:e.signatures,replies:e.replies,withSignature:e.withSignature,hitRate:e.hitRate,avgSentenceLen:e.avgSentenceLen,bySignature:e.bySignature,before:e.before,after:e.after},
 mine:{signatures:sigs.size,replies:seg(seen).replies,withSignature:seg(seen).withSignature,hitRate:seg(seen).hitRate,avgSentenceLen:seg(seen).avgSentenceLen,bySignature:by,before:seg(seen.filter(r=>r.atMs<firstTs)),after:seg(seen.filter(r=>r.atMs>=firstTs))},
},null,1));
