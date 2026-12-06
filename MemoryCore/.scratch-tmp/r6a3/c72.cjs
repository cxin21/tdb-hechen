const { DatabaseSync } = require('node:sqlite');
const d=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{err:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
console.log('TENANT',JSON.stringify(all("select action,count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? group by action order by n desc",T,U,A)));
console.log('TEAM',JSON.stringify(all("select action,count(*) n from soul_ledger where team_id=? group by action order by n desc",T)));
console.log('AGENTS',JSON.stringify(all("select agent_id,count(*) n from soul_ledger where team_id=? group by agent_id order by n desc",T)));
