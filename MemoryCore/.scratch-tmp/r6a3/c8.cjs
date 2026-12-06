const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const out={};
const all=(sql,...p)=>{try{return d.prepare(sql).all(...p)}catch(e){return [{error:String(e.message)}]}};
// 卡过滤：active/degraded 或 (frozen 且声明层且无 sup) ；且 valid_to 空 或 (声明层且 frozen 且无 sup)
out.values_card=all("select item_id,state,valid_to is null vnull, instr(coalesce(meta_json,''),'supersededBy') sup, text from soul_persona where team_id=? and user_id=? and agent_id=? and layer='values' and (state in ('active','degraded') or (state='frozen' and instr(coalesce(meta_json,''),'supersededBy')=0)) and ((valid_to is null or trim(valid_to)='') or (state='frozen' and instr(coalesce(meta_json,''),'supersededBy')=0))",T,U,A);
out.values_pass_count=out.values_card.length;
out.values_texts=out.values_card.map(r=>r.text);
out.stance_rows=all("select item_id, layer, state, substr(text,1,30) t from soul_persona where team_id=? and user_id=? and agent_id=? and instr(text,'我站在')>0",T,U,A);
out.identity_count=all("select count(*) c from soul_persona where team_id=? and user_id=? and agent_id=? and layer='identity' and state in ('active','degraded') and (valid_to is null or trim(valid_to)='')",T,U,A);
console.log(JSON.stringify(out.values_pass_count));
console.log(JSON.stringify(out.values_card.map(r=>({id:r.item_id,s:r.state,vnull:r.vnull,t:r.text.slice(0,60)})),null,1));
console.log(JSON.stringify(out.stance_rows));
console.log(JSON.stringify(out.identity_count));