import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
console.log('archive total=' + JSON.stringify(db.prepare("select count(*) c from l1_archive").all()));
console.log('by reason=' + JSON.stringify(db.prepare("select reason, count(*) c, min(archived_at) f, max(archived_at) l from l1_archive group by reason order by c desc limit 10").all()));
console.log('raw dup=' + JSON.stringify(db.prepare("select count(*) g, sum(c) rows, max(c) mx from (select count(*) c from l1_archive group by team_id, data having count(*) > 1)").all()));
console.log('l1 dup on archive.data vs live=' + JSON.stringify(db.prepare("select count(*) c from l1_records r where exists (select 1 from l1_archive a where a.team_id = r.team_id and a.data like '%' || substr(r.content,1,40) || '%')").all()));
console.log('version dist=' + JSON.stringify(db.prepare("select case when version=1 then '1' when version<=5 then '2-5' when version<=50 then '6-50' when version<=500 then '51-500' else '>500' end b, count(*) c, max(version) mx from l1_records group by b").all()));
