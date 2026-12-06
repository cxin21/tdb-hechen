const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => { try { return db.prepare(s).all(...a); } catch (e) { return [{ err: String(e.message) }]; } };
console.log("soul_trait_state cols:", JSON.stringify(q("pragma table_info(soul_trait_state)").map(r=>r.name)));
console.log("trait rows:", JSON.stringify(q("select * from soul_trait_state limit 2")).slice(0,900));
console.log("meta cols:", JSON.stringify(q("pragma table_info(meta_agent_persona)").map(r=>r.name)));
const m = q("select * from meta_agent_persona limit 1");
if (m[0]) { const o={}; for (const k of Object.keys(m[0])) { const v=m[0][k]; if (typeof v==="string" && v.length<700) o[k]=v; } console.log("meta row:", JSON.stringify(o,null,1)); }
db.close();
