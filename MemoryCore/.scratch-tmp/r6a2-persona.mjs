import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const W = "team_id='team-2k12lgb650' AND user_id='usr-2m7b1144d9' AND agent_id='agt-2m7buribzz'";
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul_%' ORDER BY name").all().map(r => r.name);
console.log("SOUL_TABLES", tables.join(","));
try {
  const rows = db.prepare("SELECT layer,state,text,updated_at FROM soul_persona_entries WHERE " + W).all();
  const re = /心境|情绪|烦躁|不安|恼火|开心|疲惫|心情|此刻|低落|焦虑|生气|烦|绷紧|沉|畅快|难受/;
  const hits = rows.filter(r => re.test(String(r.text)));
  console.log("PERSONA_TOTAL", rows.length, "MOODWORD_HITS", hits.length);
  for (const h of hits) console.log("HIT", h.layer, h.state, JSON.stringify(String(h.text).slice(0,160)));
  console.log("LAYERS", JSON.stringify(rows.reduce((a,r)=>{a[r.layer]=(a[r.layer]||0)+1;return a;},{})));
} catch (e) { console.log("PERSONA_ERR", String(e.message).slice(0,200)); }
db.close();
