import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (s,...a)=>db.prepare(s).all(...a);
const out = {};
out.personaByDay = q(`SELECT substr(created_at,1,10) d, layer, COUNT(*) n FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY d, layer ORDER BY d DESC, layer`, ...T).slice(0,40);
out.ledgerByDay = q(`SELECT substr(at,1,10) d, action, layer, COUNT(*) n FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND at >= '2026-11-18' GROUP BY d, action, layer ORDER BY d DESC, n DESC`, ...T);
out.recentAdmits = q(`SELECT at, layer, item_id, substr(reason,1,40) r FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' AND at >= '2026-11-19' ORDER BY at DESC LIMIT 20`, ...T);
out.recentUpdates = q(`SELECT at, layer, item_id, substr(reason,1,50) r FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('update','freeze','degrade','revive') AND at >= '2026-11-19' ORDER BY at DESC LIMIT 25`, ...T);
// evidence resolvability: do self/relationship evidence ids exist as episodes?
const rows = q(`SELECT item_id, layer, evidence_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?`, ...T);
let checked=0, idsTotal=0, idsMissing=0; const missSamples=[];
for (const r of rows) {
  let ev=[]; try { ev = JSON.parse(r.evidence_json||'[]'); } catch { continue; }
  if (!Array.isArray(ev) || ev.length===0) continue;
  checked++;
  const ids = ev.map(e=>typeof e==='string'?e:(e&&(e.episodeId||e.id))).filter(Boolean);
  for (const id of ids) {
    idsTotal++;
    const hit = db.prepare(`SELECT 1 FROM soul_episodes WHERE episode_id=?`).get(id)
      || db.prepare(`SELECT 1 FROM soul_events WHERE event_id=?`).get(id);
    if (!hit) { idsMissing++; if (missSamples.length<6) missSamples.push(r.item_id+' -> '+id); }
  }
}
out.evidence = { rowsWithEvidence: checked, idsTotal, idsMissing, missSamples };
console.log(JSON.stringify(out, null, 1));
db.close();
