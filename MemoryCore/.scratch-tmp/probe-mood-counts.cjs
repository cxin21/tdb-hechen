const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all(); } catch (e) { return [{err:String(e.message).slice(0,80)}]; } };
console.log('mood_events total', JSON.stringify(q('SELECT COUNT(*) c FROM soul_mood_events')));
console.log('mood_state rows', JSON.stringify(q('SELECT COUNT(*) c FROM soul_mood_state')));
console.log('main tenant mood_events', JSON.stringify(q("SELECT COUNT(*) c FROM soul_mood_events WHERE team_id='team-2k12lgb650'")));
console.log('persona main tenant', JSON.stringify(q("SELECT state, COUNT(*) c FROM soul_persona WHERE team_id='team-2k12lgb650' GROUP BY state")));
db.close();