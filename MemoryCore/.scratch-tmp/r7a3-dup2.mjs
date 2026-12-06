
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require = createRequire("D:/TDB/td-agemem/MemoryCore/");
const sqliteVec = require("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const q = (s,...a)=>db.prepare(s).all(...a);
console.log("ARCHIVE", JSON.stringify(q("SELECT COUNT(*) n FROM l1_archive")));
console.log("LINKS", JSON.stringify(q("SELECT COUNT(*) n FROM l1_links")));
console.log("MINMAX created_time", JSON.stringify(q("SELECT MIN(created_time) a, MAX(created_time) b FROM l1_records")));
const sess = "session-f0c9f3f0-43a4-48d8-b695-008cbf4bba3a";
const rows = q("SELECT r.record_id, r.content, r.created_time, r.updated_time, r.source_message_ids, r.metadata_json, v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.session_id=?", sess);
const vecs = rows.map(r=>new Float32Array(new Uint8Array(r.embedding).buffer.slice(0)));
const norms = vecs.map(v=>{let t=0;for(let i=0;i<v.length;i++)t+=v[i]*v[i];return Math.sqrt(t)});
const dim = vecs[0].length;
const pairs=[];
for(let i=0;i<vecs.length;i++)for(let j=i+1;j<vecs.length;j++){
  let dot=0;const a=vecs[i],b=vecs[j];for(let k=0;k<dim;k++)dot+=a[k]*b[k];
  const cos=dot/(norms[i]*norms[j]); if(cos>=0.95) pairs.push({i,j,cos:+cos.toFixed(4)});
}
pairs.sort((x,y)=>y.cos-x.cos);
console.log("PAIRS>=0.95:", pairs.length);
for(const p of pairs.slice(0,6)){
  const A=rows[p.i],B=rows[p.j];
  console.log("cos",p.cos);
  console.log("  A",A.record_id,"created",A.created_time,"updated",A.updated_time,"meta",String(A.metadata_json).slice(0,120));
  console.log("   ", JSON.stringify(String(A.content).slice(0,120)));
  console.log("  B",B.record_id,"created",B.created_time,"updated",B.updated_time,"meta",String(B.metadata_json).slice(0,120));
  console.log("   ", JSON.stringify(String(B.content).slice(0,120)));
}
