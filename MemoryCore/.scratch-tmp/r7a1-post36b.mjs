import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows = db.prepare(`SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 10`).all(...T);
for (const r of rows) {
  let p = null; try { p = JSON.parse(r.payload_json); } catch {}
  if (!p) { console.log(r.id, r.ts, 'v'+r.version, 'PARSE_FAIL'); continue; }
  const blocks = (p.blocks||[]).map(b => (b.title||'?')+':'+(b.chars||0)+'/'+((b.evidenceIds||[]).length)).join(' ');
  console.log(r.id, r.ts, 'v'+r.version, 'len='+(p.text||'').length, '|', blocks);
}
db.close();
