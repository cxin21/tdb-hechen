import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("cols", db.prepare("PRAGMA table_info(l1_records)").all().map(r => r.name).join(","));
console.log("count", db.prepare("SELECT count(*) c FROM l1_records").get().c);
const rows = db.prepare("SELECT record_id, substr(text,1,60) t, created_at, status FROM l1_records").all();
const m = new Map();
for (const r of rows) { const k = String(r.t).slice(0, 30); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
let dup = 0;
for (const [, arr] of m) if (arr.length > 1) { dup++; if (dup <= 5) console.log("DUP x" + arr.length, JSON.stringify(arr.map(a => ({ id: String(a.record_id).slice(0, 10), t: a.t, at: a.created_at, st: a.status })))); }
console.log("dupGroups", dup);
