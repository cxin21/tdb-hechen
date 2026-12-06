
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.global_gate = q("select code, sum(count) s from soul_gate_stats group by code order by s desc limit 8");
out.per_layer = q("select layer, code, sum(count) s from soul_gate_stats where agent_id=? group by layer, code order by layer, s desc", A).slice(0,25);
out.age = q("select layer, state, count(*) n, min(created_at) cmin, max(created_at) cmax, max(last_evidence_at) lev from soul_persona where agent_id=? group by layer,state order by layer", A);
out.frozen_rows = q("select layer, substr(text,1,60) t, weight, valid_to, valid_from, updated_at, last_evidence_at, superseded_by from soul_persona where agent_id=? and state='frozen' order by layer limit 30", A);
console.log(JSON.stringify(out,null,1));

