const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log("by text:", JSON.stringify(q("select item_id, layer, state, valid_from, valid_to from soul_persona where text like '%赵宁说得对%'")));
console.log("rel persona:", JSON.stringify(q("select item_id, state, substr(text,1,24) t from soul_persona where layer='relationship'")));
const id = "relationship:hx-23a8c9102e90";
console.log("all ledger for id:", JSON.stringify(q("select at, action from soul_ledger where item_id = ? order by at", id).slice(0,8)));
console.log("ledger rows with this before itemId but different item_id:", JSON.stringify(q("select item_id, action, at from soul_ledger where before_json like ? limit 5", "%hx-23a8c9102e90%")));
