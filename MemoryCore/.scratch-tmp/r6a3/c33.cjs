const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const top=all("select item_id,count(*) n,min(at) a,max(at) z from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' group by item_id order by n desc limit 6",T,U,A);
for(const r of top){
  const st=all("select item_id,state,valid_from,valid_to,substr(meta_json,instr(meta_json,'supersededBy'),30) sup from soul_persona where item_id=?",r.item_id)[0];
  console.log('INV',r.item_id,'n='+r.n,'first='+r.a,'last='+r.z);
  console.log('   STATE',JSON.stringify(st));
}
// hash equality: invalidations that changed nothing
const eq=all("select count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' and before_hash=after_hash",T,U,A);
const tot=all("select count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate'",T,U,A);
console.log('INVALIDATE before==after',JSON.stringify(eq),'total',JSON.stringify(tot));
// invalidations in last 3 hours
const rec=all("select count(*) n, count(distinct item_id) items from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' and at>='2026-11-20T07:00'",T,U,A);
console.log('INV_LAST_3H',JSON.stringify(rec));
// merge actions in ledger
console.log('MERGE_ROWS',JSON.stringify(all("select count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='merge'",T,U,A)));
// persona rows with state merged
console.log('MERGED_STATE_ROWS',JSON.stringify(all("select count(*) n from soul_persona where team_id=? and user_id=? and agent_id=? and state='merged'",T,U,A)));
