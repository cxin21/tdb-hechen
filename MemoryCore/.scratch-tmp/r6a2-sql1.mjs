import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = "team-2k12lgb650", U="usr-2m7b1144d9", A="agt-2m7buribzz";
const q = (s, ...p) => db.prepare(s).all(...p);
console.log("== recent mood events ==");
for (const r of q(`SELECT at,kind,label,delta_valence,delta_arousal,delta_intensity,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 12`,T,U,A))
  console.log(JSON.stringify(r));
console.log("== snapshots cols ==");
console.log(JSON.stringify(q("PRAGMA table_info(soul_snapshots)").map(c=>c.name)));
console.log("== snapshots count ==");
console.log(JSON.stringify(q(`SELECT COUNT(*) n FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=?`,T,U,A)));
console.log("== snapshots recent ==");
for (const r of q(`SELECT * FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 2`,T,U,A))
  console.log(JSON.stringify(r).slice(0,900));
db.close();