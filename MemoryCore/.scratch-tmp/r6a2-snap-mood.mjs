
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
const rows=q("SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts BETWEEN '2026-11-20T04:40' AND '2026-11-20T05:10' ORDER BY ts",T,U,A);
console.log(JSON.stringify(rows.map(r=>{
  let t=""; try{ const p=JSON.parse(r.payload_json); t=p.text||JSON.stringify(p).slice(0,200);}catch{t=String(r.payload_json).slice(0,200);}
  const m=t.match(/近期心境[^\n]{0,80}/); const bl=t.match(/底子[^。]{0,20}/);
  return {ts:r.ts, version:r.version, mood: m?m[0]:"(无)", tone: bl?bl[0]:"(无)"};
}),null,1));
db.close();
