
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s, ...p) => { try { return db.prepare(s).all(...p); } catch (e) { return [{ err: String(e.message) }]; } };
const A = 'agt-2m7buribzz';
const out = {};
out.agents = q("select agent_id, count(*) n from soul_persona group by agent_id");
out.layers = q("select layer, state, count(*) n, sum(weight) w from soul_persona where agent_id=? group by layer, state order by layer, state", A);
out.trait = q("select * from soul_trait_state where agent_id=?", A);
out.state = q("select * from soul_state where agent_id=?", A);
console.log(JSON.stringify(out,null,1));

