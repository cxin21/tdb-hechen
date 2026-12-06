import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db1.db", { readOnly: true });
const rows = db.prepare("SELECT item_id, count(*) c FROM soul_ledger WHERE action='drift' GROUP BY item_id").all();
console.log("driftByAxis", JSON.stringify(rows));
const st = db.prepare("SELECT axis_json, seed_state_json FROM soul_trait_state").all();
console.log("state", st[0].axis_json, "seed", st[0].seed_state_json);
