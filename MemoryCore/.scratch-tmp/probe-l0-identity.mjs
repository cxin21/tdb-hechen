import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...a) => db.prepare(sql).all(...a);
console.log('l1 cols', q("select name from pragma_table_info('l1_records')").map(r=>r.name).join(','));
const recent = q("select session_id, team_id, agent_id, user_id, count(*) n, max(recorded_at) mx from l0_conversations group by session_id order by mx desc limit 10");
console.log('recent l0', JSON.stringify(recent, null, 1));
