const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
console.log('META_KEYS',JSON.stringify(all("select key, substr(value,1,60) v from embedding_meta where key like '%l2%' or key like '%scene%' or key like '%soul%'").slice(0,25),null,1));
const cur=all("select value from embedding_meta where key='l2_last_extraction_time'")[0];
console.log('CURSOR',JSON.stringify(cur));
if(cur&&cur.value){const c=cur.value;
 console.log('L1_AFTER_CURSOR',JSON.stringify(all("select count(*) n from l1_records where team_id=? and user_id=? and agent_id=? and updated_time>?",T,U,A,c)));
 console.log('L1_TOTAL',JSON.stringify(all("select count(*) n from l1_records where team_id=? and user_id=? and agent_id=?",T,U,A)));
 console.log('L1_AFTER_BYDAY',JSON.stringify(all("select substr(created_time,1,10) d, count(*) n from l1_records where team_id=? and user_id=? and agent_id=? and updated_time>? group by d order by d desc limit 6",T,U,A,c)));
}
console.log('CHECKPOINTS',JSON.stringify(all("select name from sqlite_master where type='table' and name like '%checkpoint%' or name like '%pipeline%'")));
