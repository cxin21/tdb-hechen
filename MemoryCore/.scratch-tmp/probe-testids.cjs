const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...a)=>{try{return db.prepare(s).all(...a)}catch(e){return [{err:String(e.message).slice(0,90)}]}};
console.log('l1 team like test', JSON.stringify(q("SELECT team_id, COUNT(*) c FROM l1_records WHERE team_id LIKE '%test%' OR team_id LIKE 'test%' OR team_id LIKE '%-key' GROUP BY team_id")));
console.log('l1 all teams', JSON.stringify(q("SELECT team_id, COUNT(*) c FROM l1_records GROUP BY team_id ORDER BY c DESC LIMIT 8")));
console.log('l0 teams', JSON.stringify(q("SELECT team_id, COUNT(*) c FROM l0_conversations GROUP BY team_id ORDER BY c DESC LIMIT 8")));
console.log('l1 user test', JSON.stringify(q("SELECT user_id, COUNT(*) c FROM l1_records WHERE user_id LIKE 'test-%' OR user_id LIKE '%-test' OR user_id LIKE '%-key' GROUP BY user_id ORDER BY c DESC LIMIT 5")));
db.close();