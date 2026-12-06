import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const sqliteVec = require("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const rows = db.prepare("SELECT record_id, content FROM l1_records WHERE content LIKE '用户（%' LIMIT 400").all();
let pairs = [];
for (const r of rows) {
  const got = db.prepare("SELECT record_id, distance FROM l1_vec WHERE embedding MATCH (SELECT embedding FROM l1_vec WHERE record_id = ?) AND k = 4").all(r.record_id);
  for (const g of got) {
    if (g.record_id === r.record_id) continue;
    const cos = 1 - Number(g.distance) ** 2 / 2;
    if (cos >= 0.85) pairs.push([r.record_id, g.record_id, cos.toFixed(4)]);
  }
}
const uniq = new Map();
for (const [a, b, c] of pairs) { const k = [a, b].sort().join("|"); uniq.set(k, c); }
console.log("nearDupPairs(cos>=0.85)", uniq.size);
let n = 0;
for (const [k, c] of uniq) {
  const [a, b] = k.split("|");
  const ta = db.prepare("SELECT substr(content,1,60) t, created_time FROM l1_records WHERE record_id=?").get(a);
  const tb = db.prepare("SELECT substr(content,1,60) t, created_time FROM l1_records WHERE record_id=?").get(b);
  console.log("cos=" + c, a.slice(0,12), "|", String(ta?.t), " || ", b.slice(0,12), "|", String(tb?.t));
  if (++n >= 6) break;
}
