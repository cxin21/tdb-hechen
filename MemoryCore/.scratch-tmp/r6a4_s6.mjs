
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', A='agt-2m7buribzz';
const out={};
const cols = q("SELECT name FROM pragma_table_info('soul_trait_label')");
out.traitLabelCols = cols.map(c=>c.name);
out.traitLabel = q('SELECT * FROM soul_trait_label ORDER BY rowid DESC LIMIT 10');
const r = q('SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1', T, A)[0];
if (r && r.payload_json) {
  const p = JSON.parse(r.payload_json);
  out.meta = p.meta;
  out.provenance = p.provenance;
  out.traits = p.traits;
  out.traitLabels = p.traitLabels;
  out.blocks = (p.blocks||[]).map(b=>({title:b.title, chars:(b.text||'').length}));
  out.identityHead = (p.identity||'').slice(0,160);
  out.anchor = p.anchor;
}
out.moodEventsRecent = q("SELECT * FROM soul_mood_events WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 6", T, A);
out.stateRow = q('SELECT * FROM soul_state WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 2', T, A);
console.log(JSON.stringify(out, null, 1).slice(0, 9000));
