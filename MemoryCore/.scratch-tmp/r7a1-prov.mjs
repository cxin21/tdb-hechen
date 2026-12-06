import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const snap=db.prepare("SELECT id,ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1").get(...T);
const pl=JSON.parse(snap.payload_json);
const items=pl.provenance?.items??[];
const byLayer={}; for(const i of items) byLayer[i.layer]=(byLayer[i.layer]||0)+1;
console.log('SNAP',snap.ts,'v',snap.version,'provN',items.length,JSON.stringify(byLayer));
console.log('BLOCKS',JSON.stringify((pl.blocks??[]).map(b=>[b.title,b.chars,b.evidenceCount,b.source])));
// values rows in db
const vals=db.prepare("SELECT item_id,state,valid_to,substr(text,1,40) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='values'").all(...T);
console.log('VALUES_ROWS',vals.length);
for(const v of vals.slice(0,6)){ const inCard=pl.text.includes(v.t.slice(0,12)); console.log('  ',v.state,v.valid_to,'|',v.t,'| inCardText=',inCard); }
// do any card lines mention values-ish text?
console.log('TEXT_HEAD',JSON.stringify(pl.text.slice(0,300)));
db.close();
