import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const W = "team_id='team-2k12lgb650' AND user_id='usr-2m7b1144d9' AND agent_id='agt-2m7buribzz'";
console.log("SCHEMA", db.prepare("SELECT sql FROM sqlite_master WHERE name='soul_persona'").all()[0].sql);
const rows = db.prepare("SELECT * FROM soul_persona WHERE " + W).all();
console.log("ROWS", rows.length);
const re = /心境|情绪|烦躁|不安|恼火|开心|疲惫|心情|此刻|低落|焦虑|生气|烦|绷紧|难受|畅快/;
let hits = 0;
for (const r of rows) {
  const t = String(r.text ?? "");
  if (re.test(t)) { hits++; console.log("HIT", r.layer, r.state, JSON.stringify(t.slice(0,180))); }
}
console.log("MOODWORD_HITS", hits);
const byLayer = {}; for (const r of rows) byLayer[r.layer] = (byLayer[r.layer]||0)+1;
console.log("BY_LAYER", JSON.stringify(byLayer));
console.log("STATES", JSON.stringify(rows.reduce((a,r)=>{a[r.state]=(a[r.state]||0)+1;return a;},{})));
db.close();
