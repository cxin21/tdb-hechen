
import { DatabaseSync } from "node:sqlite";
import { integrateMood, regulateMood, emotionFromSignal, templateHalfLifeHours } from "../src/core/soul/emotion.ts";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz"; const PK=[T,U,A];
const ticks=db.prepare("SELECT ts FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts").all(...PK).map(r=>r.ts);
const sig=db.prepare("SELECT valence,arousal,occurred_at FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL ORDER BY occurred_at").all(...PK);
const emo=db.prepare("SELECT episode_id,label,valence,arousal,dominance,intensity,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at").all(...PK);
const cfg={moodHalfLifeHours:48, emotionHalfLifeHours:4};
let mood=null, si=0, ei=0, over15=0, over075=0, n=0, sumAbs=0, maxAbs=0;
for (const ts of ticks) {
  const nowMs=Date.parse(ts);
  const since = mood ? Date.parse(mood.updatedAt) : nowMs - 30*24*3600e3;
  const events=[];
  while (si<sig.length && Date.parse(sig[si].occurred_at)<=nowMs) { const s=sig[si++];
    if (Date.parse(s.occurred_at)<=since) continue;
    events.push(emotionFromSignal({valence:s.valence,arousal:s.arousal??0.5,occurred_at:s.occurred_at},ts,cfg)); }
  while (ei<emo.length && Date.parse(emo[ei].at)<=nowMs) { const e=emo[ei++];
    if (Date.parse(e.at)<=since) continue;
    events.push({id:e.episode_id,at:e.at,object:e.object||"",label:e.label,valence:e.valence,arousal:e.arousal,dominance:e.dominance??0.5,intensity:e.intensity,halfLifeHours:templateHalfLifeHours(e.label,4)}); }
  mood=regulateMood(integrateMood(mood,events,ts,cfg)).mood;
  const dv=Math.abs(mood.valence-mood.baselineValence); n++; sumAbs+=dv; if(dv>maxAbs)maxAbs=dv;
  if(dv>=0.15)over15++; if(dv>=0.075)over075++;
}
console.log("ticks="+n+"  |dv|>=0.15: "+over15+" ("+(over15/n*100).toFixed(1)+"%)  >=0.075: "+over075+" ("+(over075/n*100).toFixed(1)+"%)");
console.log("mean|dv|="+(sumAbs/n).toFixed(4)+" max|dv|="+maxAbs.toFixed(4));
console.log("baseline final="+mood.baselineValence.toFixed(3));
console.log("ledger by day:");
for(const r of db.prepare("SELECT substr(at,1,10) d, COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' GROUP BY d ORDER BY d").all()) console.log("  ",r.d,r.c);
console.log("l1 rows with valence=0.5 exactly:", db.prepare("SELECT COUNT(*) c FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence=0.5").get(...PK).c);
console.log("l1 total with valence:", db.prepare("SELECT COUNT(*) c FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL").get(...PK).c);
