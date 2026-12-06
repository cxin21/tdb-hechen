
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const rows = db.prepare("SELECT layer,item_id,state,weight,last_evidence_at,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?").all(...T);
let tot=0, withLd=0, withAnchor=0, withMigrated=0, anchorNoMigrated=0, recentAnchor=[];
for (const r of rows) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld) continue; tot++;
  if(ld.anchorKey) { withAnchor++; if(!("migrated" in ld)) { anchorNoMigrated++; recentAnchor.push([r.layer+":"+r.item_id.slice(0,24), ld.at, ld.verdict, ld.score, ld.anchorKey.slice(0,8), ld.anchorIds? "ids"+ld.anchorIds.length : "noIds"].join(" | ")); } }
  if("migrated" in ld) withMigrated++;
}
console.log("true total="+tot, "withAnchorKey="+withAnchor, "anchorButNoMigrated="+anchorNoMigrated, "withMigrated="+withMigrated);
console.log("\n--- rows with anchorKey (new-code writes) ---");
for (const s of recentAnchor.slice(0,20)) console.log(s);
db.close();
