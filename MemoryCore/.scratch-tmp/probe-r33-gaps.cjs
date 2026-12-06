
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r33-db2.db", { readOnly: true });
const q = (s, ...a) => { try { return db.prepare(s).all(...a); } catch (e) { return [{ err: String(e.message).slice(0,80) }]; } };
console.log("promises:", JSON.stringify(q("select status, count(*) c from soul_promises group by status")));
console.log("promiseRows:", JSON.stringify(q("select promise_id, content, status, source, ref_key, created_at from soul_promises limit 8")));
console.log("relations:", JSON.stringify(q("select rel_id, subj_key, pred, obj_key, status, valid_from, valid_to, tense from soul_person_relation")));
console.log("relLayer:", JSON.stringify(q("select text, state from soul_persona where layer='relationship'")));
console.log("humanLayers:", JSON.stringify(q("select layer, count(*) c from soul_persona group by layer")));
console.log("humanMeta:", JSON.stringify(q("select item_id, substr(meta_json,1,160) m from soul_persona where layer='human'")));
