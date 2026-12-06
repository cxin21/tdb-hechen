import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const t = 'team-2k12lgb650', u = 'usr-2m7b1144d9', a = 'agt-2m7buribzz';
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ err: String(e.message) }]; } };
// 1. recent episodes (which are the only bridge from a reply to the card)
console.log('EPISODES recent', JSON.stringify(q("select id, kind, layer, substr(text,1,40) t, created_at from soul_episodes where team_id=? and user_id=? order by created_at desc limit 6", t, u)));
// 2. mood events recent
console.log('MOOD_EV', JSON.stringify(q("select created_at, kind, label, delta_valence, note from soul_mood_events where team_id=? and user_id=? order by created_at desc limit 5", t, u)));
// 3. snapshot times vs count in last 3h
console.log('SNAP3H', JSON.stringify(q("select count(*) n, min(created_at) mn, max(created_at) mx from soul_snapshots where team_id=? and created_at >= datetime('now','-3 hours')", t)));
// 4. latest snapshots list
console.log('SNAP_LAST', JSON.stringify(q("select version, created_at from soul_snapshots where team_id=? order by version desc limit 8", t)));
console.log('TABLES', JSON.stringify(q("select name from sqlite_master where type='table' and name like 'soul_%' order by name").map(r=>r.name)));
