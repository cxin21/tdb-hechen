import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const q=(x)=>db.prepare(x).all();
console.log("trait_item_by_action", JSON.stringify(q("select item_id, action, count(*) c from soul_ledger where item_id like 'trait:%' group by item_id, action order by item_id, action")));
console.log("any_warmth_text", JSON.stringify(q("select count(*) c from soul_ledger where (reason like '%warmth%' or before_json like '%warmth%' or evidence_json like '%warmth%' or item_id like '%warmth%')")));
console.log("warmth_rows", JSON.stringify(q("select entry_id, at, action, item_id, substr(reason,1,80) r from soul_ledger where item_id like '%warmth%' or reason like '%warmth%' limit 10")));
console.log("drift_first_last", JSON.stringify(q("select at, item_id, substr(reason,1,70) r from soul_ledger where action='drift' order by at limit 3")));
console.log("trait_state_row", JSON.stringify(q("select axis_json, seed_state_json, updated_at, version from soul_trait_state")));
db.close();
