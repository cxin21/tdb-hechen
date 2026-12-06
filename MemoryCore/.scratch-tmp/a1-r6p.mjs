
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const snap = q("SELECT id, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",T.team_id,T.user_id,T.agent_id)[0];
const items = JSON.parse(snap.payload_json).provenance.items;
console.log("=== M1. provenance drift verdict=freeze but no ledger row ===");
let cnt=0;
for(const it of items){ const dr=it.drift; if(!dr?.at || dr.verdict!=="freeze") continue;
  const c=q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift' AND at=?",T.team_id,T.user_id,T.agent_id,it.itemId,dr.at)[0].c;
  if(c>0) continue; cnt++;
  const rows=q("SELECT state, weight, valid_to, substr(meta_json,1,120) m FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",T.team_id,T.user_id,T.agent_id,it.itemId);
  const anyDrift=q("SELECT count(*) c, max(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='drift'",T.team_id,T.user_id,T.agent_id,it.itemId)[0];
  console.log(it.layer, it.itemId, "score="+dr.score, "driftAt="+dr.at.slice(5,19), "| persona:", rows.map(r=>r.state+"/w"+r.weight+"/vt="+(r.valid_to||"null")).join(","), "| anyLedgerDrift c="+anyDrift.c, "mx="+(anyDrift.mx||"-"));
}
console.log("freezeWithoutLedgerRow="+cnt);
db.close();
