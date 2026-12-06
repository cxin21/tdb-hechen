import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (sql, ...a) => db.prepare(sql).all(...a);
const card = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/.scratch-tmp/a1/card1.json','utf8')).data;
const rows = q('SELECT layer,item_id,text,state,valid_from,valid_to,weight,confidence,epistemic,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?', ...T);
const byText = new Map(); for (const r of rows) { (byText.get(r.text)||byText.set(r.text,[]).get(r.text)).push(r); }
console.log('=== card lines -> persona row validity ===');
for (const b of card.blocks) {
  if (b.id==='firstLook'||b.id==='now') continue;
  for (const line of (b.text||'').split('\n')) {
    const t=line.trim(); if (t.length<8) continue;
    const hit = rows.find(r => r.text===t) || rows.find(r => r.text.includes(t.slice(0,20)) || t.includes(r.text.slice(0,20)));
    if (!hit) { console.log(b.id+' | NOMATCH | '+t.slice(0,50)); continue; }
    const expired = hit.valid_to!==null && hit.valid_to!=='';
    const future = hit.valid_from > '2026-11-20T10:40';
    console.log(b.id+' | '+hit.layer+' | '+hit.state+' | expired='+expired+' future='+future+' | w='+hit.weight+' conf='+hit.confidence+' | '+t.slice(0,42)+' | valid='+hit.valid_from+'..'+String(hit.valid_to).slice(0,19));
  }
}
console.log('=== relationship churn row detail (one item, 11-18) ===');
for (const r of q("SELECT at, action, before_hash, after_hash, evidence_json, gates_json, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='relationship:hx-fccffbc40095' AND substr(at,1,10)='2026-11-18' ORDER BY at LIMIT 8", ...T)) console.log(r.at+' | '+r.action+' | '+String(r.before_hash).slice(0,10)+'->'+String(r.after_hash).slice(0,10)+' | ev='+String(r.evidence_json).slice(0,90)+' | '+String(r.reason).slice(0,60));
console.log('=== distinct before_hash count for that item on 11-18 ===');
console.log(JSON.stringify(q("SELECT action, COUNT(*) c, COUNT(DISTINCT before_hash) bh, COUNT(DISTINCT after_hash) ah, COUNT(DISTINCT evidence_json) ev FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='relationship:hx-fccffbc40095' AND substr(at,1,10)='2026-11-18' GROUP BY 1", ...T)));
console.log('=== drift/rollback rows after 2026-11-19T13:00 ===');
for (const r of q("SELECT at, layer, action, item_id FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('drift','rollback') AND at>'2026-11-19T13:00:00' ORDER BY at DESC LIMIT 15", ...T)) console.log(r.at+' | '+r.layer+' | '+r.action+' | '+r.item_id);