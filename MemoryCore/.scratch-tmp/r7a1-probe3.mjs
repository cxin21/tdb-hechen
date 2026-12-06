
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ ERR: String(e.message) }]; } };
const out = {};
out.ledgerByTenantDay = q(`SELECT substr(at,1,10) d, team_id, user_id, agent_id, action, COUNT(*) n FROM soul_ledger
  WHERE at >= '2026-11-17' GROUP BY d, team_id,user_id,agent_id,action ORDER BY d DESC, n DESC LIMIT 60`);
out.admitTopItems = q(`SELECT item_id, layer, COUNT(*) n, MIN(at) f, MAX(at) l FROM soul_ledger WHERE action='admit' AND at>='2026-11-17' GROUP BY item_id ORDER BY n DESC LIMIT 15`);
out.invTopItems = q(`SELECT item_id, layer, COUNT(*) n, MIN(at) f, MAX(at) l FROM soul_ledger WHERE action='invalidate' AND at>='2026-11-17' GROUP BY item_id ORDER BY n DESC LIMIT 15`);
out.invReasons = q(`SELECT substr(reason,1,70) r, COUNT(*) n FROM soul_ledger WHERE action='invalidate' AND at>='2026-11-17' GROUP BY r ORDER BY n DESC LIMIT 12`);
out.snapVersion = q(`SELECT version, COUNT(*) n, MIN(ts) f, MAX(ts) l FROM soul_snapshots GROUP BY version ORDER BY version DESC LIMIT 30`);
out.snapRecent = q(`SELECT id, version, ts, content_hash, LENGTH(payload_json) len, trigger FROM soul_snapshots ORDER BY ts DESC LIMIT 12`);
console.log(JSON.stringify(out, null, 1));
