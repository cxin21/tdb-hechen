import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, content, created_time FROM l1_records WHERE content LIKE '用户（姓名未提供）在 deck-autopilot 项目%'").all();
console.log("n", rows.length);
for (const r of rows) console.log("-", String(r.record_id).slice(0,12), r.created_time, "|", String(r.content).slice(0, 220).replace(/\n/g, " "));
