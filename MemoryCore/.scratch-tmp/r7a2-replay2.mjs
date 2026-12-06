
import { DatabaseSync } from "node:sqlite";
import { integrateMood, regulateMood, templateHalfLifeHours } from "../src/core/soul/emotion.ts";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const PK=[T,U,A];
const emo=new Map();
for (const e of db.prepare("SELECT episode_id,label,valence,arousal,dominance,intensity,at,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=?").all(...PK)) emo.set(e.episode_id,e);
const rows = db.prepare("SELECT at,label,delta_valence,cause_event_ids_json FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' ORDER BY at").all(...PK);
const cfg={moodHalfLifeHours:48};
let prev=null;
for (const r of rows) {
  let ids=[]; try{ ids=JSON.parse(r.cause_event_ids_json||"[]"); }catch{}
  const evs=ids.map(id=>emo.get(id)).filter(Boolean).map(e=>({id:e.episode_id,at:e.at,object:e.object||"",label:e.label,valence:e.valence,arousal:e.arousal,dominance:e.dominance??0.5,intensity:e.intensity,halfLifeHours:templateHalfLifeHours(e.label,6)}));
  const bvB = prev? prev.baselineValence : 0;
  const integrated = integrateMood(prev, evs, r.at, cfg);
  const reg = regulateMood(integrated);
  prev = reg.mood;
  console.log(r.at, "n="+evs.length, "L="+evs.map(e=>e.label).join("/"), "v_in="+evs.map(e=>e.valence).join(","),
    "| bv "+bvB.toFixed(4)+"->"+prev.baselineValence.toFixed(4), "v="+prev.valence.toFixed(4), "| ledgerDV="+String(r.delta_valence).slice(0,9));
}
const s = db.prepare("SELECT valence,baseline_valence,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(...PK);
console.log("REPLAY bv="+prev.baselineValence.toFixed(6)+" v="+prev.valence.toFixed(6)+" n="+prev.sampleCount);
console.log("DB     bv="+s.baseline_valence+" v="+s.valence+" n="+s.sample_count);
