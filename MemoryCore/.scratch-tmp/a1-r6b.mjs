
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);

// A2: per identity item today — do update rows change hash / bring new evidence?
console.log("=== A2 identity update per item today ===");
const per = q(`SELECT item_id, count(*) c,
  count(DISTINCT before_hash) dbh, count(DISTINCT after_hash) dah,
  count(DISTINCT evidence_json) dev, min(at) f, max(at) l
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update'
  AND at>='2026-11-20' GROUP BY item_id ORDER BY c DESC`, T.team_id,T.user_id,T.agent_id);
console.log(per.map(r=>`${r.item_id} c=${r.c} beforeHashes=${r.dbh} afterHashes=${r.dah} evJson=${r.dev} ${r.f.slice(11,19)}..${r.l.slice(11,19)}`).join("\n"));

// A3: one item's full sequence today
console.log("\n=== A3 sequence for the busiest item ===");
const busiest = per[0].item_id;
const seq = q(`SELECT at, action, substr(before_hash,1,8) bh, substr(after_hash,1,8) ah, evidence_json, substr(reason,1,50) rs
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at>='2026-11-20' ORDER BY at`, T.team_id,T.user_id,T.agent_id,busiest);
console.log(seq.map(r=>`${r.at.slice(11,19)} ${r.action} ${r.bh}->${r.ah} ev=${String(r.evidence_json).slice(0,60)} | ${r.rs}`).join("\n"));

// A4: does the same episode get attached to many distinct items (one event "covering a layer")?
console.log("\n=== A4 episode -> item spread (identity, 11-20) ===");
const eps = q(`SELECT evidence_json, count(*) c, count(DISTINCT item_id) items FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND at>='2026-11-20'
  GROUP BY evidence_json ORDER BY c DESC LIMIT 6`, T.team_id,T.user_id,T.agent_id);
console.log(eps.map(r=>`c=${r.c} items=${r.items} ev=${String(r.evidence_json).slice(0,120)}`).join("\n"));

// D2: provenance of the 4 expired rows that reach the card
console.log("\n=== D2 expired rows that render (declared layers) ===");
const rows = q(`SELECT layer, state, weight, substr(text,1,34) t, valid_from, valid_to, superseded_by,
  confidence, epistemic, substr(meta_json,1,240) mj, drift_json
  FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?
  AND valid_to IS NOT NULL AND trim(valid_to)<>'' AND layer IN ('boundary','values','narrative')
  ORDER BY layer, valid_to`, T.team_id,T.user_id,T.agent_id);
for (const r of rows) console.log(JSON.stringify({layer:r.layer,state:r.state,w:r.weight,text:r.t,from:r.valid_from,to:r.valid_to,supersededBy:r.superseded_by,conf:r.confidence,epi:r.epistemic,drift:r.drift_json,meta:r.mj}));

// H: lastDrift.migrated consistency with ledger drift rows
console.log("\n=== H lastDrift vs ledger ===");
const withLD = q(`SELECT item_id, layer, meta_json FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`, T.team_id,T.user_id,T.agent_id);
let mism = [], match = 0, ldMissingMigrated = 0, migratedTrue = 0, migratedFalse = 0;
for (const r of withLD) {
  let m = {}; try { m = JSON.parse(r.meta_json||"{}"); } catch {}
  const ld = m.lastDrift; if (!ld) continue;
  const has = one(`SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?`, T.team_id,T.user_id,T.agent_id,r.item_id,ld.at);
  const ledgerHas = has.c > 0;
  if (typeof ld.migrated !== "boolean") ldMissingMigrated += 1;
  else if (ld.migrated) migratedTrue += 1; else migratedFalse += 1;
  // ledger row exists iff migrated (per code contract: only write when migrated or declared hold)
  if (ledgerHas === Boolean(ld.migrated)) match += 1; else mism.push({item:r.item_id, at:ld.at, migrated:ld.migrated, ledgerHas});
}
console.log("persona rows with lastDrift=", withLD.length, "match=", match, "mismatch=", mism.length,
  "noMigratedField=", ldMissingMigrated, "migratedTrue=", migratedTrue, "migratedFalse=", migratedFalse);
console.log("mismatchSample=", mism.slice(0,6));
db.close();
