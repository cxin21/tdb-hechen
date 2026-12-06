
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650", U="usr-2m7b1144d9", A="agt-2m7buribzz";
const q=(sql,...p)=>{const s=db.prepare(sql); s.setReadonly?.(true); return s.all(...p);};
const since="2026-11-13T00:00:00.000Z";
const rows=q(`SELECT valence, arousal, occurred_at FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=?`,[T,U,A,since]);
console.log("rows",rows.length);
const isHalf=r=>Math.abs(r.valence-0.5)<1e-9;
const half=rows.filter(isHalf), rest=rows.filter(r=>!isHalf(r));
const mean=a=>a.reduce((s,r)=>s+r.valence,0)/(a.length||1);
console.log("all mean="+mean(rows).toFixed(4)+"  n="+rows.length);
console.log("==0.5 mean="+mean(half).toFixed(4)+"  n="+half.length+" ("+(100*half.length/rows.length).toFixed(1)+"%)");
console.log("!=0.5 mean="+mean(rest).toFixed(4)+"  n="+rest.length);
// arousal of 0.5 rows
const a05=half.reduce((s,r)=>s+(r.arousal??0),0)/(half.length||1);
console.log("0.5-rows mean arousal="+a05.toFixed(4));
// intensity proxy used by emotionFromSignal: |v|*(0.5+0.5*a)
const inten=r=>Math.abs(r.valence)*(0.5+0.5*(r.arousal??0));
const massAll=rows.reduce((s,r)=>s+inten(r),0), massHalf=half.reduce((s,r)=>s+inten(r),0);
console.log("intensity mass all="+massAll.toFixed(2)+"  from 0.5-rows="+massHalf.toFixed(2)+" ("+(100*massHalf/massAll).toFixed(1)+"%)");
db.close();
