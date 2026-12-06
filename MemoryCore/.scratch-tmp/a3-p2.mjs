
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>db.prepare(s).all(...p); const p=(t,v)=>console.log('\n### '+t+'\n'+JSON.stringify(v));
p('persona valid_to 全空?', q("SELECT COUNT(*) total, SUM(valid_to IS NULL) nullv, SUM(valid_to='') emptyv, SUM(valid_to IS NOT NULL AND valid_to<>'') setv FROM soul_persona"));
p('meta_json 里有没有 validTo', q("SELECT COUNT(*) c FROM soul_persona WHERE meta_json LIKE '%validTo%'"));
p('meta_json keys 采样', q("SELECT item_id, substr(meta_json,1,300) m FROM soul_persona WHERE layer='relationship' LIMIT 2"));
p('relationship 全部 live 行的 object/state', q("SELECT IFNULL(json_extract(meta_json,'$.object'),'(none)') obj, state, COUNT(*) c FROM soul_persona WHERE layer='relationship' GROUP BY 1,2 ORDER BY c DESC LIMIT 10"));
p('L1 version 分布', q("SELECT CASE WHEN version=1 THEN '1' WHEN version<=5 THEN '2-5' WHEN version<=50 THEN '6-50' WHEN version<=500 THEN '51-500' ELSE '>500' END b, COUNT(*) c FROM l1_records GROUP BY 1"));
p('L1 version 最高', q("SELECT record_id, version, substr(content,1,45) c, created_time, updated_time FROM l1_records ORDER BY version DESC LIMIT 5"));
p('core_memory', q("SELECT slot, substr(content,1,50) c, version, updated_at FROM core_memory"));
