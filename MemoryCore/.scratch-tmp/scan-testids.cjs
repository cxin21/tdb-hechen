const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
const out=[];
for (const t of tables) {
  let cols=[];
  try { cols = db.prepare('PRAGMA table_info('+t+')').all().map(c=>c.name); } catch { continue; }
  const idCols = cols.filter(c=>/^(team_id|user_id|agent_id|session_key|user_key|team_key|agent_key)$/.test(c));
  if (!idCols.length) continue;
  const where = idCols.map(c=>`${c} LIKE 'test-%' OR ${c} LIKE '%-test' OR ${c} LIKE '%-key'`).join(' OR ');
  try {
    const n = db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE ${where}`).get().c;
    if (n>0) out.push([t,n,idCols.join('/')]);
  } catch {}
}
console.log('tables with test identities:', out.length);
out.sort((a,b)=>b[1]-a[1]).slice(0,15).forEach(r=>console.log(r.join(' | ')));
db.close();