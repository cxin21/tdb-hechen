const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const o={};
o.links_cols=all("select name from pragma_table_info('l1_links')").map(r=>r.name);
o.links_type=all("select relation, count(*) c from l1_links where team_id=? and user_id=? and agent_id=? group by relation",T,U,A);
o.links_type2=all("select * from l1_links where team_id=? and user_id=? and agent_id=? limit 3",T,U,A);
o.arch_reason=all("select reason, count(*) c from l1_archive where team_id=? and user_id=? and agent_id=? group by reason order by c desc limit 15",T,U,A);
o.arch_n=all("select count(*) n from l1_archive where team_id=? and user_id=? and agent_id=?",T,U,A);
o.ver=all("select version, count(*) c from l1_records where team_id=? and user_id=? and agent_id=? group by version order by version limit 10",T,U,A);
o.meta_subject=all("select json_extract(metadata_json,'$.subject') s, count(*) c from l1_records where team_id=? and user_id=? and agent_id=? and json_extract(metadata_json,'$.subject') is not null and json_extract(metadata_json,'$.subject')<>'' group by s having c>2 order by c desc limit 12",T,U,A);
o.has_subject=all("select count(*) n from l1_records where team_id=? and user_id=? and agent_id=? and json_extract(metadata_json,'$.subject') is not null and json_extract(metadata_json,'$.subject')<>''",T,U,A);
o.recent=all("select record_id, substr(content,1,40) c, created_time from l1_records where team_id=? and user_id=? and agent_id=? and created_time>'2026-11-20' order by created_time desc limit 400",T,U,A);
console.log(JSON.stringify({links_cols:o.links_cols,links_type:o.links_type,links_sample:o.links_type2,arch_n:o.arch_n,arch_reason:o.arch_reason,ver:o.ver,has_subject:o.has_subject,subjects:o.meta_subject},null,1));
// near-dup among recent 400 by normalized 60-char prefix
function norm(s){return String(s||'').toLowerCase().replace(/[\s\u3000，。、；：「」（）]+/g,'')}
const m=new Map();for(const r of o.recent){const k=norm(r.c).slice(0,40);(m.get(k)||m.set(k,[]).get(k)).push(r.record_id)}
const dups=[...m.entries()].filter(([,v])=>v.length>1);
console.log('RECENT_N',o.recent.length,'PREFIX_DUP_GROUPS',dups.length, JSON.stringify(dups.slice(0,5)));
