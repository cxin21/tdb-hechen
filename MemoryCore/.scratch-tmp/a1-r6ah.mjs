
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
const rows = q("SELECT layer,item_id,state,weight,last_evidence_at,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T);
console.log("=== identity rows: lastDrift freeze, state active, no drift ledger at that at ===");
for (const r of rows) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld||ld.verdict!=="freeze") continue;
  const has = q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at=? AND action='drift'",...T,r.item_id,ld.at)[0].c>0;
  if (has || r.layer!=="identity") continue;
  const near = q("SELECT at, action, substr(reason,1,44) rsn FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at BETWEEN ? AND ? ORDER BY at",...T,r.item_id,
    new Date(Date.parse(ld.at)-90000).toISOString(), new Date(Date.parse(ld.at)+90000).toISOString());
  console.log("\n"+r.item_id, "state="+r.state, "w="+r.weight, "lastEv="+r.last_evidence_at, "ld.at="+ld.at, "score="+ld.score, "method="+ld.method, "anchorKey="+String(ld.anchorKey).slice(0,8));
  for (const n of near) console.log("    near:", n.at, n.action, "|", n.rsn);
}
console.log("\n=== 11-20 revival rows: before_json evidenceDays vs after evidenceDays ===");
for (const r of q("SELECT at, item_id, before_json, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='update' AND at>=? AND layer='identity' ORDER BY at LIMIT 3",...T,"2026-11-20")) {
  let b={}; try{b=JSON.parse(r.before_json||"{}");}catch{}
  console.log(r.at, r.item_id.slice(0,24), "beforeDays="+JSON.stringify(b.evidenceDays), "beforeState="+b.state, "evCount="+(JSON.parse(r.evidence_json||"[]")).length);
}
const last = q("SELECT evidence_ids_json FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at>=? LIMIT 1",...T,"2026-11-20T05:00:00").length;
console.log("\nepisodes after 11-20T05:00 count:", last);
for (const r of q("SELECT episode_id, at, day, layers_json, substr(agent_stance,1,30) a FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at>=? ORDER BY at LIMIT 8",...T,"2026-11-20T05:00:00")) console.log(r.at, r.episode_id, "day="+r.day, "layers="+r.layers_json, "|", r.a);
db.close();
