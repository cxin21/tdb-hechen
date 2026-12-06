
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const snap = db.prepare("SELECT ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
const lines = String(p.text||"").split(/\r?\n/);
// find 我们 block
let s=-1;
for (let i=0;i<lines.length;i++) if (lines[i].includes("我们") && /^#+\s/.test(lines[i])) { s=i; break; }
const blk=[];
for (let i=s+1;i<lines.length;i++){ if(/^#+\s/.test(lines[i])) break; blk.push(lines[i]); }
console.log("SNAP", snap.version, snap.ts);
console.log("US_BLOCK_HEADER_LINE", s>=0?lines[s]:"NOT_FOUND");
console.log("US_BLOCK", JSON.stringify(blk.filter(x=>x.trim())));
const rel = db.prepare("SELECT item_id,state,weight,valid_to,evidence_json,text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state IN ('active','degraded') AND (valid_to IS NULL OR valid_to='')").all(T.team,T.user,T.agent);
const human = db.prepare("SELECT item_id,state,valid_to,text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='human' AND state IN ('active','degraded') AND (valid_to IS NULL OR valid_to='')").all(T.team,T.user,T.agent);
const joined = lines.join("\n");
console.log("REL_IN_CARD", JSON.stringify(rel.map(r=>({id:r.item_id.slice(13), st:r.state, ev:(JSON.parse(r.evidence_json||'[]')).length, inCard: joined.includes(String(r.text).slice(0,30))}))));
console.log("HUMAN_IN_CARD", JSON.stringify(human.map(r=>({id:r.item_id.slice(3,17), st:r.state, inCard: joined.includes(String(r.text).slice(0,20))}))));
db.close();
