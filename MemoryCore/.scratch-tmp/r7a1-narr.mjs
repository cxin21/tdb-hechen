
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const cols = db.prepare("PRAGMA table_info(soul_narrative)").all().map(c=>c.name);
console.log("NARR_COLS", JSON.stringify(cols));
const nar = db.prepare("SELECT * FROM soul_narrative WHERE team_id=? AND user_id=? AND agent_id=?").all(T.team,T.user,T.agent);
console.log("NARR_ROWS", nar.length);
for (const n of nar) console.log(JSON.stringify({id:n.chapter_id||n.id, status:n.status, title:n.title, len:String(n.text||n.body||'').length, head:String(n.text||n.body||'').slice(0,90)}));
const snap = db.prepare("SELECT payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
const txt = String(p.text||"");
const idx = txt.indexOf("最近的变化");
const tail = txt.slice(idx, idx+700);
console.log("CARD_TAIL", JSON.stringify(tail));
for (const n of nar) { const body=String(n.text||n.body||''); console.log("MATCH", (n.chapter_id||n.id), txt.includes(body.slice(0,40)), body.slice(0,40)); }
db.close();
