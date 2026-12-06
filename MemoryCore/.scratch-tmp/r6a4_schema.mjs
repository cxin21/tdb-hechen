import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
for (const t of ['soul_episodes','soul_mood_events','soul_snapshots','soul_events']) {
  const cols = db.prepare(`pragma table_info(${t})`).all().map(c => c.name);
  console.log(t, '=>', cols.join(','));
}
