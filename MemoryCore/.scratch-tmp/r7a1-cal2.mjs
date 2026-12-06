import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT domain, predicted_confidence pc, actual_outcome ao FROM soul_calibration WHERE team_id=? AND user_id=? AND agent_id=? AND domain IN ('run_code','测试')").all(...T);
const g={};
for(const r of rows){ const a=g[r.domain]||{n:0,succ:0,pc:new Set(),ao:{}}; a.n++; a.pc.add(r.pc); a.ao[r.ao]=(a.ao[r.ao]||0)+1; if(r.ao==='success')a.succ++; g[r.domain]=a; }
for(const [d,a] of Object.entries(g)) console.log(d,'n',a.n,'success',a.succ,'fail',a.n-a.succ,'predConf',[...a.pc],'ao',JSON.stringify(a.ao));
// config/read fail counts (card says 配置 3 次 / read 3 次 / run_code 3 次)
const more=db.prepare(`SELECT domain, COUNT(*) n, SUM(CASE WHEN actual_outcome='fail' THEN 1 ELSE 0 END) fails FROM soul_calibration
 WHERE team_id=? AND user_id=? AND agent_id=? AND domain IN ('配置','read','edit','pwsh') GROUP BY domain`).all(...T);
console.log('OTHER',JSON.stringify(more));
db.close();
