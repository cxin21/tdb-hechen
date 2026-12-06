const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('L0FTS',JSON.stringify(all("select count(*) n from l0_fts")));
console.log('L0ROLE',JSON.stringify(all("select role,count(*) n from l0_conversations where team_id='team-2k12lgb650' group by role")));
console.log('L0SESSIONS',JSON.stringify(all("select count(distinct session_key) s from l0_conversations where team_id='team-2k12lgb650'")));
