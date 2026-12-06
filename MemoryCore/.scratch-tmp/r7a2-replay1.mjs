
import { DatabaseSync } from "node:sqlite";
import { integrateMood, regulateMood, EMOTION_TEMPLATES } from "../src/core/soul/emotion.ts";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const PK=[T,U,A];
const hl = new Map(EMOTION_TEMPLATES.map(t=>[t.label,t.halfLifeHours]));
const emo = new Map();
for (const e of db.prepare("SELECT episode_id,label,valence,arousal,dominance,intensity,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=?").all(...PK)) {
  emo.set(e.episode_id, e);
}
const rows = db.prepare("SELECT at,kind,label,delta_valence,note,cause_event_ids_json FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' ORDER BY at").all(...PK);
let prev=null; const cfg={moodHalfLifeHours:48};
let i=0;
for (const r of rows) {
  let ids=[]; try{ ids=JSON.parse(r.cause_event_ids_json||"[]"); }catch{}
  const evs = ids.map(id=>emo.get(id)).filter(Boolean).map(e=>({
    id:e.episode_id, at:e.at, object:e.object||"", label:e.label,
    valence:e.valence, arousal:e.arousal, dominance:e.dominance ?? 0.5,
    intensity:e.intensity, halfLifeHours: hl.get(e.label) ?? 6,
  }));
  const before = prev;
  const integrated = integrateMood(prev, evs, r.at, cfg);
  const reg = regulateMood(integrated);
  prev = reg.mood;
  const bvBefore = before? before.baselineValence : 0;
  console.log(r.at, "n="+evs.length, "labels="+evs.map(e=>e.label).join("/"),
    "bv "+bvBefore.toFixed(4)+" -> "+prev.baselineValence.toFixed(4),
    "(Δ"+(prev.baselineValence-bvBefore).toFixed(4)+")",
    "v="+prev.valence.toFixed(4),
    "recDV="+r.delta_valence.slice(0,8));
  if (++i>=rows.length) break;
}
const s = db.prepare("SELECT valence,baseline_valence,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(...PK);
console.log("REPLAY FINAL", "bv="+prev.baselineValence.toFixed(6), "v="+prev.valence.toFixed(6), "n="+prev.sampleCount);
console.log("DB     FINAL", "bv="+s.baseline_valence, "v="+s.valence, "n="+s.sample_count);
