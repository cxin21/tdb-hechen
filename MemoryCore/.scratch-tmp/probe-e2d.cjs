const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const rows = db.prepare("SELECT item_id, layer, state, last_evidence_at, valid_to, merged_into, weight FROM soul_persona").all();
const vt = rows.filter(r => String(r.valid_to||'') !== '');
const mg = rows.filter(r => r.state === 'merged');
const fz = rows.filter(r => r.state === 'frozen');
const deg = rows.filter(r => r.state === 'degraded');
const act = rows.filter(r => r.state === 'active');
console.log('rows', rows.length, 'validTo', vt.length, 'merged', mg.length, 'frozen', fz.length, 'degraded', deg.length, 'active', act.length);
console.log('merged all have merged_into:', mg.every(r => String(r.merged_into||'') !== ''), mg.filter(r=>String(r.merged_into||'')==='').length);
console.log('degraded with validTo', deg.filter(r=>String(r.valid_to||'')!=='').length);
console.log('active with validTo', act.filter(r=>String(r.valid_to||'')!=='').length);
// age of slid-out active rows without valid_to
const end = Date.parse('2026-11-08T23:59:59.000Z');
const old = act.filter(r => String(r.valid_to||'')==='');
const ages = old.map(r => Math.floor((end - Date.parse(String(r.last_evidence_at)))/86400000));
console.log('active w/o validTo ages(d):', JSON.stringify(ages.slice(0,20)), 'max', Math.max(...ages));
db.close();