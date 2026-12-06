import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const q=(s,...p)=>{ try { return db.prepare(s).all(...p); } catch(e){ return [{ERR:String(e)}]; } };
console.log("mention_warmth_any", JSON.stringify(q("select count(*) c from soul_ledger where reason like '%warmth%' or gates_json like '%warmth%' or before_json like '%warmth%'")));
console.log("mention_stability_any", JSON.stringify(q("select count(*) c from soul_ledger where reason like '%stability%' or gates_json like '%stability%' or before_json like '%stability%'")));
console.log("trait_l1_rows", JSON.stringify(q("select count(*) c from soul_ledger where action='drift' and gates_json like '%trait_l1%'")));
console.log("drift_at_range", JSON.stringify(q("select min(at) a, max(at) b, count(*) c from soul_ledger where action='drift'")));
console.log("gate_stats_codes", JSON.stringify(q("select code, sum(count) n from soul_gate_stats group by code order by n desc limit 12")));
db.close();
