import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
for (const pre of ['session-f8061974','session-8d48b845','session-6cc0a195']) {
  console.log(pre, JSON.stringify(q("select session_id, team_id, role, recorded_at from l0_conversations where session_id like ? order by recorded_at", pre+'%')));
}
console.log('total l0', q("select count(*) n, max(recorded_at) mx from l0_conversations")[0]);
