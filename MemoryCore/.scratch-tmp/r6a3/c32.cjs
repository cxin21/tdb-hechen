const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('LEDGER_COLS', all("select name from pragma_table_info('soul_ledger')").map(r=>r.name).join(','));
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
console.log('SAMPLE', JSON.stringify(all("select * from soul_ledger where team_id=? and user_id=? and agent_id=? order by rowid desc limit 1",T,U,A)[0]).slice(0,700));
