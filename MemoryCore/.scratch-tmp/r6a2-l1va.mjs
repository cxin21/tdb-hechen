
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
const tabs=q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%memor%' OR name LIKE '%record%')").map(r=>r.name);
let out={tabs};
for (const tn of tabs) {
  const c=q("PRAGMA table_info("+tn+")").map(x=>x.name);
  if (c.includes("valence")&&c.includes("arousal")) {
    const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
    const ten = c.includes("team_id");
    const rows = ten
      ? q("SELECT COUNT(*) n, SUM(CASE WHEN valence=arousal THEN 1 ELSE 0 END) same, SUM(CASE WHEN valence IS NULL OR arousal IS NULL THEN 1 ELSE 0 END) nulls FROM "+tn+" WHERE team_id=? AND user_id=? AND agent_id=?",...T)
      : q("SELECT COUNT(*) n, SUM(CASE WHEN valence=arousal THEN 1 ELSE 0 END) same FROM "+tn);
    const samp = ten ? q("SELECT valence,arousal,occurred_at FROM "+tn+" WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL ORDER BY occurred_at DESC LIMIT 6",...T) : [];
    out[tn]={rows,samp};
  }
}
console.log(JSON.stringify(out,null,1));
db.close();
