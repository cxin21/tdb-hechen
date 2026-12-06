
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
const mg=q("SELECT entry_id,at,action,gates_json,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'mg-%' ORDER BY at DESC",...T);
const arbGate=q("SELECT gates_json, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%' GROUP BY gates_json",...T);
console.log(JSON.stringify({mg,arbGate},null,1));
db.close();
