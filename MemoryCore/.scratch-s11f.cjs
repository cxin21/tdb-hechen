const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log("any mention:", q("select count(*) c from soul_persona where item_id like '%23a8c9102e90%' or text like '%赵宁说得对%' or aliases_json like '%23a8c9102e90%'")[0].c);
console.log("valid_to not null:", q("select count(*) c from soul_persona where valid_to is not null")[0].c);
console.log("total:", q("select count(*) c from soul_persona")[0].c);
console.log("merged:", JSON.stringify(q("select item_id, merged_into from soul_persona where state='merged'")));
console.log("hx ids:", JSON.stringify(q("select item_id, state from soul_persona where item_id like 'relationship:hx-%'")));
console.log("ledger hx ids:", JSON.stringify(q("select distinct item_id from soul_ledger where item_id like 'relationship:hx-%'")));
