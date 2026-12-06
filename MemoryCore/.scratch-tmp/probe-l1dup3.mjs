import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, substr(content,1,50) t, created_time FROM l1_records WHERE team_id='' OR team_id IS NOT NULL").all();
const m = new Map();
for (const r of rows) { const k = String(r.t).slice(0, 28); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
const dups = [...m.entries()].filter(([, a]) => a.length > 1).sort((a, b) => b[1].length - a[1].length);
console.log("rows", rows.length, "dupGroups", dups.length);
for (const [k, a] of dups.slice(0, 8)) console.log("x" + a.length, JSON.stringify({ key: k, ids: a.map(x => String(x.record_id).slice(0, 10)), at: a.map(x => x.created_time).slice(0, 4) }));
const totalDupRows = dups.reduce((n, [, a]) => n + a.length - 1, 0);
console.log("extraRows", totalDupRows);
