
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== G. gate_stats per day for stance/prefilter codes ===");
const g = q(`SELECT day, code, sum(count) c, max(last_at) last FROM soul_gate_stats
  WHERE team_id=? AND user_id=? AND agent_id=? AND (code IN ('stance_missing','dilemma_missing','episode_missing')
    OR code LIKE 'prefilter%') GROUP BY day, code ORDER BY day, c DESC`, T.team_id,T.user_id,T.agent_id);
for (const r of g) console.log(`${r.day} ${r.code.padEnd(24)} c=${String(r.c).padStart(4)} last=${r.last}`);

console.log("\n=== C2. self drift/update oscillation for self:hx-47e2ffc59513 (first 24 rows) ===");
const seq = q(`SELECT at, action, substr(before_hash,1,8) bh, substr(after_hash,1,8) ah, substr(reason,1,44) rs
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513'
  ORDER BY at LIMIT 24`, T.team_id,T.user_id,T.agent_id);
for (const r of seq) console.log(r.at.slice(5,19), r.action.padEnd(10), r.bh+"->"+r.ah, "|", r.rs);

console.log("\n=== C3. action counts for that item ===");
console.log(JSON.stringify(q(`SELECT action, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?
  AND item_id='self:hx-47e2ffc59513' GROUP BY action`, T.team_id,T.user_id,T.agent_id)));

console.log("\n=== H. lastDrift.migrated vs ledger drift row existence ===");
const withLD = q(`SELECT item_id, layer, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`, T.team_id,T.user_id,T.agent_id);
let match=0, mism=[], noField=0, t=0, f=0;
for (const r of withLD) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld) continue;
  const has=q(`SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?`,T.team_id,T.user_id,T.agent_id,r.item_id,ld.at)[0].c>0;
  if(typeof ld.migrated!=="boolean") noField++; else if(ld.migrated) t++; else f++;
  if(has===Boolean(ld.migrated)) match++; else mism.push({item:r.item_id,at:ld.at,mig:ld.migrated,ledger:has});
}
console.log("rowsWithLastDrift=",withLD.length,"match=",match,"mismatch=",mism.length,"noMigratedField=",noField,"true=",t,"false=",f);
console.log("mismatch=",JSON.stringify(mism.slice(0,5)));

console.log("\n=== I2. snapshots since restart (18:23 local = 10:23Z) ===");
const sn = q(`SELECT id, ts, version, substr(content_hash,1,12) h, length(payload_json) len FROM soul_snapshots
  WHERE team_id=? AND user_id=? AND agent_id=? AND ts>='2026-11-20T10:00' ORDER BY ts`, T.team_id,T.user_id,T.agent_id);
console.log(sn.map(s=>`${s.id} ${s.ts} v${s.version} len=${s.len} ${s.h}`).join("\n"));
db.close();
