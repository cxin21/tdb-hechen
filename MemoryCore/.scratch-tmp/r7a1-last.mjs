
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const out = {};
const snap = db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(snap.payload_json);
out.latestSnapshot = { id: snap.id, ts: snap.ts, version: snap.version };
out.relProvenance = (p.provenance?.items||[]).filter(i=>i.layer==="relationship").length;
// relationship block text from payload.text
const txt = String(p.text||"");
const m = txt.split("\n").filter(l=>l.startsWith("- "));
out.bulletCount = m.length;
out.hasRepair = txt.includes("后来补上了");
out.relationshipNow = db.prepare("SELECT item_id,state,weight,valid_to,last_evidence_at,substr(text,1,60) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state IN ('active','degraded') AND (valid_to IS NULL OR valid_to='')").all(T.team,T.user,T.agent);
out.ledgerMax = db.prepare("SELECT MAX(at) m FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent).m;
out.snapMax = db.prepare("SELECT MAX(ts) m, COUNT(*) c FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent);
db.close();
console.log(JSON.stringify(out, null, 1));
