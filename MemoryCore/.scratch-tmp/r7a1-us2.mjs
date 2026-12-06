
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rows = db.prepare("SELECT item_id, text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship'").all(T.team,T.user,T.agent);
const key = rows.map(r=>({id:r.item_id.slice(13), pre:String(r.text).replace(/\s+/g,' ').trim().slice(0,40)}));
const snaps = db.prepare("SELECT ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts ASC").all(T.team,T.user,T.agent);
const cnt = {}; let parsed=0; const usTexts=new Set(); const byDay={};
for (const s of snaps) {
  let p; try{p=JSON.parse(s.payload_json);}catch{continue;}
  const lines=String(p.text||'').split(/\r?\n/);
  let s0=-1;
  for(let i=0;i<lines.length;i++){ if(/^#+\s*我们\s*$/.test(lines[i])||lines[i].trim()==='我们'){s0=i;break;} }
  if(s0<0) continue; parsed++;
  const blk=[]; for(let i=s0+1;i<lines.length;i++){ if(/^#+\s/.test(lines[i])||(lines[i].trim()&&!lines[i].startsWith(' '))){ if(/^#+\s/.test(lines[i])) break; } blk.push(lines[i]); }
  const body=blk.join('\n'); usTexts.add(body.trim());
  const day=String(s.ts).slice(0,10); byDay[day]=byDay[day]||new Set(); byDay[day].add(body.trim());
  for(const k of key){ if(body.includes(k.pre)) cnt[k.id]=(cnt[k.id]||0)+1; }
}
console.log("SNAPS", snaps.length, "US_PARSED", parsed, "DISTINCT_US_BLOCK", usTexts.size);
console.log("US_HITS", JSON.stringify(Object.entries(cnt).sort((a,b)=>b[1]-a[1]).slice(0,10)));
console.log("US_DISTINCT_PER_DAY", JSON.stringify(Object.entries(byDay).map(([d,s])=>[d,s.size])));
db.close();
