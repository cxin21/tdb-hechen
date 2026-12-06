
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const q = (s) => db.prepare(s).all();
console.log('drift item_ids', JSON.stringify(q("select item_id, count(*) c from soul_ledger where action='drift' group by item_id")));
console.log('rows with trait_l1 gate', JSON.stringify(q("select action, item_id, count(*) c from soul_ledger where gates_json like '%trait_l1%' group by action, item_id")));
console.log('rows mentioning warmth', JSON.stringify(q("select action, count(*) c from soul_ledger where coalesce(reason,'') like '%warmth%' or coalesce(before_json,'') like '%warmth%' group by action")));
console.log('rows mentioning stability', JSON.stringify(q("select action, count(*) c from soul_ledger where coalesce(reason,'') like '%stability%' or coalesce(before_json,'') like '%stability%' group by action")));
// what actions exist for trait:*
console.log('trait item actions', JSON.stringify(q("select action, count(*) c from soul_ledger where item_id like 'trait:%' group by action")));
db.close();
