const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const out={};
const all=(sql,...p)=>{try{return d.prepare(sql).all(...p)}catch(e){return [{error:String(e.message)}]}};
out.snap=all("select ts, version, trigger, length(payload_json) pl, instr(coalesce(payload_json,''),'当成底线') hit from soul_snapshots where team_id=? and user_id=? and agent_id=? order by version desc limit 6",T,U,A);
out.snap_hit=all("select ts, version from soul_snapshots where team_id=? and user_id=? and agent_id=? and instr(coalesce(payload_json,''),'当成底线')>0 order by version desc limit 5",T,U,A);
out.snap_newest_keys=all("select ts, version, substr(payload_json,1,300) pj from soul_snapshots where team_id=? and user_id=? and agent_id=? order by version desc limit 1",T,U,A);
console.log(JSON.stringify(out,null,1));