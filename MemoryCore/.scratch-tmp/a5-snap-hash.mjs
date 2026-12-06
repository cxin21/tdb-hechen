import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const rows = db.prepare("select version, content_hash, payload_json from soul_snapshots order by version").all();
let eqPayloadInner = 0, eqText = 0, eqPayloadRaw = 0, examples = [];
for (const r of rows) {
  let p = null; try { p = JSON.parse(r.payload_json); } catch {}
  if (p && p.hash && String(p.hash) === String(r.content_hash)) eqPayloadInner++;
  if (p && p.text && createHash("sha256").update(String(p.text)).digest("hex") === String(r.content_hash)) eqText++;
  if (createHash("sha256").update(String(r.payload_json)).digest("hex") === String(r.content_hash)) eqPayloadRaw++;
  if (examples.length < 2) examples.push({ v: r.version, ch: String(r.content_hash).slice(0,16), inner: p?.hash ? String(p.hash).slice(0,16) : null, len: String(r.payload_json).length });
}
console.log("rows", rows.length, "content_hash==sha256(text)", eqText, "==sha256(payload_json)", eqPayloadRaw, "==payload.hash", eqPayloadInner);
console.log("examples", JSON.stringify(examples));
// 同 hash 多版本
const byHash = {}; for (const r of rows) { const h = String(r.content_hash); (byHash[h] ??= []).push(r.version); }
console.log("hash_shared_across_versions", JSON.stringify(Object.entries(byHash).filter(([,vs])=>vs.length>1)));
db.close();
