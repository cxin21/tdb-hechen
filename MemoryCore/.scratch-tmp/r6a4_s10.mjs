
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', A='agt-2m7buribzz';
const vers = q('SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? AND version BETWEEN 1248 AND 1258 ORDER BY version ASC', T, A);
const hash = s => { let h=0; for (let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))|0; return (h>>>0).toString(16); };
const out = { snapshots: [] };
let prev = null;
for (const r of vers) {
  const p = JSON.parse(r.payload_json);
  const ids = new Set();
  for (const it of (p.provenance?.items||[])) for (const id of (it.evidenceIds||[])) ids.add(id);
  const blocks = (p.blocks||[]).map(b=>b.title+':'+(b.text||'').length+':'+hash(b.text||''));
  const newIds = prev ? [...ids].filter(x=>!prev.ids.has(x)) : [];
  out.snapshots.push({ v:r.version, ts:r.ts, chars:p.chars, evTotal:ids.size, newEv:newIds.length, newEvSample:newIds.slice(0,5), changedBlocks: prev ? blocks.filter(b=>!prev.blocks.includes(b)) : [], moodText:(p.blocks||[]).filter(b=>['现在','此刻'].includes(b.title)).map(b=>(b.text||'').slice(0,80)) });
  prev = { ids, blocks };
}
console.log(JSON.stringify(out).slice(0, 6500));
