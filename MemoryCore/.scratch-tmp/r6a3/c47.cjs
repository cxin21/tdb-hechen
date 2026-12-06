const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('ROWS',JSON.stringify(all("select item_id,team_id,user_id,agent_id,state,valid_to from soul_persona where item_id in ('relationship:hx-fccffbc40095','relationship:hx-98b92236ff97','relationship:hx-b5411c37ff4e')")));
console.log('DUPID',JSON.stringify(all("select item_id,count(*) n,count(distinct agent_id) a from soul_persona group by item_id having n>1 limit 10")));
console.log('TENANTS',JSON.stringify(all("select team_id,user_id,agent_id,count(*) n from soul_persona group by 1,2,3")));
console.log('LEDGER_TENANTS',JSON.stringify(all("select team_id,user_id,agent_id,count(*) n from soul_ledger group by 1,2,3")));
