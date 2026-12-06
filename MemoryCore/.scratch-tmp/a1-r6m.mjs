
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== L1. lastDrift.at vs drift ledger row (correct test) ===");
const rows = q("SELECT item_id, layer, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'",T.team_id,T.user_id,T.agent_id);
let hasRow=0, noRow=0, migTrue=0, migFalse=0, migMissing=0, noRowSample=[];
for (const r of rows){ let m={};try{m=JSON.parse(r.meta_json||"{}");}catch{}; const ld=m.lastDrift; if(!ld?.at) continue;
  const c=q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?",T.team_id,T.user_id,T.agent_id,r.item_id,ld.at)[0].c;
  if(c>0) hasRow++; else { noRow++; if(noRowSample.length<6) noRowSample.push([r.layer, r.item_id, ld.at]); }
  if(ld.migrated===true) migTrue++; else if(ld.migrated===false) migFalse++; else migMissing++;
}
console.log("rows="+rows.length, "ledgerRowAtSameTimestamp="+hasRow, "NOledgerRow="+noRow, "| migrated:true="+migTrue+" false="+migFalse+" missing="+migMissing);
console.log("noLedgerRowSample="+JSON.stringify(noRowSample));

console.log("\n=== L2. latest snapshot provenance drift blocks vs ledger ===");
const snap = q("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",T.team_id,T.user_id,T.agent_id)[0];
const p = JSON.parse(snap.payload_json);
const items = p.provenance?.items ?? [];
console.log("snapshot="+snap.id, "v"+snap.version, snap.ts, "provenanceItems="+items.length);
let withLastDrift=0, pNoRow=0, pRow=0, pSample=[];
for(const it of items){ const ld=it.lastDrift; if(!ld?.at) continue; withLastDrift++;
  const c=q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?",T.team_id,T.user_id,T.agent_id,it.itemId,ld.at)[0].c;
  if(c>0) pRow++; else { pNoRow++; if(pSample.length<8) pSample.push([it.layer, it.itemId, ld.at, ld.state, ld.score]); }
}
console.log("provenanceWithLastDrift="+withLastDrift, "backedByLedger="+pRow, "NOTbacked="+pNoRow);
console.log("notBackedSample="+JSON.stringify(pSample));

console.log("\n=== L3. self:hx-47e2ffc59513 drift vs update before_json ===");
for (const r of q("SELECT at, action, before_json, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action IN ('drift','update') ORDER BY at LIMIT 4",T.team_id,T.user_id,T.agent_id)) {
  let b={}; try{b=JSON.parse(r.before_json||"{}");}catch{}
  console.log(r.at.slice(5,19), r.action, "before.state="+b.state, "weight="+b.weight, "text.len="+(b.text||"").length, "driftHistory="+JSON.stringify(b.driftHistory), "ev="+r.evidence_json);
}
console.log("\n=== L4. identity update 11-20 reason distribution ===");
for (const r of q("SELECT reason, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update' AND at>=? GROUP BY reason ORDER BY c DESC",T.team_id,T.user_id,T.agent_id,"2026-11-20")) console.log("c="+r.c, r.reason);
db.close();
