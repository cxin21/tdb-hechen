import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (sql, ...a) => db.prepare(sql).all(...a);
const card = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/.scratch-tmp/a1/card1.json','utf8')).data;
const rows = q('SELECT layer,item_id,text,state,valid_from,valid_to,weight,confidence,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?', ...T);
const norm = s => s.replace(/\s+/g,'');
console.log('=== card body lines -> persona row (by prefix match) ===');
let n=0, expiredHits=0;
for (const raw of card.text.split('\n')) {
  const t=raw.trim(); if (t.length<10 || t.startsWith('[') || t.startsWith('·') || t.startsWith('（')) continue;
  const hit = rows.find(r => norm(r.text).startsWith(norm(t).slice(0,24))) || rows.find(r => norm(t).includes(norm(r.text).slice(0,24)));
  n++;
  if (!hit) { console.log('NOMATCH | '+t.slice(0,48)); continue; }
  const exp = hit.valid_to!==null && hit.valid_to!==''; if (exp) expiredHits++;
  console.log((exp?'EXPIRED':'ok     ')+' | '+hit.layer+'/'+hit.state+' | w='+hit.weight+' | '+t.slice(0,44)+' | vto='+String(hit.valid_to).slice(0,10));
}
console.log('lines='+n+' expiredHits='+expiredHits);
console.log('=== self drift loop: before/after meta anchorKey ===');
for (const r of q("SELECT at, action, before_hash, after_hash, substr(before_json,1,0) x, before_json, after_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action IN ('drift','update','rollback') ORDER BY at DESC LIMIT 6", ...T)) {
  let bm='', am='';
  try { const b=JSON.parse(r.before_json||'{}'); bm=(b.meta&&b.meta.lastDrift&&b.meta.lastDrift.anchorKey)||'none'; } catch(e){bm='parse-err';}
  try { const a=JSON.parse(r.after_json||'{}'); am=(a.meta&&a.meta.lastDrift&&a.meta.lastDrift.anchorKey)||'none'; } catch(e){am='parse-err';}
  console.log(r.at+' | '+r.action+' | anchorKey '+String(bm).slice(0,10)+' -> '+String(am).slice(0,10)+' | state '+(JSON.parse(r.before_json||'{}').state)+' -> '+(JSON.parse(r.after_json||'{}').state));
}
console.log('=== current meta of that item ===');
for (const r of q("SELECT meta_json, drift_json, state FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513'", ...T)) console.log(String(r.meta_json).slice(0,600), '| drift', r.drift_json, '|', r.state);
console.log('=== identity admits by day ===');
for (const r of q("SELECT substr(at,1,10) d, action, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND at>='2026-11-14' GROUP BY 1,2 ORDER BY d DESC", ...T)) console.log(r.d+' | '+r.action+' | '+r.c);
console.log('=== identity update rows sample (11-20) ===');
for (const r of q("SELECT at, item_id, reason, gates_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update' AND substr(at,1,10)='2026-11-20' ORDER BY at DESC LIMIT 4", ...T)) console.log(r.at+' | '+r.item_id+' | '+String(r.reason).slice(0,80)+' | '+String(r.gates_json).slice(0,60));