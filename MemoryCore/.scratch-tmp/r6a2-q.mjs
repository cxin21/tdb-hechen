import { DatabaseSync } from "node:sqlite";
const sql = process.argv[2];
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare(sql).all();
const out = JSON.stringify(rows, null, 1);
console.log(out.length > 6000 ? out.slice(0, 6000) + "\n...[TRUNC " + out.length + "]" : out);
db.close();
