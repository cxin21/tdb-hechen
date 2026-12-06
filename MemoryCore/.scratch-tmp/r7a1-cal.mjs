import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
console.log('COLS',JSON.stringify(db.prepare("SELECT * FROM soul_calibration LIMIT 1").all().map(r=>Object.keys(r))));
const rows=db.prepare("SELECT * FROM soul_calibration WHERE team_id=? AND user_id=? AND agent_id=?").all(...T);
const byDomain={};
for(const r of rows){ const d=r.domain||r.task_domain||'?'; const a=byDomain[d]||{n:0,ok:0,pred:[],act:[]}; a.n++;
  const okv = r.success ?? r.outcome ?? r.reward;
  if(okv===1||okv===true||okv==='success')a.ok++;
  if(typeof r.predicted==='number')a.pred.push(r.predicted);
  if(typeof r.actual==='number')a.act.push(r.actual);
  a.sample=r; byDomain[d]=a; }
for(const [d,a] of Object.entries(byDomain)) console.log('DOM',d,'n',a.n,'okEstimates',a.ok,'predN',a.pred.length,'sample',JSON.stringify(a.sample).slice(0,260));
console.log('TOTAL_ROWS',rows.length);
db.close();
