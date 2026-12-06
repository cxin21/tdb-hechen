const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
const ID = "self:hx-47e2ffc59513";
console.log("=== 最近 14 条账本");
for (const r of q("SELECT at, action, reason FROM soul_ledger WHERE item_id=? ORDER BY at DESC LIMIT 14", ID)) {
  console.log(r.at + " | " + r.action + " | " + String(r.reason).slice(0, 70));
}
console.log("=== 现状态");
for (const r of q("SELECT item_id,state,weight,last_evidence_at,valid_to,contradictions FROM soul_persona WHERE item_id=?", ID)) console.log(JSON.stringify(r));
console.log("=== self 层 active 条目数 / 总条目");
for (const r of q("SELECT state, COUNT(*) n FROM soul_persona WHERE layer='self' GROUP BY state")) console.log(JSON.stringify(r));
