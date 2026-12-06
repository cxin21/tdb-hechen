
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const out = {};
for (const t of ["soul_emotions","soul_mood_events","soul_state"]) {
  const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get();
  out[t] = { cols, count: n.n };
}
out.moodByKind = db.prepare("SELECT kind, COUNT(*) n, MIN(at) first, MAX(at) last FROM soul_mood_events GROUP BY kind ORDER BY n DESC").all();
out.states = db.prepare("SELECT * FROM soul_state ORDER BY updated_at ASC").all();
out.emotions = db.prepare("SELECT at,label,object,intensity,valence,arousal,agency FROM soul_emotions ORDER BY at ASC").all();
console.log(JSON.stringify(out, null, 1));
db.close();
