
const {DatabaseSync}=require("node:sqlite");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const q=(s)=>db.prepare(s).all();
console.log("gates dist:", JSON.stringify(q("SELECT gates_json, COUNT(*) c FROM soul_ledger GROUP BY gates_json ORDER BY c DESC LIMIT 12")));
console.log("mood_bias by day:", JSON.stringify(q("SELECT substr(at,1,10) d, COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' GROUP BY d ORDER BY d")));
console.log("mood_gate rows:", JSON.stringify(q("SELECT COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%mood_gate%'")));
