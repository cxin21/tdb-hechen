const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
const ID = "self:hx-47e2ffc59513";
for (const r of q("SELECT at, action, before_json FROM soul_ledger WHERE item_id=? ORDER BY at DESC LIMIT 8", ID)) {
  let b = "-";
  try { const o = JSON.parse(r.before_json || "null"); b = o ? o.state + " w=" + o.weight + " days=" + JSON.stringify(o.evidenceDays ?? null) + " last=" + o.lastEvidenceAt : "-"; } catch (e) { b = "parse_err"; }
  console.log(r.at.slice(0,19) + " " + String(r.action).padEnd(6) + " before[" + b + "]");
}
console.log("=== 现");
for (const r of q("SELECT state, weight, days_json, last_evidence_at FROM soul_persona WHERE item_id=?", ID)) console.log(JSON.stringify(r));
