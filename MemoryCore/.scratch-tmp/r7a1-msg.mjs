import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const eps=db.prepare('SELECT episode_id, at, day, evidence_json, quote_json FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?').all(...T);
const msgSet=new Set();
for(const e of eps){ try{ for(const id of JSON.parse(e.evidence_json||'[]')) msgSet.add(id);}catch{}
 try{ const q=JSON.parse(e.quote_json||'{}'); if(q.recordId) msgSet.add(q.recordId);}catch{} }
const rows=db.prepare('SELECT item_id, evidence_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?').all(...T);
let msg=0,msgHit=0,mref=0,mrefHit=0; const samples=[];
for(const r of rows){ let ev=[]; try{ev=JSON.parse(r.evidence_json||'[]')}catch{continue}
 for(const x of ev){ const id=typeof x==='string'?x:(x&&(x.episodeId||x.eventId||x.id)); if(!id)continue;
  if(id.startsWith('msg-')){msg++; if(msgSet.has(id))msgHit++; else if(samples.length<4)samples.push(r.item_id+' -> '+id);}
  else if(id.startsWith('m_')){mref++; if(msgSet.has(id))mrefHit++;} } }
console.log(JSON.stringify({episodes:eps.length,distinctMsgInEpisodes:msgSet.size,msgTotal:msg,msgHit,msgSamples:samples,mref,mrefHit}));
console.log('EPISODES_BY_DAY',JSON.stringify(db.prepare("SELECT day, COUNT(*) n FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY day ORDER BY day DESC LIMIT 12").all(...T)));
console.log('EP_SAMPLE',JSON.stringify(db.prepare('SELECT episode_id,day,kind,title FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 3').all(...T)));
db.close();
