const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log("tables:", JSON.stringify(q("select name from sqlite_master where type='table' and name like 'l0%'")));
console.log("l0 count:", q("select count(*) c from l0_conversations")[0]?.c);
const hit = q("select record_id, session_id, role, substr(message_text,1,60) t, recorded_at from l0_conversations where message_text like '%赵宁说得对%'");
console.log("hit:", JSON.stringify(hit));
console.log("ledger entry sample:", JSON.stringify(q("select entry_id, item_id, action, at from soul_ledger where item_id='relationship:hx-23a8c9102e90' limit 3")));
