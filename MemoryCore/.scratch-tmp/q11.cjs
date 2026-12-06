
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
out.pk = q("select sql from sqlite_master where name='soul_gate_stats'")[0].sql;
out.gstat_min = q("select min(count) mn, max(count) mx from soul_gate_stats where agent_id=?",A);
out.identity_all = q("select state, count(*) n from soul_persona where agent_id=? and layer='identity' group by state",A);
out.items_for_card = q("select item_id, layer, state, weight, evidence_json, substr(text,1,45) t from soul_persona where agent_id=? and (text like '我站在「同一结论被追问几轮也不改口径%' or text like '我站在「生产库只读%' or text like '我站在「他点的每一处%' or text like '我站在「动手改之前%' or text like '我站在「先定到哪一层坏了%')",A);
console.log(JSON.stringify(out,null,1));

