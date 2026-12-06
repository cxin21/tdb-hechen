const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => { try { return db.prepare(s).all(...a); } catch (e) { return [{ err: String(e.message) }]; } };
const out = {};
out.life = q("select field, statement, confidence from soul_agent_life where status='active' order by field limit 40");
out.personaCount = q("select layer, state, count(*) c from soul_persona where valid_to is null group by 1,2");
out.trait = q("select agent_id, state, updated_at from soul_trait_state limit 3");
db.close();
console.log(JSON.stringify(out, null, 1));
