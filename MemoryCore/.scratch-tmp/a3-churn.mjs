
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>db.prepare(s).all(...p); const p=(t,v)=>console.log('\n### '+t+'\n'+JSON.stringify(v));
p('profile_record_id 是否存在于 l1', q("SELECT record_id, updated_time, created_time, team_id, user_id, agent_id FROM l1_records WHERE record_id='m_a56d7bb255ba580bee2ec52c'"));
p('该person的租户', q("SELECT person_key, team_id, user_id, agent_id FROM soul_person WHERE person_key='p_9014f2235ec1'"));
p('该租户L1总数与时间范围', q("SELECT COUNT(*) c, MIN(created_time) mn, MAX(created_time) mx FROM l1_records WHERE team_id=(SELECT team_id FROM soul_person WHERE person_key='p_9014f2235ec1')"));
p('person_state', q("SELECT person_key, trust, affinity, respect, obligation, last_interaction_at, confidence FROM soul_person_state"));
p('每日admit/invalidate', q("SELECT substr(at,1,10) d, SUM(action='admit') admit, SUM(action='invalidate') inval, SUM(action='update') upd FROM soul_ledger GROUP BY 1 ORDER BY 1 DESC LIMIT 14"));
p('l1 每日新增', q("SELECT substr(created_time,1,10) d, COUNT(*) c FROM l1_records GROUP BY 1 ORDER BY 1 DESC LIMIT 8"));
p('l1 scene_name 分布', q("SELECT IFNULL(scene_name,'(null)') s, COUNT(*) c FROM l1_records GROUP BY 1 ORDER BY c DESC LIMIT 8"));
p('l1 type 分布', q("SELECT type, COUNT(*) c FROM l1_records GROUP BY 1 ORDER BY c DESC LIMIT 10"));
p('l1 version>1', q("SELECT COUNT(*) c, MAX(version) mx FROM l1_records WHERE version>1"));
p('archived 每日', q("SELECT substr(archived_at,1,10) d, COUNT(*) c FROM l1_archive GROUP BY 1 ORDER BY 1 DESC LIMIT 8"));
p('episode archived_at', q("SELECT SUM(archived_at IS NULL) live, SUM(archived_at IS NOT NULL) arch, COUNT(*) total FROM soul_episodes"));
p('episode mood_integrated', q("SELECT SUM(mood_integrated_at IS NULL) nulls, COUNT(*) total FROM soul_episodes"));
p('episode persons_json 空', q("SELECT SUM(persons_json IS NULL OR persons_json='' OR persons_json='[]') empt, COUNT(*) total FROM soul_episodes"));
