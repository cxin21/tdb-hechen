import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
console.log(JSON.stringify({
 halves: q("select sum(case when coalesce(profile_at,'')<>'' then 1 else 0 end) atSet, sum(case when coalesce(profile_record_id,'')<>'' then 1 else 0 end) idSet, sum(case when coalesce(profile_at,'')<>'' and coalesce(profile_record_id,'')='' then 1 else 0 end) atOnly, count(*) total from soul_person"),
 atOnlyRows: q("select person_key, display_name, profile_at from soul_person where coalesce(profile_at,'')<>'' and coalesce(profile_record_id,'')=''"),
 subj: q("select person_key, display_name, platform, merged_into, profile_at, profile_record_id from soul_person where person_key='p_b38a137ab63b'"),
 objPersons: q("select person_key, display_name from soul_person where person_key in ('p_name_7e32aca767d8','p_name_25fd68dbb117','p_name_0efcc105f5d5','p_name_ec4037b0574e','p_name_7bf1a845fb95')"),
}, null, 1));
