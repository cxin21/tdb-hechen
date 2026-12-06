
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const snap = db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
console.log("=== META", snap.id, snap.ts, "v"+snap.version, "chars", p.chars, "hash", String(p.hash).slice(0,12));
console.log("=== BLOCKS", JSON.stringify(p.blocks?.map(b=>({t:b.title,l:(b.text||"").length,src:b.source,ev:(b.evidence||[]).length}))));
console.log("=== WARN", JSON.stringify(p.warnings));
console.log("=== TEXT ===");
console.log(p.text);
db.close();
