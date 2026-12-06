
import { DatabaseSync } from "node:sqlite";
import { integrateMood, regulateMood, emotionFromSignal, appraiseEmotion, templateHalfLifeHours, extractAffectReferent, clamp01 } from "../src/core/soul/emotion.ts";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const PK=[T,U,A];
const ticks=db.prepare("SELECT ts FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts").all(...PK).map(r=>r.ts);
const sig=db.prepare("SELECT valence,arousal,occurred_at FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL ORDER BY occurred_at").all(...PK);
const emo=db.prepare("SELECT episode_id,label,valence,arousal,dominance,intensity,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at").all(...PK);
const cfg={moodHalfLifeHours:48, emotionHalfLifeHours:4};
let mood=null, si=0, ei=0, usedSig=0, usedEmo=0;
const start=Date.parse(ticks[0]);
// only signals/emotions on or after first tick window start
for (const ts of ticks) {
  const nowMs=Date.parse(ts);
  const since = mood ? Date.parse(mood.updatedAt) : nowMs - 30*24*3600e3;
  const events=[];
  while (si<sig.length && Date.parse(sig[si].occurred_at)<=nowMs) {
    const s=sig[si++];
    if (Date.parse(s.occurred_at)<=since) continue;
    events.push(emotionFromSignal({valence:s.valence,arousal:s.arousal??0.5,occurred_at:s.occurred_at},ts,cfg));
    usedSig++;
  }
  while (ei<emo.length && Date.parse(emo[ei].at)<=nowMs) {
    const e=emo[ei++];
    if (Date.parse(e.at)<=since) continue;
    events.push({id:e.episode_id,at:e.at,object:e.object||"",label:e.label,valence:e.valence,arousal:e.arousal,dominance:e.dominance??0.5,intensity:e.intensity,halfLifeHours:templateHalfLifeHours(e.label,4)});
    usedEmo++;
  }
  const integrated=integrateMood(mood,events,ts,cfg);
  mood=regulateMood(integrated).mood;
}
const s=db.prepare("SELECT valence,baseline_valence,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(...PK);
console.log("ticks="+ticks.length+" sigUsed="+usedSig+" emoUsed="+usedEmo);
console.log("REPLAY bv="+mood.baselineValence.toFixed(3)+" v="+mood.valence.toFixed(3)+" n="+mood.sampleCount);
console.log("DB     bv="+Number(s.baseline_valence).toFixed(3)+" v="+Number(s.valence).toFixed(3)+" n="+s.sample_count);
