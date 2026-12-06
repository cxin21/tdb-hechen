import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const bindings = JSON.parse(readFileSync('C:/Users/Administrator/.dsh/agemem/session-identity.json','utf8')).sessions;
const rows = db.prepare("select session_id, count(*) n, max(recorded_at) mx from l0_conversations group by session_id").all();
const bySession = new Map(rows.map(r => [r.session_id, r]));
const entries = Object.entries(bindings).sort((a,b)=>b[1].at-a[1].at).slice(0, 14);
for (const [id, b] of entries) {
  const l0 = bySession.get(id);
  console.log([
    new Date(b.at).toISOString().slice(0,19),
    id.slice(0,20),
    String(b.source).padEnd(14),
    (b.teamId||'-').slice(0,14),
    (b.agentId||'-'),
    l0 ? 'L0='+l0.n+'@'+l0.mx : 'L0=none'
  ].join(' | '));
}
