import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, content, created_time, team_id FROM l1_records").all();
const m = new Map();
for (const r of rows) { const k = String(r.content); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
const dups = [...m.entries()].filter(([, a]) => a.length > 1).sort((a, b) => b[1].length - a[1].length);
const extra = dups.reduce((n, [, a]) => n + a.length - 1, 0);
console.log("rows", rows.length, "exactDupGroups", dups.length, "extraRows", extra, "pct", (extra / rows.length * 100).toFixed(2));
for (const [, a] of dups.slice(0, 5)) console.log("x" + a.length, JSON.stringify({ len: String(a[0].content).length, at: a.map(x => x.created_time), ids: a.map(x => String(x.record_id).slice(0, 10)) }));
// team distribution of dup rows
const byTeam = new Map();
for (const [, a] of dups) { const t = a[0].team_id || "(none)"; byTeam.set(t, (byTeam.get(t) || 0) + a.length - 1); }
console.log("dupByTeam", JSON.stringify([...byTeam.entries()].slice(0, 6)));
