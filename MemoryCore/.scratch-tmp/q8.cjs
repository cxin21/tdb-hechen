
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.boundary_meta = q("select item_id, valid_to, meta_json from soul_persona where agent_id=? and layer='boundary'", A);
out.values = q("select item_id, state, weight, valid_to, substr(text,1,110) t, last_evidence_at, created_at from soul_persona where agent_id=? and layer='values' order by state, weight desc", A);
out.identity = q("select item_id, state, weight, valid_to, substr(text,1,60) t, last_evidence_at from soul_persona where agent_id=? and layer='identity' order by weight desc", A);
out.day_code = q("select day, code, layer, count from soul_gate_stats where agent_id=? and day>='2026-11-19' order by day, count desc", A);
console.log(JSON.stringify(out,null,1));

