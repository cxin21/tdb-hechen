
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rows = db.prepare("SELECT item_id,state,weight,valid_to,last_evidence_at,created_at,meta_json,substr(text,1,46) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship'").all(T.team,T.user,T.agent);
const objOf = r => { try { const m = JSON.parse(r.meta_json||"{}"); const o = m.object ?? m.objectKey ?? m.referent; return typeof o === "string" ? o : "(none)"; } catch { return "(bad)"; } };
const byObj = {};
for (const r of rows) { const o = objOf(r); (byObj[o] ||= []).push(r); }
console.log("OBJECT_DIST", JSON.stringify(Object.entries(byObj).map(([o,rs])=>({obj:o, n:rs.length, states:[...new Set(rs.map(r=>r.state))], vt: rs.filter(r=>r.valid_to).length}))));
const live = rows.filter(r=>(r.state==="active"||r.state==="degraded") && !r.valid_to);
console.log("LIVE_SORTED", JSON.stringify(live.sort((a,b)=> (b.weight-a.weight) || String(b.last_evidence_at).localeCompare(String(a.last_evidence_at))).map(r=>({id:r.item_id.slice(13), w:r.weight, st:r.state, lea:String(r.last_evidence_at).slice(0,16), obj:objOf(r).slice(0,12)}))));
const dead = rows.filter(r=>r.valid_to).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,6);
console.log("NEWEST_DEAD", JSON.stringify(dead.map(r=>({id:r.item_id.slice(13), w:r.weight, st:r.state, lea:String(r.last_evidence_at).slice(0,16), vt:String(r.valid_to).slice(0,19), sup:JSON.parse(r.meta_json||"{}").supersededBy?.slice(13)||null}))));
db.close();
