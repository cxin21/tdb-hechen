import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const rows = db.prepare("select session_id, team_id, agent_id, user_id, role, recorded_at from l0_conversations order by recorded_at desc limit 12").all();
for (const r of rows) console.log([r.recorded_at, r.session_id.slice(0,20), r.team_id, r.agent_id, r.user_id, r.role].join(' | '));
