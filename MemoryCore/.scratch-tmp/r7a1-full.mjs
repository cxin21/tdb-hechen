import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const row=db.prepare("SELECT version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 1").get(...T);
const p=JSON.parse(row.payload_json);
console.log('VERSION',row.version);
p.text.split('\n').forEach((l,i)=>console.log(String(i+1).padStart(3),'|'+l));
db.close();
