const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
const items=['relationship:hx-fccffbc40095','relationship:hx-98b92236ff97'];
for(const it of items){
  console.log('ITEM',it);
  console.log(' ACTIONS',JSON.stringify(all("select action,count(*) n from soul_ledger where team_id=? and item_id=? group by action",T,it)));
  console.log(' FIRST',JSON.stringify(all("select at,action,substr(reason,1,60) r from soul_ledger where team_id=? and item_id=? order by at asc limit 3",T,it)));
  console.log(' LAST',JSON.stringify(all("select at,action,substr(reason,1,60) r from soul_ledger where team_id=? and item_id=? order by at desc limit 3",T,it)));
  console.log(' HOURS',JSON.stringify(all("select substr(at,12,2) h,action,count(*) n from soul_ledger where team_id=? and item_id=? group by h,action order by h limit 20",T,it)));
}
// do any admit entries exist after invalidate for the same item within same day?
console.log('PAIRS',JSON.stringify(all("select item_id, sum(case when action='admit' then 1 else 0 end) admits, sum(case when action='invalidate' then 1 else 0 end) inv from soul_ledger where team_id=? and at>='2026-11-17' group by item_id order by inv desc limit 8",T)));
// current db state for flood items
console.log('STATE',JSON.stringify(all("select item_id,layer,state,valid_to,substr(meta_json,1,160) m from soul_persona where team_id=? and item_id in ('relationship:hx-fccffbc40095','relationship:hx-98b92236ff97')",T)));
