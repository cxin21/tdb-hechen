
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', A='agt-2m7buribzz';
const vers = q('SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? AND version BETWEEN 1248 AND 1258 ORDER BY version ASC', T, A);
const out = { snapshots: [] };
let prev = null;
for (const r of vers) {
  const p = JSON.parse(r.payload_json);
  const items = p.provenance?.items || [];
  const ids = new Set();
  for (const it of items) for (const id of (it.evidenceIds||[])) ids.add(id);
  const newIds = prev ? [...ids].filter(x=>!prev.has(x)) : [];
  const blocks = (p.blocks||[]).map(b=>b.title+':'+(b.text||'').length+':'+require_hash(b.text||''));
  function require_hash(s){let h=0;for(let i=0;i<s.length;i++){h=(h*31+s.charCodeAt(i))|0}return (h>>>0).toString(16)}
  out.snapshots.push({ v:r.version, ts:r.ts, chars:p.chars, evidenceTotal:ids.size, newEvidenceCount:newIds.length, newEvidenceSample:newIds.slice(0,6), blocksChanged: prev ? blocks.filter(b=>!prev.blocks.includes(b)).length : null, blocks });
  prev = { ids, blocks };
}
out.moodStateNow = q('SELECT label, valence, arousal, updated_at, decay_pending_valence, decay_pending_since FROM soul_mood_state WHERE team_id=? AND agent_id=?', T, A);
out.moodEventsAfter0840 = q("SELECT id, at, kind, label FROM soul_mood_events WHERE team_id=? AND agent_id=? AND at > '2026-11-20T08:00:00Z' ORDER BY at DESC", T, A);
console.log(JSON.stringify(out).slice(0, 7000));
