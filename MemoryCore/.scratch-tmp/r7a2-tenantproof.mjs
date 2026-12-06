
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const st = db.prepare("SELECT team_id,user_id,agent_id,valence,arousal,baseline_valence,sample_count,updated_at,emotion_label FROM soul_state").all();
for (const r of st) {
  const key = [r.team_id, r.user_id, r.agent_id];
  const ev = db.prepare("SELECT at,kind,label,delta_valence,note,cause_event_ids_json FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at").all(...key);
  const appr = ev.filter(e=>e.kind==='appraisal');
  let totalCause = 0;
  for (const a of appr) { try { totalCause += JSON.parse(a.cause_event_ids_json||'[]').length; } catch {} }
  console.log("KEY", key.join(" / "));
  console.log("  soul_state sample_count=", r.sample_count, "valence=", r.valence, "baseline=", r.baseline_valence, "label=", r.emotion_label, "updated=", r.updated_at);
  console.log("  mood_events n=", ev.length, "appraisal=", appr.length, "sum(causeIds)=", totalCause);
  for (const a of appr) console.log("   APPRAISAL", a.at, "label=", a.label, "dv=", a.delta_valence, "|", a.note, "| causes=", a.cause_event_ids_json);
  const emo = db.prepare("SELECT at,label,valence,intensity,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at").all(...key);
  if (emo.length) { console.log("  soul_emotions n=", emo.length); for (const e of emo.slice(0,6)) console.log("   EMO", e.at, e.label, e.valence, e.intensity, "|", e.object); }
}
