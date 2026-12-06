import { DatabaseSync } from 'node:sqlite';
import { decayedStoredIntensity, decayedIntensity, decayMoodTowardBaseline, moodDecayFactor, scoreToMood } from '../src/core/soul/emotion.js';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const T = { team: 'team-2k12lgb650', user: 'usr-2m7b1144d9', agent: 'agt-2m7buribzz' };
const now = Date.now();
const emo = db.prepare('SELECT at,label,valence,intensity,appraised_at FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at').all(T.team,T.user,T.agent);
let live = 0; const sample: any[] = [];
for (const e of emo as any[]) {
  const asOf = e.appraised_at ?? e.at;
  const d = decayedStoredIntensity({ label: e.label, intensity: e.intensity, asOf }, now, 1);
  const dtH = (now - Date.parse(asOf)) / 3600000;
  const naive = decayedIntensity({ label: e.label, intensity: e.intensity, at: asOf }, now, 1);
  if (d > 0.05) live += 1;
  if (sample.length < 6) sample.push({ at: e.at, asOf, label: e.label, stored: e.intensity, dtHours: +dtH.toFixed(2), decayed: +d.toFixed(6), naiveAtBug: +naive.toFixed(6) });
}
const ms = db.prepare('SELECT label,valence,arousal,intensity,half_life_hours,updated_at,decay_pending_valence,decay_pending_since FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?').get(T.team,T.user,T.agent) as any;
const st = db.prepare('SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,emotion_label,emotion_intensity,emotion_at,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?').get(T.team,T.user,T.agent) as any;
const dt = (now - Date.parse(ms.updated_at)) / 3600000;
const factor = Math.pow(0.5, dt / ms.half_life_hours);
const assembler = st.baseline_valence + (ms.valence - st.baseline_valence) * factor;
const getValue = -0.3676301883003311;
const decays = db.prepare("SELECT at,delta_valence,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='decay' ORDER BY at").all(T.team,T.user,T.agent) as any[];
const decayCheck = decays.map((r) => ({ at: r.at, delta: r.delta_valence, note: r.note }));
const agg = db.prepare('SELECT kind, COUNT(*) n, ROUND(SUM(delta_valence),6) sumdv FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind').all(T.team,T.user,T.agent);
console.log(JSON.stringify({ emotions: emo.length, liveAtNow: live, sample, moodState: { label: ms.label, valence: ms.valence, hl: ms.half_life_hours, updatedAt: ms.updated_at, dtHours: +dt.toFixed(3), factor: +factor.toFixed(6) }, soulState: { valence: st.valence, baseline: st.baseline_valence, sampleCount: st.sample_count, emotionLabel: st.emotion_label, emotionIntensity: st.emotion_intensity, emotionAt: st.emotion_at, updatedAt: st.updated_at }, assemblerComputed: +assembler.toFixed(10), getObserved: getValue, assemblerMatchesGet: Math.abs(assembler - getValue) < 1e-6, deviationMoodState: +(ms.valence - st.baseline_valence).toFixed(6), deviationSoulState: +(st.valence - st.baseline_valence).toFixed(6), decayCheck, agg }, null, 2));
db.close();