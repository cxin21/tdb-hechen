import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
console.log('L0_COLS', JSON.stringify(db.prepare("pragma table_info(l0_conversations)").all().map(c=>c.name)));
console.log('L0_AFTER', JSON.stringify(q("select role, count(*) n, max(timestamp) mx from l0_conversations where team_id='team-2k12lgb650' and timestamp >= '2026-11-20T08:16:00' group by role")));
console.log('L0_LAST5', JSON.stringify(q("select role, timestamp, substr(message_text,1,40) t from l0_conversations where team_id='team-2k12lgb650' order by timestamp desc limit 5")));
