
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const out = {};
out.traitState = q('SELECT * FROM soul_trait_state WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 8', T, A);
out.traitLabel = q('SELECT * FROM soul_trait_label WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 6', T, A);
out.moodState = q('SELECT * FROM soul_mood_state WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 6', T, A);
out.personState = q('SELECT * FROM soul_person_state WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 4', T, A);
out.tablesOfInterest = q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%turn%' OR name LIKE '%inject%' OR name LIKE '%card%')");
// parent_hash chain on snapshots
const chain = q('SELECT ts, version, substr(content_hash,1,10) h, substr(parent_hash,1,10) ph, length(payload_json) len FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 12', T, A);
out.chain = chain;
// does payload contain mood/turn markers
const last = q('SELECT payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1', T, A)[0];
if (last && last.payload_json) {
  const p = JSON.parse(last.payload_json);
  out.payloadTopKeys = Object.keys(p);
  out.payloadShape = JSON.stringify(p).length;
}
// ledger junk signature origin
const lines = fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const junk = ['你改这个干什么','已经做完','我的设定','我的特质是'];
out.junkRows = junk.map(sig => ({ sig, rows: lines.filter(o=>(o.signatures||[]).includes(sig)).map(o=>({ts:o.ts, v:o.version, team:o.teamId||'default', agent:o.agentId||'default', chars:o.chars, sigs:o.signatures, h:(o.textHash||'').slice(0,8)})).slice(-6) }));
// turn-append events vs snapshot timestamps
const ilines = fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const since = Date.now()-6*3600*1000;
out.turnAppend = ilines.filter(o=>o.event==='turn-append' && Date.parse(o.ts)>=since).map(o=>({ts:o.ts, hash:(o.hash||'').slice(0,8), stateHash:(o.stateHash||'').slice(0,8), session:(o.sessionId||'').slice(0,20), chars:o.chars}));
out.volatileRows = ilines.filter(o=>o.event==='volatile-injected'||o.event==='volatile'||String(o.event||'').includes('volatile')).slice(-6);
out.eventNames = [...new Set(ilines.map(o=>o.event))];
await import('node:fs').then(()=>{});
console.log(JSON.stringify(out, null, 1));
