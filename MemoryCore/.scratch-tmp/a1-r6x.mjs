
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== P1. self:hx-47e2ffc59513 update rows: before_json evidenceDays/evidenceIds/state ===");
for (const r of q("SELECT at, before_json, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action='update' ORDER BY at LIMIT 8",T.team_id,T.user_id,T.agent_id)) {
  let b={}; try{b=JSON.parse(r.before_json||"{}");}catch{}
  console.log(r.at.slice(5,19), "prevState="+b.state, "w="+b.weight, "days="+JSON.stringify(b.evidenceDays), "evIds="+JSON.stringify((b.evidenceIds||[]).slice(-3)), "nowEv="+r.evidence_json);
}
console.log("\n=== P2. identity item evidence growth across 11-20 5 updates (item f43d5c55) ===");
for (const r of q("SELECT at, before_json, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='identity:f43d5c55e118267c' AND action='update' AND at>='2026-11-20' ORDER BY at",T.team_id,T.user_id,T.agent_id)) {
  let b={}; try{b=JSON.parse(r.before_json||"{}");}catch{}
  let ev=[]; try{ev=JSON.parse(r.evidence_json||"[]");}catch{}
  console.log(r.at.slice(5,19), "state="+b.state, "w="+b.weight, "days="+JSON.stringify(b.evidenceDays), "prevEvCount="+(b.evidenceIds||[]).length, "nowEvCount="+ev.length);
}
console.log("\n=== P3. do all 21 identity items get the same new evidence ids on 11-20? ===");
const rows = q("SELECT item_id, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update' AND at>=? ORDER BY at DESC",T.team_id,T.user_id,T.agent_id,"2026-11-20");
const lastPer = {};
for (const r of rows) if(!lastPer[r.item_id]) lastPer[r.item_id]=r.evidence_json;
const vals = Object.values(lastPer);
console.log("items="+vals.length, "distinctEvidenceJson="+new Set(vals).size);
console.log("sample last ev="+String(vals[0]).slice(0,220));
db.close();
