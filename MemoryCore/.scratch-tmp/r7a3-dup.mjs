
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require = createRequire("D:/TDB/td-agemem/MemoryCore/");
const sqliteVec = require("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const q = (s,...a)=>db.prepare(s).all(...a);
const vecSql = q("SELECT sql FROM sqlite_master WHERE name='l1_vec'")[0]?.sql;
console.log("L1_VEC_SQL", String(vecSql).replace(/\s+/g," ").slice(0,300));
const secs = q("SELECT session_id, COUNT(*) n FROM l1_records GROUP BY session_id ORDER BY n DESC LIMIT 5");
console.log("SESSIONS", JSON.stringify(secs));
for (const s of secs) {
  const rows = q("SELECT r.record_id, r.content, v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id = r.record_id WHERE r.session_id = ?", s.session_id);
  const vecs = rows.map(r => new Float32Array(new Uint8Array(r.embedding).buffer.slice(0)));
  const norms = vecs.map(v => { let t=0; for (let i=0;i<v.length;i++) t+=v[i]*v[i]; return Math.sqrt(t); });
  const dim = vecs[0]?.length ?? 0;
  const pairs = [];
  for (let i=0;i<vecs.length;i++) for (let j=i+1;j<vecs.length;j++) {
    if (!norms[i] || !norms[j]) continue;
    let dot=0; const a=vecs[i], b=vecs[j];
    for (let k=0;k<dim;k++) dot += a[k]*b[k];
    const cos = dot/(norms[i]*norms[j]);
    if (cos >= 0.82) pairs.push({ i, j, cos: +cos.toFixed(4) });
  }
  pairs.sort((x,y)=>y.cos-x.cos);
  console.log("SESSION", s.session_id, "rows", rows.length, "dim", dim, "pairs>=0.82:", pairs.length);
  for (const p of pairs.slice(0,8)) {
    console.log("  cos="+p.cos, "| A:", JSON.stringify(String(rows[p.i].content).slice(0,90)), "| B:", JSON.stringify(String(rows[p.j].content).slice(0,90)));
  }
}
