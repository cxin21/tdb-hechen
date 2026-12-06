
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch(e){ return [{ERR:String(e.message)}]; } };
const cols = q("PRAGMA table_info(soul_ledger)").map(c=>c.name+":"+c.type);
const mg = q("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'mg-%'", ...T);
const arb = q("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%'", ...T);
const arbRows = q("SELECT entry_id, at, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%' ORDER BY at DESC LIMIT 6", ...T);
const gateCol = q("SELECT entry_id, at, gate_codes, gates_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%' ORDER BY at DESC LIMIT 3", ...T);
const tot = q("SELECT COUNT(*) c FROM soul_ledger", []);
console.log(JSON.stringify({ cols, mg, arb, arbRows, gateCol, tot }, null, 1));
db.close();
