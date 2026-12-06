const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
const ID = "self:hx-47e2ffc59513";
for (const r of q("SELECT text, meta_json, evidence_json, days_json, origins_json, created_at, updated_at FROM soul_persona WHERE item_id=?", ID)) console.log(JSON.stringify(r, null, 1));
console.log("=== ledger days 变化（before_json)");
const days = new Set();
for (const r of q("SELECT at, action, before_json FROM soul_ledger WHERE item_id=?", ID)) {
  try { const o = JSON.parse(r.before_json || "null"); if (o) days.add(JSON.stringify(o.evidenceDays)); } catch {}
}
console.log([...days].join(" | "));
console.log("=== 该 item 账本总行数 / 时间跨度");
for (const r of q("SELECT COUNT(*) n, MIN(at) f, MAX(at) l FROM soul_ledger WHERE item_id=?", ID)) console.log(JSON.stringify(r));
