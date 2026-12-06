import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const cols = db.prepare("PRAGMA table_info(soul_episodes)").all().map(r => r.name);
console.log("cols", cols.join(","));
const rows = db.prepare("SELECT episode_id, day, substr(user_stance,1,40) u, session_id FROM soul_episodes").all();
const m = new Map();
for (const r of rows) { const k = r.session_id + "|" + String(r.u).slice(0, 24); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
const dups = [...m.entries()].filter(([, a]) => a.length > 1);
console.log("rows", rows.length, "dupGroups", dups.length, "extraRows", dups.reduce((n, [, a]) => n + a.length - 1, 0));
for (const [, a] of dups.slice(0, 3)) console.log("x" + a.length, JSON.stringify(a.map(x => String(x.episode_id).slice(0, 16))));
