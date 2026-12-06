import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const q=(x,...p)=>{ try { return db.prepare(x).all(...p); } catch(e){ return [{ERR:String(e)}]; } };
console.log("labels_seed", JSON.stringify(q("select label, status from soul_trait_label order by status, label").slice(0,25)));
console.log("episodes_at_range", JSON.stringify(q("select min(at) a, max(at) b, count(*) c from soul_episodes")));
console.log("episodes_after_end", JSON.stringify(q("select count(*) c from soul_episodes where at > '2026-11-08T23:59:59.999Z'")));
console.log("episodes_after_day", JSON.stringify(q("select count(*) c from soul_episodes where substr(at,1,10) > '2026-11-08'")));
const alerts = q("select at, reason from soul_ledger where action='alert' order by at");
console.log("alerts", alerts.length);
let viol=0; const seen={};
for(const a of alerts){ const k=String(a.reason).slice(0,40); const t=Date.parse(a.at); const arr=seen[k]??[]; if(arr.some(x=>Math.abs(x-t)<6*3600e3)) viol++; arr.push(t); seen[k]=arr; }
console.log("alert_6h_dupe_violations", viol, "distinct_reasons", Object.keys(seen).length);
db.close();
