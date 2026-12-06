
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("gate_stats cols:", db.prepare("PRAGMA table_info(soul_gate_stats)").all().map(c=>c.name).join(","));
console.log("soul_episodes cols:", db.prepare("PRAGMA table_info(soul_episodes)").all().map(c=>c.name).join(","));
db.close();
