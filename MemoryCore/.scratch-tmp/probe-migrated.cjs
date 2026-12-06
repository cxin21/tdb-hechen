const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const t = { teamId: 'team-2k12lgb650', userId: 'usr-2m7b1144d9', agentId: 'agt-2m7buribzz' };
const row = db.prepare('SELECT version, ts, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY version DESC LIMIT 1').get(t.teamId, t.userId, t.agentId);
if (!row) { console.log('no snapshot'); process.exit(0); }
const p = JSON.parse(row.payload_json);
console.log('version', row.version, 'ts', row.ts, 'kind', p.kind);
const items = (p.provenance && p.provenance.items) || [];
console.log('provenance items', items.length);
let withMigrated = 0, total = 0;
for (const it of items) { const d = it.drift; if (d) { total++; if (typeof d.migrated === 'boolean') withMigrated++; } }
console.log('drift blocks', total, 'with migrated flag', withMigrated);
console.log(JSON.stringify(items.slice(0, 4), null, 1).slice(0, 1200));
db.close();