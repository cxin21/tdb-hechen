const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
// per-block repeat analysis for 3 busiest
const byBlock={};for(const r of rows){(byBlock[r.block]=byBlock[r.block]||[]).push(r);}
for(const [b,rs] of Object.entries(byBlock).sort((x,y)=>y[1].length-x[1].length).slice(0,3)){
  const c={};for(const r of rs)for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim().slice(0,50);c[k]=(c[k]||0)+1;}
  const rep=Object.entries(c).filter(([,n])=>n>1);
  console.log('BLK',b.slice(0,34),'passes='+rs.length,'distinctDropped='+Object.keys(c).length,'repeatedTexts='+rep.length,'maxRepeat='+(rep.length?Math.max(...rep.map(x=>x[1])):0));
}
// invalidate churn
const inv=all("select item_id,count(*) n,min(ts) a,max(ts) z from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' group by item_id order by n desc limit 5",T,U,A);
console.log('INV_TOP',JSON.stringify(inv));
console.log('INV_DISTINCT_ITEMS',JSON.stringify(all("select count(distinct item_id) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate'",T,U,A)));
// is the repeatedly invalidated row still valid_to null?
for(const r of inv){const row=all("select item_id,state,valid_from,valid_to,substr(text,1,40) t from soul_persona where item_id=?",r.item_id)[0];console.log('  NOW',JSON.stringify(row));}
// ledger ts span for one item
const s=all("select ts,reason from soul_ledger where item_id=? and action='invalidate' order by ts desc limit 3",inv[0].item_id);
console.log('LAST_INV',JSON.stringify(s));
