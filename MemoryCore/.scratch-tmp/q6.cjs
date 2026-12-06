
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.gate_log = q("select at, stage, rule_id, decision, substr(reason,1,90) r, confidence from soul_gate_log where agent_id=? order by id desc limit 15", A);
out.ledger = q("select at, trigger, layer, item_id, action, substr(reason,1,80) r from soul_ledger where agent_id=? order by rowid desc limit 15", A);
out.persona_recent = q("select layer, state, substr(text,1,70) t, created_at, updated_at, last_evidence_at from soul_persona where agent_id=? order by updated_at desc limit 15", A);
console.log(JSON.stringify(out,null,1));

