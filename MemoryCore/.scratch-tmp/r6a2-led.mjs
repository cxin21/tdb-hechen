import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
for (const r of db.prepare("SELECT at,action,layer,item_id,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN ? AND ? AND action NOT IN ('admit','invalidate') ORDER BY at").all(...T,"2026-11-20T04:40:00Z","2026-11-20T05:50:00Z")) console.log(JSON.stringify(r).slice(0,300));
console.log("--- migrations");
for (const r of db.prepare("SELECT * FROM soul_schema_migrations ORDER BY rowid DESC LIMIT 6").all()) console.log(JSON.stringify(r).slice(0,260));
db.close();
