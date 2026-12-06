const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, agent_id, role, length(message_text) AS n, substr(message_text,1,90) AS head FROM l0_conversations WHERE recorded_at >= ? AND role='user' AND length(message_text) > 800 ORDER BY recorded_at DESC LIMIT 8").all("2026-11-22T00:00:00.000Z");
for (const r of rows) console.log(r.n, "|", r.agent_id, "|", String(r.head).replace(/\n/g, " / "));
console.log("total:", rows.length);
