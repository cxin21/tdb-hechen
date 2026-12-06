
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rel = db.prepare("SELECT item_id,state,weight,valid_to,evidence_json,last_evidence_at,created_at,text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state IN ('active','degraded') AND (valid_to IS NULL OR valid_to='')").all(T.team,T.user,T.agent);
for (const r of rel) console.log(JSON.stringify({id:r.item_id.slice(13), st:r.state, w:r.weight, ev:(JSON.parse(r.evidence_json||'[]')), created:String(r.created_at).slice(0,19), lea:String(r.last_evidence_at).slice(0,19), text:r.text.slice(0,160)}));
console.log("---CARD_LINES_REL---");
const snap = db.prepare("SELECT payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
const txt = String(p.text||"");
for (const r of rel) console.log(JSON.stringify({id:r.item_id.slice(13), inCard: txt.includes(r.text.slice(0,25))}));
db.close();
