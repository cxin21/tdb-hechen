
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch(e){ return [{ERR:String(e.message)}]; } };

const led = q("SELECT at, action, layer, gates, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates LIKE '%mood_bias%' ORDER BY at DESC LIMIT 20", ...T);
const ledCount = q("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates LIKE '%mood_bias%'", ...T);
const gateCount = q("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates LIKE '%mood_gate%'", ...T);
const ledAll = q("SELECT action, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY action", ...T);
const hitText = q("SELECT item_id, layer, state, text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND (text LIKE '%先挡%' OR text LIKE '%先信%' OR text LIKE '%多走一步%' OR text LIKE '%防着%' OR text LIKE '%最坏情况%')", ...T);
const ms = q("SELECT valence, arousal, baseline_valence, baseline_arousal, half_life_hours, updated_at, label, intensity, decay_pending_valence, decay_pending_arousal, decay_pending_since FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?", ...T);
const ss = q("SELECT valence, arousal, baseline_valence, baseline_arousal, sample_count, emotion_label, emotion_object, emotion_intensity, emotion_at, updated_at, observed_valence, observed_arousal, observed_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?", ...T);
const ev = q("SELECT kind, COUNT(*) c, ROUND(SUM(delta_valence),6) sv, ROUND(SUM(delta_arousal),6) sa FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind", ...T);
const arb = q("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%'", ...T);
console.log(JSON.stringify({ ledCount, led, gateCount, ledAll, hitText, ms, ss, ev, arb }, null, 1));
db.close();
