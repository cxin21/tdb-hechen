
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.last_admit = q("select layer, max(at) last_at, count(*) n from soul_ledger where agent_id=? and action='admit' group by layer order by last_at desc", A);
out.lifecycle = q("select at, action, substr(reason,1,120) r from soul_ledger where agent_id=? and action in ('degrade','freeze') order by at desc limit 12", A);
out.thresholds = q("select at, substr(reason,1,130) r from soul_ledger where agent_id=? and reason like '%无新证据%' order by at desc limit 5", A);
out.admits_recent = q("select at, layer, item_id, substr(reason,1,60) r from soul_ledger where agent_id=? and action='admit' order by at desc limit 12", A);
console.log(JSON.stringify(out,null,1));

