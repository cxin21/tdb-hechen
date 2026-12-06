import { DatabaseSync } from "node:sqlite";

const T = "team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz";
async function turn() {
  const r = await fetch("http://127.0.0.1:8420/v3/soul/turn?" + T);
  const j = await r.json();
  return j?.data ?? j;
}
const a = await turn();
await new Promise((s) => setTimeout(s, 1500));
const b = await turn();
const brief = (x) => ({
  text: x?.text,
  chars: x?.chars,
  stateHash: x?.state?.stateHash,
  mood: x?.state?.mood,
  asOf: x?.state?.asOf,
});
console.log("TURN_A " + JSON.stringify(brief(a)));
console.log("TURN_B " + JSON.stringify(brief(b)));
console.log("SAME_TEXT=" + (a?.text === b?.text));

const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const t = "team_id='team-2k12lgb650' AND user_id='usr-2m7b1144d9' AND agent_id='agt-2m7buribzz'";
const st = db.prepare("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,emotion_label,emotion_object,emotion_intensity,emotion_at,observed_valence,observed_arousal,observed_at,updated_at FROM soul_state WHERE " + t).get();
console.log("SOUL_STATE " + JSON.stringify(st));
const md = db.prepare("SELECT label,valence,arousal,intensity,half_life_hours,decay_pending_valence,decay_pending_arousal,decay_pending_since,updated_at FROM soul_mood_state WHERE " + t).get();
console.log("MOOD_STATE " + JSON.stringify(md));
const kinds = db.prepare("SELECT kind, COUNT(*) n, ROUND(SUM(delta_valence),6) sv FROM soul_mood_events WHERE " + t + " GROUP BY kind").all();
console.log("EVENT_KINDS " + JSON.stringify(kinds));
db.close();
