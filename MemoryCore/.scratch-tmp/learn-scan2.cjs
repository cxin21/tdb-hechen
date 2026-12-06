
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const byTenant = db.prepare("SELECT tenant_id, status, COUNT(*) c, MIN(first_seen) mn, MAX(last_seen) mx FROM soul_trait_label GROUP BY tenant_id, status ORDER BY tenant_id").all();
console.log('LABEL ' + JSON.stringify(byTenant));
const main = db.prepare("SELECT label,status,evidence,first_seen,last_seen FROM soul_trait_label WHERE tenant_id='team-2k12lgb650' ORDER BY first_seen").all();
console.log('MAIN_LABELS ' + JSON.stringify(main));
const s = db.prepare("SELECT date(created_at_ms/1000,'unixepoch') d, COUNT(*) c FROM skills GROUP BY d ORDER BY d DESC LIMIT 14").all();
console.log('SKILLS_BY_DAY ' + JSON.stringify(s));
const st = db.prepare("SELECT status, COUNT(*) c FROM skills GROUP BY status").all();
console.log('SKILLS_STATUS ' + JSON.stringify(st));
db.close();
