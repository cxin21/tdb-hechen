
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>db.prepare(s).all(...p); const p=(t,v)=>console.log('\n### '+t+'\n'+JSON.stringify(v));
p('真实现行(排除meta.validTo) 按layer', q("SELECT layer, COUNT(*) live, SUM(meta_json LIKE '%\"validTo\"%') sup FROM soul_persona GROUP BY layer"));
p('relationship 真实现行 按object', q("SELECT IFNULL(json_extract(meta_json,'$.object'),'(none)') obj, COUNT(*) c FROM soul_persona WHERE layer='relationship' AND meta_json NOT LIKE '%\"validTo\"%' GROUP BY 1 ORDER BY c DESC"));
p('relationship 已失效(superseded)', q("SELECT COUNT(*) c FROM soul_persona WHERE layer='relationship' AND meta_json LIKE '%\"validTo\"%'"));
p('relationship 现行且state=active 总数', q("SELECT COUNT(*) c FROM soul_persona WHERE layer='relationship' AND state='active' AND meta_json NOT LIKE '%\"validTo\"%'"));
p('merged 行', q("SELECT COUNT(*) c FROM soul_persona WHERE state='merged'"));
p('soul_person_relation 半套: status vs event_id', q("SELECT status, SUM(event_id IS NULL OR event_id='') no_ev, COUNT(*) c FROM soul_person_relation GROUP BY status"));
p('soul_person_relation valid_to 全空', q("SELECT COUNT(*) total, SUM(valid_to IS NOT NULL AND valid_to<>'') setv FROM soul_person_relation"));
