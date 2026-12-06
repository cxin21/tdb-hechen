const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
console.log('HASHES',JSON.stringify(all("select action, sum(case when before_hash is null then 1 else 0 end) nbh, sum(case when before_hash='' then 1 else 0 end) ebh, sum(case when before_hash=after_hash then 1 else 0 end) same, count(*) n from soul_ledger where team_id=? and item_id='relationship:hx-fccffbc40095' group by action",T)));
console.log('COLS',all("select name from pragma_table_info('soul_ledger')").map(r=>r.name).join(','));
console.log('SAMPLE_ADMIT',JSON.stringify(all("select at,substr(coalesce(before_json,'NULL'),1,120) bj,length(coalesce(before_json,'')) bl from soul_ledger where team_id=? and item_id='relationship:hx-fccffbc40095' and action='admit' order by at desc limit 2",T)));
