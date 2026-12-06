
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const q=(sql,...a)=>db.prepare(sql).all(T.team,T.user,T.agent,...a);
const rel = q("SELECT item_id,state,weight,valid_to,evidence_json,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state IN ('active','degraded') AND (valid_to IS NULL OR valid_to='')");
console.log("REL_SORT", JSON.stringify(rel.map(r=>({id:r.item_id.slice(13), ev:(JSON.parse(r.evidence_json||'[]')).length, w:r.weight, st:r.state, lea:String(r.last_evidence_at).slice(0,16)})).sort((a,b)=> b.ev-a.ev || b.w-a.w || b.lea.localeCompare(a.lea))));
const snap = db.prepare("SELECT payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
console.log("BLOCK_META", JSON.stringify(p.blocks.map(b=>({t:b.title, src:b.source, conf:b.confidence, n:(b.lines||b.items||[]).length})).slice(0,12)));
console.log("BOUNDARY_ROWS", JSON.stringify(q("SELECT item_id,state,weight,valid_to,substr(text,1,50) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='boundary'")));
db.close();
