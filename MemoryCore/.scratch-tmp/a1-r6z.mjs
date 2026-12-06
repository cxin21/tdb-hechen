
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
const snap = q("SELECT id, version, ts, content_hash, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",...T)[0];
const p = JSON.parse(snap.payload_json);
console.log("snapshot id="+snap.id, "v"+snap.version, snap.ts, "hash="+String(snap.content_hash).slice(0,12));
const items = p.provenance.items.filter(i=>i.drift);
console.log("provenance items="+p.provenance.items.length, "withDrift="+items.length);
const verdicts = {};
for (const i of items) verdicts[i.drift.verdict]=(verdicts[i.drift.verdict]||0)+1;
console.log("drift verdict dist:", JSON.stringify(verdicts));
let matched=0, unmatched=[];
for (const i of items) {
  const at = i.drift.at;
  const rows = q("SELECT entry_id, action FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at=? AND action='drift'",...T,i.itemId,at);
  if (rows.length) matched++; else unmatched.push(i);
}
console.log("matched="+matched, "unmatched="+unmatched.length);
const unV={}; for(const i of unmatched) unV[i.drift.verdict]=(unV[i.drift.verdict]||0)+1;
console.log("unmatched verdict dist:", JSON.stringify(unV));
console.log("--- unmatched detail (verdict!=ok first, up to 24) ---");
const sorted = unmatched.slice().sort((a,b)=> (a.drift.verdict==='ok'?1:0)-(b.drift.verdict==='ok'?1:0));
for (const i of sorted.slice(0,24)) console.log(i.layer+":"+i.itemId.slice(0,22), "state="+i.state, "w="+i.weight, "verdict="+i.drift.verdict, "score="+i.drift.score, "at="+i.drift.at, "ev="+i.evidenceTotal);
console.log("\n--- for unmatched with verdict freeze, what is persona state NOW ---");
let frozenRows=[];
for (const i of unmatched) if (i.drift.verdict!=="ok") {
  const r = q("SELECT state, weight, valid_to, last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer=? AND item_id=?",...T,i.layer,i.itemId)[0];
  frozenRows.push([i.layer+":"+i.itemId.slice(0,20), i.drift.verdict, r?r.state:"MISSING", r?r.weight:"-", r?(r.valid_to||"live"):"-"].join(" | "));
}
console.log(frozenRows.join("\n"));
db.close();
