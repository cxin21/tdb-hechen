const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
console.log('INV_BY_DAY',JSON.stringify(all("select substr(at,1,10) d,count(*) n,count(distinct item_id) items from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' group by d order by d",T,U,A)));
console.log('SAME_ITEM_DAY',JSON.stringify(all("select substr(at,1,10) d,item_id,count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and item_id='relationship:hx-fccffbc40095' and action='invalidate' group by d order by d",T,U,A)));
