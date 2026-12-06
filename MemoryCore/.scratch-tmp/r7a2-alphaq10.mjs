
import { DatabaseSync } from "node:sqlite";
import { integrateMood, regulateMood, emotionFromSignal, emptyMood } from "../src/core/soul/emotion.ts";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650", U="usr-2m7b1144d9", A="agt-2m7buribzz";
const q=(sql,...p)=>db.prepare(sql).all(...p);
const cfg={moodHalfLifeHours:48};
const ticks=q("SELECT ts FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts ASC",T,U,A).map(r=>r.ts);
const sig=q("SELECT valence,arousal,occurred_at FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=?",T,U,A,"2026-11-07T00:00:00.000Z");
const emo=q("SELECT label,valence,arousal,intensity,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? AND at>=?",T,U,A,"2026-11-07T00:00:00.000Z");
console.log("ticks="+ticks.length+" sig="+sig.length+" emo="+emo.length);
function replay(filter5){
  let mood=null; let since=0; const moves=[];
  for(const ts of ticks){
    const nowMs=Date.parse(ts);
    const fresh=sig.filter(s=>{const at=Date.parse(s.occurred_at); return at>since&&at<=nowMs&&(!filter5||Math.abs(s.valence-0.5)>1e-9);});
    const evs=fresh.map(s=>emotionFromSignal({valence:s.valence,arousal:s.arousal,occurred_at:s.occurred_at},ts,cfg));
    const evo=emo.filter(e=>{const at=Date.parse(e.at); return at>since&&at<=nowMs;}).map(e=>({id:"ep"+e.at,at:e.at,object:e.object,label:e.label,valence:e.valence,arousal:e.arousal,dominance:0.5,intensity:e.intensity,halfLifeHours:3}));
    const all=[...evs,...evo];
    const prevBv=mood?mood.baselineValence:0;
    const prevAt=mood?Date.parse(mood.updatedAt):nowMs;
    const dtH=(nowMs-prevAt)/3.6e6;
    const alpha=all.length===0?0:1-Math.pow(1-(1-Math.pow(1-0.02,dtH/Math.max(all.length,1)/(1/6))),all.length);
    const r=regulateMood(integrateMood(mood,all,ts,cfg));
    mood=r.mood;
    const dBv=mood.baselineValence-prevBv;
    if(alpha>0.5&&all.length>0) moves.push({ts,dtH:+dtH.toFixed(2),n:all.length,alpha:+alpha.toFixed(3),dBv:+dBv.toFixed(4),bv:+mood.baselineValence.toFixed(4)});
    since=nowMs;
  }
  return {mood,moves};
}
const A1=replay(true);
console.log("EXCLUDE valence==0.5 rows -> bv="+A1.mood.baselineValence.toFixed(4)+" v="+A1.mood.valence.toFixed(4)+" n="+A1.mood.sampleCount);
console.log("ticks with alpha>0.5 and events: "+A1.moves.length);
A1.moves.sort((a,b)=>Math.abs(b.dBv)-Math.abs(a.dBv)).slice(0,12).forEach(m=>console.log("  "+m.ts+" gap="+m.dtH+"h n="+m.n+" alpha="+m.alpha+" dBv="+m.dBv+" -> bv="+m.bv));
db.close();
