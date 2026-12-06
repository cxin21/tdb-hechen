import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
const out = {
 relByAgent: q("select agent_id, count(*) c, sum(case when coalesce(obj_name,'')='' then 1 else 0 end) objNull from soul_person_relation group by 1"),
 rows: q("select rel_id, pred, obj_key, obj_name, coalesce(event_id,'') ev, status from soul_person_relation order by rel_id"),
 person: q("select person_key, coalesce(display_name,'') dn, coalesce(merged_into,'') mi, coalesce(profile_at,'') pa, platform from soul_person where person_key in ('p_b38a137ab63b','p_9014f2235ec1','p_f29d9b570c29','p_00f5f8c133f9')"),
 agents: q("select agent_id, count(*) c from soul_episodes group by 1 order by c desc limit 6"),
};
console.log(JSON.stringify(out, null, 1));
