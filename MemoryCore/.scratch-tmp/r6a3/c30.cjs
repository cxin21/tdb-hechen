const fs=require('fs'),path=require('path');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
console.log('STATE_DIST',JSON.stringify(all("select state,count(*) n from soul_persona where team_id=? and user_id=? and agent_id=? group by state",T,U,A)));
console.log('LEDGER_STATE_MERGED',JSON.stringify(all("select count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and reason like '%merged%'",T,U,A)));
// invalidate churn: top repeatedly invalidated items
const inv=all("select item_id,count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' group by item_id order by n desc limit 8",T,U,A);
console.log('TOP_INVALIDATED',JSON.stringify(inv));
// scene block claim counts trend
const dir='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks';
try{const f=fs.readdirSync(dir).filter(x=>x.endsWith('.md'));
 for(const x of f.slice(0,4)){const st=fs.statSync(path.join(dir,x));const c=fs.readFileSync(path.join(dir,x),'utf8');
  console.log('BLOCKFILE',x,'bytes='+st.size,'mtime='+st.mtime.toISOString(),'claims='+(c.match(/^- /gm)||[]).length);}
}catch(e){console.log('scene_blocks ERR',e.message)}
