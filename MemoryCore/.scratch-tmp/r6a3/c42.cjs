const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
console.log('ROW',JSON.stringify(all("select item_id,state,created_at,updated_at,last_evidence_at,valid_from,valid_to,length(text) L from soul_persona where team_id=? and item_id='relationship:hx-fccffbc40095'",T)));
console.log('ADMIT_NULLBEFORE',JSON.stringify(all("select action, sum(case when before_json is null then 1 else 0 end) nullbefore, sum(case when before_json is null then 0 else 1 end) hasbefore, count(*) n from soul_ledger where team_id=? and item_id='relationship:hx-fccffbc40095' group by action",T)));
console.log('LAST6',JSON.stringify(all("select at,action,substr(entry_id,1,40) e, length(coalesce(before_json,'')) bl, length(coalesce(after_json,'')) al from soul_ledger where team_id=? and item_id='relationship:hx-fccffbc40095' order by at desc limit 6",T)));
