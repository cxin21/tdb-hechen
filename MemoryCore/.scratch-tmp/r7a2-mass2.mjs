
import { DatabaseSync } from "node:sqlite";
import { emotionFromSignal, templateHalfLifeHours, clamp01 } from "../src/core/soul/emotion.ts";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const cfg={emotionHalfLifeHours:4};
const lo="2026-11-13T00:00:00.000Z";
const l1=db.prepare("SELECT valence,arousal,occurred_at FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=? ORDER BY occurred_at").all(T,U,A,lo);
let m1=0,wv1=0;
for(const r of l1){ const ev=emotionFromSignal({valence:r.valence,arousal:r.arousal??0.5,occurred_at:r.occurred_at},r.occurred_at,cfg);
  m1+=ev.intensity; wv1+=ev.valence*ev.intensity; }
const emo=db.prepare("SELECT label,valence,arousal,intensity,at FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? AND at>=?").all(T,U,A,lo);
let m2=0,wv2=0;
for(const e of emo){ m2+=e.intensity; wv2+=e.valence*e.intensity; }
console.log("L1  n="+l1.length+" sumIntensity="+m1.toFixed(2)+" signedMass="+wv1.toFixed(2)+" meanSigned="+(wv1/m1).toFixed(4));
console.log("EMO n="+emo.length+" sumIntensity="+m2.toFixed(2)+" signedMass="+wv2.toFixed(2)+" meanSigned="+(wv2/m2).toFixed(4));
console.log("EMO share of push mass: "+(m2/(m1+m2)*100).toFixed(2)+"%");
console.log("l1 per-day rate: "+(l1.length/7).toFixed(1)+" /day ; emo: "+(emo.length/7).toFixed(2)+" /day");
const pos=l1.filter(r=>r.valence>0).length, neg=l1.filter(r=>r.valence<0).length;
console.log("l1 sign: pos="+pos+" neg="+neg+" zero="+(l1.length-pos-neg));
