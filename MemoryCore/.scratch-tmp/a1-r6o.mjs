
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const snap = q("SELECT id, version, ts, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",T.team_id,T.user_id,T.agent_id)[0];
const p = JSON.parse(snap.payload_json);
const items = p.provenance.items;
let withDrift=0, backed=0, notBacked=0, samples=[];
for(const it of items){ const dr=it.drift; if(!dr?.at) continue; withDrift++;
  const c=q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?",T.team_id,T.user_id,T.agent_id,it.itemId,dr.at)[0].c;
  if(c>0) backed++; else { notBacked++; if(samples.length<10) samples.push([it.layer, it.itemId, dr.at, dr.verdict, dr.score]); }
}
console.log("snapshot="+snap.id+" v"+snap.version, "provenanceItems="+items.length, "withDriftBlock="+withDrift, "backedByLedgerDriftRow="+backed, "NOTbacked="+notBacked);
console.log("notBacked="+JSON.stringify(samples,null,0));
// also check whether any drift block's at is after the item's lastEvidenceAt etc
console.log("\n=== check: do provenance drift blocks match persona meta.lastDrift? ===");
let metaMatch=0, metaMismatch=0;
for(const it of items){ if(!it.drift?.at) continue;
  const row=q("SELECT meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",T.team_id,T.user_id,T.agent_id,it.itemId)[0];
  if(!row) continue; let m={}; try{m=JSON.parse(row.meta_json||"{}");}catch{}
  if(m.lastDrift?.at === it.drift.at) metaMatch++; else metaMismatch++;
}
console.log("metaMatch="+metaMatch, "metaMismatch="+metaMismatch);
db.close();
