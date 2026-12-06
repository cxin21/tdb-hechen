
import fs from 'node:fs';
const dir = 'D:/TDB/data/logs/recall';
const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
console.log('journal files:', JSON.stringify(files));
const target = files.find(f => f.includes('team-2k12lgb650') && f.includes('agt-2m7buribzz'));
console.log('target:', target);
if (target) {
  const rows = fs.readFileSync(dir + '/' + target, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  console.log('rows', rows.length);
  const kinds = {};
  for (const r of rows) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
  console.log('kinds', JSON.stringify(kinds));
  const inj = rows.filter(r => r.kind === 'injection');
  console.log('injection rows', inj.length);
  // structure of one injection row
  const sample = inj[inj.length - 1];
  if (sample) console.log('sample keys', JSON.stringify(Object.keys(sample)), '\ncard:', JSON.stringify(sample.card), '\nvolatile:', JSON.stringify(sample.volatile), '\nturnChars:', JSON.stringify(sample.turnChars ?? sample.turns), '\nsessionInit:', JSON.stringify(sample.sessionInit), '\nsessionKey:', sample.sessionKey);
  // per-session: last volatile chars, recall turnChars
  const byS = new Map();
  for (const r of inj) {
    const k = r.sessionKey || '(none)';
    if (!byS.has(k)) byS.set(k, []);
    byS.get(k).push(r);
  }
  console.log('sessions', byS.size);
  for (const [k, arr] of byS) {
    const volatiles = arr.map(r => r.volatile).filter(Boolean);
    const last = volatiles[volatiles.length - 1];
    const turnChars = arr.map(r => r.turnChars?.chars ?? r.turnChars ?? null).filter(v => v != null);
    const cards = arr.filter(r => r.card && r.card.hash);
    console.log(JSON.stringify({ session: k.slice(0, 40), rows: arr.length, lastVolatile: last && { chars: last.chars, hash: String(last.hash).slice(0, 10) }, turnChars, cardRows: cards.map(r => ({ chars: r.card.chars, hash: String(r.card.hash).slice(0, 12) })) }));
  }
}
// plugin log card-bound rows: all keys
const pl = 'D:/TDB/data/logs/persona-injection.jsonl';
const prs = fs.readFileSync(pl, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const bound = prs.filter(r => r.event === 'card-bound');
console.log('plugin card-bound rows', bound.length);
if (bound.length) console.log('bound keys', JSON.stringify(Object.keys(bound[bound.length - 1])), JSON.stringify(bound[bound.length - 1]).slice(0, 700));
const turn = prs.filter(r => r.event === 'turn-append');
if (turn.length) console.log('turn keys', JSON.stringify(Object.keys(turn[turn.length - 1])));
