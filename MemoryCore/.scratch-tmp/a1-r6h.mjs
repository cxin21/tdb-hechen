
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== H. lastDrift.migrated vs ledger drift row ===");
const withLD = q(`SELECT item_id, layer, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`, T.team_id,T.user_id,T.agent_id);
let match=0, mism=[], noField=0, t=0, f=0;
for (const r of withLD) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld) continue;
  const has=q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?",T.team_id,T.user_id,T.agent_id,r.item_id,ld.at)[0].c>0;
  if(typeof ld.migrated!=="boolean") noField++; else if(ld.migrated) t++; else f++;
  if(has===Boolean(ld.migrated)) match++; else mism.push({item:r.item_id,at:ld.at,mig:ld.migrated,ledger:has});
}
console.log("rowsWithLastDrift=",withLD.length,"match=",match,"mismatch=",mism.length,"noMigratedField=",noField,"true=",t,"false=",f);
console.log("mismatchSample=",JSON.stringify(mism.slice(0,5)));
console.log("\n=== I2. snapshots 10:00Z onward ===");
for (const s of q("SELECT id, ts, version, substr(content_hash,1,12) h, length(payload_json) len FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts>=? ORDER BY ts",T.team_id,T.user_id,T.agent_id,"2026-11-20T10:00")) console.log(s.id, s.ts, "v"+s.version, "len="+s.len, s.h);
console.log("\n=== I3. self layer items states now ===");
console.log(JSON.stringify(q("SELECT state, count(*) c, sum(case when valid_to is not null and trim(valid_to)<>'' then 1 else 0 end) expired, max(last_evidence_at) mx FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='self' GROUP BY state",T.team_id,T.user_id,T.agent_id)));
db.close();
