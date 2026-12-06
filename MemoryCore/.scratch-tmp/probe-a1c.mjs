const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
const ID = "self:hx-47e2ffc59513";
for (const r of q("SELECT at, action, before_json, after_json FROM soul_ledger WHERE item_id=? ORDER BY at DESC LIMIT 8", ID)) {
  let b = "-", a2 = "-";
  try { const o = JSON.parse(r.before_json || "null"); b = o ? o.state + "/w" + o.weight + "/days=" + JSON.stringify(o.evidenceDays ?? null) : "-"; } catch {}
  try { const o = JSON.parse(r.after_json || "null"); a2 = o ? o.state + "/w" + o.weight + "/days=" + JSON.stringify(o.evidenceDays ?? null) : "-"; } catch {}
  console.log(r.at.slice(0,19) + " " + String(r.action).padEnd(6) + " before[" + b + "] after[" + a2 + "]");
}
console.log("=== 现 days_json");
for (const r of q("SELECT item_id, state, days_json, last_evidence_at FROM soul_persona WHERE item_id=?", ID)) console.log(JSON.stringify(r));
