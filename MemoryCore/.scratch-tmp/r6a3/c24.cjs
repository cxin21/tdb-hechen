const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const o={};
o.orphans=all("select item_id, layer, state, valid_from, valid_to, weight from soul_persona where team_id=? and user_id=? and agent_id=? and state in ('active','degraded') and valid_to is not null and valid_to<>'' and instr(coalesce(meta_json,''),'supersededBy')=0",T,U,A);
o.orphans_by_layer=all("select layer, count(*) c from soul_persona where team_id=? and user_id=? and agent_id=? and state in ('active','degraded') and valid_to is not null and instr(coalesce(meta_json,''),'supersededBy')=0 group by layer",T,U,A);
// dangling supersededBy: pointer target not present
o.sup_ptrs=all("select item_id, json_extract(meta_json,'$.supersededBy') tgt from soul_persona where team_id=? and user_id=? and agent_id=? and json_extract(meta_json,'$.supersededBy') is not null",T,U,A);
const ids=new Set(all("select item_id from soul_persona").map(r=>r.item_id));
const dangling=o.sup_ptrs.filter(r=>r.tgt && !ids.has(r.tgt));
o.dangling_n=dangling.length; o.dangling_sample=dangling.slice(0,6);
o.sup_n=o.sup_ptrs.length;
console.log(JSON.stringify(o,null,1));
// l2 runs
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const lines=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const ts=new Set(lines.map(o=>o.ts));
console.log('L2_PASSES_DISTINCT_TS',ts.size,'ROWS',lines.length,'MAXBLOCK',[...new Set(lines.map(o=>o.maxBlockBytes))]);
const byBlock={};for(const o of lines){byBlock[o.block]=byBlock[o.block]||[];byBlock[o.block].push(o.ts)}
console.log('BLOCK_PASSES',Object.entries(byBlock).slice(0,6).map(([k,v])=>k+':'+new Set(v).size).join(' | '));
