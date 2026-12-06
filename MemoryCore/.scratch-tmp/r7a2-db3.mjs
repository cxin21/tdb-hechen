
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
for (const r of db.prepare("SELECT at, entry_id, gates_json, reason FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' ORDER BY at DESC LIMIT 8").all()) {
  console.log(r.at + " | " + r.entry_id + " | gates=" + r.gates_json + " | " + String(r.reason).slice(0, 70));
}
console.log("--- gate breakdown ---");
for (const r of db.prepare("SELECT gates_json, COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' GROUP BY gates_json").all()) console.log(r.gates_json + " => " + r.c);
db.close();
