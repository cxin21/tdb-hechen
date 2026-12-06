import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import crypto from 'node:crypto';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (sql, ...a) => db.prepare(sql).all(...a);
const snaps = q('SELECT id, ts, content_hash, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 10', ...T).reverse();
console.log('=== consecutive snapshot: text identical? version bump? ===');
let prev=null;
for (const s of snaps) {
  const p = JSON.parse(s.payload_json);
  const th = crypto.createHash('sha256').update(p.text||'').digest('hex').slice(0,12);
  if (prev) {
    const pt = prev.p.text||'';
    console.log(s.ts+' v'+s.version+' vs prev v'+prev.version+' | textSame='+(pt===p.text)+' | textHash='+th+(pt===p.text?'':' prevHash='+crypto.createHash('sha256').update(pt).digest('hex').slice(0,12))+' | payloadSame='+(prev.s.payload_json===s.payload_json));
    if (pt!==p.text) {
      const a=new Set(pt.split('\n')), b=new Set((p.text||'').split('\n'));
      const added=[...b].filter(x=>!a.has(x)); const removed=[...a].filter(x=>!b.has(x));
      console.log('   +'+added.length+' -'+removed.length);
      for (const x of added.slice(0,4)) console.log('   ADD: '+x.slice(0,90));
      for (const x of removed.slice(0,4)) console.log('   DEL: '+x.slice(0,90));
    }
  }
  prev={s,p};
}
console.log('=== admit timeline identity/values/self (last 6 days) ===');
for (const r of q("SELECT substr(at,1,10) d, layer, action, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('admit','update') AND layer IN ('identity','values','self','voice','human','boundary','narrative') AND at >= '2026-11-15' GROUP BY 1,2,3 ORDER BY d DESC, c DESC", ...T)) console.log(r.d+' | '+r.layer+' | '+r.action+' | '+r.c);
console.log('=== drift_hold_declared ledger rows ===');
console.log(JSON.stringify(q("SELECT COUNT(*) c, MIN(at) mn, MAX(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates_json LIKE '%drift_hold_declared%'", ...T)));
console.log('=== ledger drift rows since 2026-11-19 by layer ===');
for (const r of q("SELECT substr(at,1,10) d, layer, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' AND at>='2026-11-19' GROUP BY 1,2 ORDER BY d DESC", ...T)) console.log(r.d+' | '+r.layer+' | '+r.c);