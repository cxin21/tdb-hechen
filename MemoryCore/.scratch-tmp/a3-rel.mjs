import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
console.log(JSON.stringify({
 rel: q("select rel_id, team_id, user_id, agent_id, subj_key, pred, obj_name, status, tense, valid_from, valid_to, coalesce(event_id,'') ev from soul_person_relation"),
 epTenant: q("select team_id, user_id, agent_id, count(*) c from soul_episodes group by 1,2,3 order by c desc limit 8"),
}, null, 1));
