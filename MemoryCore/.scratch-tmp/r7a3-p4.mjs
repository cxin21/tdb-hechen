
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = db.prepare("SELECT record_id,type,content,created_time,valid_end,session_id,source_message_ids FROM l1_records WHERE record_id IN (?,?)");
for (const r of q.all("m_1794286400325_1d2dfbe3","m_1794287257062_deeee5ff")) {
  console.log("==", r.record_id, r.type, r.created_time, "ve="+JSON.stringify(r.valid_end), "sess="+r.session_id, "msg="+r.source_message_ids);
  console.log(r.content);
}
