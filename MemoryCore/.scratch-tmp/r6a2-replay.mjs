
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const W = "team_id='team-2k12lgb650' AND user_id='usr-2m7b1144d9' AND agent_id='agt-2m7buribzz'";
const st = db.prepare("SELECT * FROM soul_state WHERE " + W).get();
const ms = db.prepare("SELECT * FROM soul_mood_state WHERE " + W).get();
const evs = db.prepare("SELECT * FROM soul_mood_events WHERE " + W + " ORDER BY at ASC, id ASC").all();
const bv = st.baseline_valence, ba = st.baseline_arousal;
let v = bv, a = ba, prev = null;
for (const e of evs) {
  if (prev) {
    const dt = (Date.parse(e.at) - Date.parse(prev)) / 3600000;
    const f = Math.pow(2, -dt / 48);
    v = bv + (v - bv) * f; a = ba + (a - ba) * f;
  }
  v += (e.delta_valence || 0); a += (e.delta_arousal || 0); prev = e.at;
}
let sv = 0, sa = 0;
for (const e of evs) { sv += e.delta_valence || 0; sa += e.delta_arousal || 0; }
console.log(JSON.stringify({
  eventCount: evs.length, firstEvent: evs[0]?.at, lastEvent: prev,
  baseline: [bv, ba],
  replayEnd: [v, a],
  moodStateRow: [ms.valence, ms.arousal, ms.updated_at, ms.half_life_hours],
  moodDeviationVsReplay: [ms.valence - v, ms.arousal - a],
  soulStateIntegralRow: [st.valence, st.arousal, st.updated_at],
  integralDeviationVsReplay: [st.valence - v, st.arousal - a],
  sumDelta: [sv, sa],
  storedDeviation: [ms.valence - bv, ms.arousal - ba],
  observed: [st.observed_valence, st.observed_arousal, st.observed_at],
  sampleCount: st.sample_count
}, null, 1));
