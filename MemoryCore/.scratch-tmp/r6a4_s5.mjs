
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const out={};
const rows = q('SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 2', T, A);
for (const r of rows) {
  const p = JSON.parse(r.payload_json);
  out['v'+r.version] = {
    ts: r.ts,
    metaKeys: Object.keys(p.meta||{}),
    meta: p.meta,
    provenance: p.provenance,
    traits: p.traits, traitLabels: p.traitLabels,
    blocks: (p.blocks||[]).map(b=>({title:b.title, chars: (b.text||'').length, src:(b.sources||b.provenance||null)})),
    identity: (p.identity||'').slice(0,200),
    anchor: p.anchor,
  };
}
out.episodesRecent = q("SELECT id, ts, substr(CAST(summary AS TEXT),1,60) s FROM soul_episodes WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 5", T, A);
out.personaRow = q("SELECT * FROM soul_persona WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 1", T, A);
out.workingState = q("SELECT * FROM soul_working_state WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 1", T, A);
out.l0Last = q("SELECT record_id, role, substr(message_text,1,50) m, timestamp FROM l0_conversations WHERE team_id=? AND agent_id=? ORDER BY timestamp DESC LIMIT 5", T, A);
const il = fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
out.eventNames = [...new Set(il.map(o=>o.event))];
out.turnAppendSample = il.filter(o=>o.event==='turn-append').slice(-4);
out.lastVolatile = il.filter(o=>String(o.event).includes('volatile')||o.personaChars!==undefined).slice(-4);
console.log(JSON.stringify(out).slice(0, 12000));
