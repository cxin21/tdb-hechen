import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (sql, ...a) => db.prepare(sql).all(...a);
const card = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/.scratch-tmp/a1/card1.json','utf8')).data;
console.log('=== card meta ===');
console.log('version',card.version,'hash',card.hash.slice(0,16),'textHash',card.textHash.slice(0,16),'chars',card.chars,'dirty',card.dirty,'seeded',card.seeded);
console.log('=== block sources/chars ===');
for (const b of card.blocks) console.log(b.id+' | '+b.title+' | src='+b.source+' | chars='+b.chars+' | ev='+b.evidenceIds.length+' | warn='+b.warnings.length);
// sentence duplication within full text
const text = card.text;
const body = text.split('\n').map(s=>s.trim()).filter(s=>s.length>=12);
const seen = new Map(); const dups = [];
for (const s of body) { if (seen.has(s)) dups.push(s); else seen.set(s,1); }
console.log('=== duplicate lines (>=12 chars) in card text: '+dups.length+' ===');
for (const d of dups.slice(0,8)) console.log('DUP: '+d.slice(0,80));
console.log('=== block text is substring of full text? ===');
for (const b of card.blocks) { const ref = card.identity && b.id==='firstLook' ? null : null; }
for (const b of card.blocks) console.log(b.id+' inFullText='+text.includes((b.text||'').slice(0,40)));
console.log('=== snapshots around restart (10:20-10:35Z) ===');
const snaps = q('SELECT id, ts, content_hash, version, trigger, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 8', ...T);
for (const s of snaps) console.log(s.id+' | '+s.ts+' | v'+s.version+' | '+s.content_hash.slice(0,16)+' | '+s.trigger+' | len='+s.payload_json.length);
// provenance drift items for latest snapshot
const latest = JSON.parse(snaps[0].payload_json);
const keys = Object.keys(latest);
console.log('=== latest payload keys ===');
console.log(keys.join(','));
const prov = latest.provenance;
if (prov && prov.items) {
  const driftItems = prov.items.filter(x => x && (x.lastDrift || x.drift));
  console.log('provenance.items total='+prov.items.length+' withDrift='+driftItems.length);
  for (const d of driftItems.slice(0,12)) console.log('  '+JSON.stringify(d).slice(0,320));
} else console.log('no provenance.items');