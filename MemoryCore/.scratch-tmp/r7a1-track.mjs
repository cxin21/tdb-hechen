
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rows = db.prepare("SELECT item_id, state, weight, valid_to, evidence_json, last_evidence_at, text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship'").all(T.team,T.user,T.agent);
const key = {};
for (const r of rows) key[r.item_id] = r.text.slice(0, 40);
const snaps = db.prepare("SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts ASC").all(T.team,T.user,T.agent);
const stat = {};
for (const [id, pre] of Object.entries(key)) stat[id] = { pre, hits: 0, first: null, last: null, state: rows.find(r=>r.item_id===id).state, ev: (JSON.parse(rows.find(r=>r.item_id===id).evidence_json||'[]')).length };
for (const s of snaps) {
  let p; try { p = JSON.parse(s.payload_json); } catch { continue; }
  const txt = String(p.text||"");
  for (const [id, o] of Object.entries(stat)) { if (txt.includes(o.pre)) { o.hits++; if(!o.first) o.first=s.ts; o.last=s.ts; } }
}
console.log("SNAP_TOTAL", snaps.length);
console.log("REL_PRESENCE", JSON.stringify(Object.entries(stat).map(([id,o])=>({id:id.slice(13), st:o.state, ev:o.ev, hits:o.hits, first:String(o.first).slice(0,10), last:String(o.last).slice(0,10)})).sort((a,b)=> b.hits-a.hits).slice(0,12)));
const structRel = db.prepare("SELECT COUNT(*) c FROM soul_person_relation WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent);
console.log("PERSON_RELATION_ROWS", JSON.stringify(structRel));
db.close();
