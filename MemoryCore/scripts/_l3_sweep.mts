import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db");
const rows = db.prepare("SELECT role, message_text FROM l0_conversations WHERE agent_id=? AND role IN ('user','assistant') ORDER BY session_id, recorded_at").all("agt-8lm0s7twho");
db.close();
const PROBE = /^(default|session-(burst|real|idem))|idempotency|burst|latency probe|^probe/i;
const all = db2rows();
function db2rows(){ return rows; }
const marks = ["我先把那几个 join", "我先把原因和证据"];
for (const m of marks) {
  const i = all.findIndex(r => r.role==="assistant" && (r.message_text??"").includes(m));
  if (i<0) { console.log("not found: "+m); continue; }
  console.log("=== "+m+" ===");
  console.log("USER: "+((all[i-1]?.message_text??"").slice(0,160)));
  console.log("REPLY: "+(all[i].message_text??"").slice(0,400));
  console.log();
}
