
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/metadata/tdai_metadata_default/metadata.db", { readOnly: true });
const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
console.log("TABLES:", t.map(r => r.name).join(","));
for (const tb of ["soul_state","soul_mood","soul_emotions","soul_mood_events","soul_episodes"]) {
  try {
    const cols = db.prepare("PRAGMA table_info(" + tb + ")").all();
    const cnt = db.prepare("SELECT COUNT(*) c FROM " + tb).get();
    console.log(tb, "rows=" + cnt.c, "cols=" + cols.map(c=>c.name).join("|"));
  } catch (e) { console.log(tb, "ERR", e.message); }
}
db.close();
