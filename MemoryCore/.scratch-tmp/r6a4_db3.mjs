
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const now = Date.now(); const since = now - 6*3600*1000;
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const conv = q("SELECT team_id,user_id,agent_id,COUNT(*) n,MIN(timestamp) mn,MAX(timestamp) mx FROM l0_conversations WHERE role='assistant' AND timestamp>=? GROUP BY 1,2,3", since);
const prodConv = q("SELECT COUNT(*) n FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND team_id=? AND user_id=? AND agent_id=?", since, T,U,A);
const banned = q("SELECT COUNT(*) n FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND (message_text LIKE '%我的设定%' OR message_text LIKE '%我的特质是%')", since);
const sig = {};
for (const s of ['说一声','等你拍板','要不要我','已经做完','我的设定','我的特质是']) {
  sig[s] = q("SELECT COUNT(*) n FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND message_text LIKE ?", since, '%'+s+'%')[0].n;
}
const snap = q("SELECT team_id, agent_id, COUNT(*) n, MIN(version) mn, MAX(version) mx, MAX(ts) last FROM soul_snapshots GROUP BY 1,2");
const snapProd = q("SELECT ts, version, substr(content_hash,1,10) h, \"trigger\", reason_detail, length(payload_json) len FROM soul_snapshots WHERE team_id=? AND agent_id=? ORDER BY ts DESC LIMIT 8", T,A);
const snapDistinct = q("SELECT version, substr(content_hash,1,10) h, COUNT(*) n, MIN(ts) mn, MAX(ts) mx FROM soul_snapshots WHERE team_id=? AND agent_id=? GROUP BY 1,2 ORDER BY mn DESC LIMIT 8", T,A);

// ledger
const lines = fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split('\n').filter(Boolean);
const rows = lines.map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean).filter(o=>Date.parse(o.ts)>=since);
const union = {}; const verZero = [];
for (const o of rows) {
  const t = (o.teamId||'default')+'/'+(o.agentId||'default');
  union[t] = union[t]||new Set();
  for (const s of (o.signatures||[])) union[t].add(s);
  if ((o.teamId||'default')===T && (o.version===0)) verZero.push({ts:o.ts, h:o.textHash.slice(0,10), chars:o.chars, sig:o.signatures, agent:o.agentId});
}
const unions = {}; for (const [k,v] of Object.entries(union)) unions[k]=[...v];
console.log(JSON.stringify({ since:new Date(since).toISOString(), conv, prodConv, banned, sig, snap, snapProd, snapDistinct,
  unions, verZeroCount: verZero.length, verZeroSample: verZero.slice(0,4) }, null, 1));
