
import { DatabaseSync } from "node:sqlite";
import { emotionFromSignal, decayedIntensity } from "../src/core/soul/emotion.ts";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const cfg={emotionHalfLifeHours:4};
const now="2026-11-20T15:19:05.418Z";
const l1=db.prepare("SELECT valence,arousal,occurred_at,substr(content,1,60) x FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=? ORDER BY occurred_at").all(T,U,A,"2026-11-13T00:00:00.000Z");
console.log("l1 rows since 11-13:", l1.length);
let pos=0,neg=0,zero=0,sum=0; const buckets={};
for(const r of l1){ sum+=r.valence; if(r.valence>0.001)pos++; else if(r.valence<-0.001)neg++; else zero++;
  const d=r.occurred_at.slice(0,10); buckets[d]=(buckets[d]||0)+1; }
console.log("mean valence:", (sum/l1.length).toFixed(4), "pos",pos,"neg",neg,"zero",zero);
console.log("per-day counts:", JSON.stringify(buckets));
const emo=db.prepare("SELECT label,valence,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? AND at>=?").all(T,U,A,"2026-11-13T00:00:00.000Z");
let es=0; for(const e of emo) es+=e.valence;
console.log("soul_emotions rows:", emo.length, "mean valence:", (es/emo.length).toFixed(4));
// weighted integration contribution: sum of decayedIntensity weights
let wL1=0,wEmo=0,sumL1=0,sumEmo=0;
for(const r of l1){ const ev=emotionFromSignal({valence:r.valence,arousal:r.arousal,occurred_at:r.occurred_at},now,cfg);
  const w=decayedIntensity(ev,now); wL1+=w; sumL1+=ev.valence*w; }
for(const e of emo){ const ev=emotionFromSignal({valence:e.valence,arousal:0.5,occurred_at:e.at},now,cfg);
  const w=decayedIntensity(ev,now); wEmo+=w; sumEmo+=ev.valence*w; }
console.log("weight L1="+wL1.toFixed(3)+" mean="+(sumL1/wL1).toFixed(4), "weight EMO="+wEmo.toFixed(3)+" mean="+(sumEmo/wEmo).toFixed(4));
console.log("share EMO weight:", (wEmo/(wL1+wEmo)*100).toFixed(2)+"%");
const top=db.prepare("SELECT valence,COUNT(*) c FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=? GROUP BY valence ORDER BY c DESC LIMIT 5").all(T,U,A,"2026-11-13T00:00:00.000Z");
console.log("top valence values:", JSON.stringify(top));
