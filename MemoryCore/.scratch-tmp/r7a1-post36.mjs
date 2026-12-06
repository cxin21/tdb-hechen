import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows = db.prepare(`SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 8`).all(...T);
const out = [];
for (const r of rows) {
  let p = null; try { p = JSON.parse(r.payload_json); } catch {}
  if (!p) { out.push({ id: r.id, ts: r.ts, version: r.version, parse: 'fail' }); continue; }
  const blocks = (p.blocks||[]).map(b => ({ t: b.title, src: b.source, chars: b.chars, ev: (b.evidenceIds||[]).length }));
  out.push({ id: r.id, ts: r.ts, version: r.version, hash: (p.hash||'').slice(0,12), textLen: (p.text||'').length, blocks,
    rel: typeof p.text === 'string' ? (p.text.match(/## 你和我[\s\S]*?(?=\n## |$)/)||[''])[0].slice(0,400) : null });
}
console.log(JSON.stringify(out, null, 1));
db.close();
