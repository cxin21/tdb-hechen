
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const out = {};
for (const t of ["soul_persona","soul_trait_state","soul_trait_label","soul_emotions"]) {
  out[t] = db.prepare("PRAGMA table_info("+t+")").all().map(c=>c.name+":"+c.type);
}
db.close();
console.log(JSON.stringify(out, null, 1));
