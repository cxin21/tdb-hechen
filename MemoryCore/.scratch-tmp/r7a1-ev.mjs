import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows = db.prepare(`SELECT item_id, layer, evidence_json, days_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?`).all(...T);
const byPrefix = new Map();
const ids = [];
for (const r of rows) {
  let ev=[]; try { ev = JSON.parse(r.evidence_json||'[]'); } catch { continue; }
  if (!Array.isArray(ev)) continue;
  for (const e of ev) {
    const id = typeof e === 'string' ? e : (e && (e.episodeId || e.eventId || e.id));
    if (!id) continue;
    ids.push({ id, item: r.item_id, layer: r.layer });
    const p = String(id).split('-')[0].slice(0,10);
    byPrefix.set(p, (byPrefix.get(p)||0)+1);
  }
}
console.log('PREFIXES', JSON.stringify([...byPrefix.entries()].sort((a,b)=>b[1]-a[1])));
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul%'").all().map(r=>r.name);
// find which columns across soul tables hold ids
const map = new Map();
for (const t of tables) {
  const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c=>c.name).filter(c=>/id$/i.test(c));
  for (const c of cols) { try { map.set(t+'.'+c, db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n); } catch {} }
}
const sample = ids.slice(0, 400);
const resolveCount = {};
for (const t of tables) {
  const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c=>c.name).filter(c=>/id$/i.test(c));
  for (const c of cols) {
    let hit = 0;
    for (const s of sample) {
      try { if (db.prepare(`SELECT 1 FROM "${t}" WHERE "${c}"=? LIMIT 1`).get(s.id)) hit++; } catch {}
    }
    if (hit > 0) resolveCount[t+'.'+c] = hit;
  }
}
console.log('RESOLVE(of first 400 ids)', JSON.stringify(resolveCount));
// sample a missing id detail
const miss = ids.filter(x=>x.id.startsWith('msg-')).slice(0,3);
console.log('MSG_SAMPLES', JSON.stringify(miss));
const epSample = db.prepare(`SELECT episode_id, at, substr(summary,1,80) s FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 5`).all(...T);
console.log('EPISODES', JSON.stringify(epSample));
console.log('EPISODE_COL_NAMES', JSON.stringify(db.prepare("PRAGMA table_info(soul_episodes)").all().map(c=>c.name)));
db.close();
