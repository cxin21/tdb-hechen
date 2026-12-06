
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const snap = q("SELECT id, version, ts, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1",T.team_id,T.user_id,T.agent_id)[0];
const p = JSON.parse(snap.payload_json);
console.log("provenance keys=", Object.keys(p.provenance||{}));
const items = p.provenance?.items ?? [];
console.log("items[0] raw=", JSON.stringify(items[0]).slice(0,500));
console.log("items[1]=", JSON.stringify(items[1]).slice(0,400));
// find any item mentioning drift
const driftItems = items.filter(it=>JSON.stringify(it).includes("drift"));
console.log("itemsMentioningDrift=", driftItems.length);
console.log("first=", JSON.stringify(driftItems[0]).slice(0,600));
console.log("\n=== provenance top-level ===");
console.log(JSON.stringify(p.provenance).slice(0,1200));
db.close();
