
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.frozen = q("select layer, item_id, substr(text,1,50) t, state, weight, valid_to, valid_from, updated_at, last_evidence_at, contradictions, superseded_by from soul_persona where agent_id=? and state='frozen' order by layer", A);
out.boundary = q("select item_id, substr(text,1,80) t, state, weight, valid_to, last_evidence_at, contradictions, drift_json from soul_persona where agent_id=? and layer='boundary'", A);
out.rolledback = q("select item_id, layer, state, weight, valid_to, substr(text,1,90) t, last_evidence_at, contradictions, meta_json from soul_persona where agent_id=? and item_id like '%5d7d4ef07f09d0e6%'", A);
out.contra = q("select layer, state, item_id, contradictions, substr(text,1,40) t, meta_json from soul_persona where agent_id=? and contradictions>0 order by contradictions desc limit 10", A);
out.created_by_day = q("select substr(created_at,1,10) d, layer, count(*) n from soul_persona where agent_id=? group by d, layer order by d desc limit 25", A);
console.log(JSON.stringify(out,null,1));

