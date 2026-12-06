const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
const probes=['blockedBy #91','仅 UPDATE state 零删除','设置页收为三页签','属性译名单一事实源','11 个 L1 属性判定'];
for(const p of probes){
  const a=all("select count(*) n from l1_records where team_id=? and instr(content,?)>0",T,p)[0].n;
  const b=all("select count(*) n from l1_archive where team_id=? and instr(data,?)>0",T,p)[0].n;
  const c=all("select count(*) n from l0_conversations where team_id=? and instr(message_text,?)>0",T,p)[0].n;
  console.log('PROBE',JSON.stringify(p),'l1',a,'archive',b,'l0',c);
}
console.log('L0_TOTAL',JSON.stringify(all("select count(*) n, count(distinct message_text) d from l0_conversations where team_id=?",T)));
console.log('L0_DUP_GROUPS',JSON.stringify(all("select count(*) g, sum(n-1) extra from (select message_text,count(*) n from l0_conversations where team_id=? group by message_text having n>1)",T)));
console.log('ARCH_TOTAL',JSON.stringify(all("select count(*) n from l1_archive where team_id=?",T)));
