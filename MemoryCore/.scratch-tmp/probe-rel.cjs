const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r36-db2.db', { readOnly: true });
console.log(JSON.stringify(db.prepare("select subj_key, pred, obj_key, obj_name, status, valid_to from soul_person_relation").all(), null, 1));
console.log(JSON.stringify(db.prepare("select person_key, display_name from soul_person").all(), null, 1));
