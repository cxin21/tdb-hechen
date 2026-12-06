
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("now:", new Date().toISOString());
console.log("gate_stats last_at (prod):", JSON.stringify(q("SELECT max(last_at) mx, sum(count) c FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=?",...T)[0]));
console.log("gate_stats today rows:", JSON.stringify(q("SELECT code, sum(count) c, max(last_at) mx FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=? AND day='2026-11-20' GROUP BY code",...T)));
console.log("\ntables with 'record':", q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%record%' LIMIT 20").map(r=>r.name).join(","));
console.log("\nmeta.lastDrift.at distribution (persona prod):");
const rows = q("SELECT layer, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T);
const byDay={};
for (const r of rows) { let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}; const ld=m.lastDrift; if(!ld) continue; const d=String(ld.at).slice(0,10); byDay[d]=(byDay[d]||0)+1; }
console.log(JSON.stringify(byDay,null,1));
db.close();
