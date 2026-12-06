
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>db.prepare(s).all(...p); const p=(t,v)=>console.log('\n### '+t+'\n'+JSON.stringify(v));
p('soul_persona cols', q('PRAGMA table_info(soul_persona)').map(c=>c.name));
p('persona 行数按layer', q("SELECT layer, COUNT(*) total FROM soul_persona GROUP BY layer"));
p('persona live(validTo空) 按layer', q("SELECT layer, COUNT(*) live FROM soul_persona WHERE valid_to IS NULL OR valid_to='' GROUP BY layer"));
p('persona live 的 object 分布', q("SELECT IFNULL(json_extract(meta_json,'$.object'),'(no-meta)') obj, COUNT(*) c FROM soul_persona WHERE (valid_to IS NULL OR valid_to='') GROUP BY 1 ORDER BY c DESC LIMIT 12"));
p('persona relationship live 明细', q("SELECT item_id, substr(text,1,50) t, IFNULL(json_extract(meta_json,'$.object'),'') obj, state, version, created_at FROM soul_persona WHERE layer='relationship' AND (valid_to IS NULL OR valid_to='') LIMIT 12"));
p('version 最高的 L1 行', q("SELECT record_id, version, substr(content,1,50) c, created_time, updated_time FROM l1_records ORDER BY version DESC LIMIT 6"));
p('version 分布', q("SELECT CASE WHEN version=1 THEN '1' WHEN version<=5 THEN '2-5' WHEN version<=50 THEN '6-50' WHEN version<=500 THEN '51-500' ELSE '>500' END b, COUNT(*) c FROM l1_records GROUP BY 1"));
p('core_memory 4行', q("SELECT slot, substr(content,1,60) c, version, updated_at FROM core_memory"));
