
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
const snap = q("SELECT id, version, ts, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",...T)[0];
const p = JSON.parse(snap.payload_json);
const items = p.provenance.items.filter(i=>i.drift);
console.log("snapshot v"+snap.version, snap.ts, "withDrift="+items.length);
const keySets = {};
for (const i of items) { const k = Object.keys(i.drift).sort().join(","); keySets[k]=(keySets[k]||0)+1; }
console.log("drift key sets:", JSON.stringify(keySets, null, 1));
const mig = {}; const meth = {};
for (const i of items) { const m = String(i.drift.migrated); mig[m]=(mig[m]||0)+1; meth[i.drift.method]=(meth[i.drift.method]||0)+1; }
console.log("migrated dist:", JSON.stringify(mig), "method dist:", JSON.stringify(meth));
console.log("\n--- cross tab: migrated x ledger-row-exists ---");
let ct = {};
for (const i of items) {
  const has = q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at=? AND action='drift'",...T,i.itemId,i.drift.at)[0].c > 0;
  const k = "migrated="+i.drift.migrated+" ledger="+has+" method="+i.drift.method+" verdict="+i.drift.verdict;
  ct[k]=(ct[k]||0)+1;
}
console.log(JSON.stringify(ct, null, 1));
console.log("\n--- DB meta_json.lastDrift for 6 sample items (does DB have migrated?) ---");
for (const i of items.slice(0,6)) {
  const r = q("SELECT state, weight, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer=? AND item_id=?",...T,i.layer,i.itemId)[0];
  let ld = null; try { ld = JSON.parse(r?.meta_json||"{}").lastDrift; } catch {}
  console.log(i.layer+"/"+i.itemId.slice(0,24), "| prog.migrated="+i.drift.migrated, "prog.method="+i.drift.method, "| db.lastDrift.at="+(ld?.at||"none"), "db.migrated="+(ld? ("migrated" in ld? ld.migrated : "MISSING") : "-"));
}
db.close();
