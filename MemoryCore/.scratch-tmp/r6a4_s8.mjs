
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', A='agt-2m7buribzz';
const out={};
out.moodCols = q("SELECT name FROM pragma_table_info('soul_mood_events')").map(c=>c.name);
out.moodEvents = q("SELECT * FROM soul_mood_events WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 8", T, A);
out.moodCount = q("SELECT COUNT(*) n FROM soul_mood_events WHERE team_id=? AND agent_id=?", T, A);
out.traitLabelCounts = q("SELECT status, COUNT(*) n FROM soul_trait_label WHERE tenant_id=? GROUP BY 1", T);
out.traitLabelRecent = q("SELECT label, status, evidence, first_seen, last_seen FROM soul_trait_label WHERE tenant_id=? ORDER BY last_seen DESC LIMIT 5", T);
const r = q('SELECT payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1', T, A)[0];
const p = JSON.parse(r.payload_json);
out.traits = p.traits; out.traitLabels = p.traitLabels;
console.log(JSON.stringify(out, null, 1).slice(0, 8000));
