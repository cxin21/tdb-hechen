
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ ERR: String(e.message) }]; } };
const out = {};
out.tables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul%' ORDER BY name").map(r => r.name);
out.personaState = q("SELECT layer, state, COUNT(*) n, SUM(CASE WHEN valid_to IS NOT NULL AND TRIM(valid_to)<>'' THEN 1 ELSE 0 END) withValidTo, SUM(CASE WHEN superseded_by IS NOT NULL AND TRIM(superseded_by)<>'' THEN 1 ELSE 0 END) withSup FROM soul_persona GROUP BY layer, state ORDER BY layer, state");
out.ledger = q("SELECT action, COUNT(*) n, MIN(at) firstAt, MAX(at) lastAt FROM soul_ledger GROUP BY action ORDER BY n DESC");
out.ledgerCols = q("PRAGMA table_info(soul_ledger)").map(r => r.name);
out.snapCols = q("PRAGMA table_info(soul_snapshots)").map(r => r.name);
out.personaCols = q("PRAGMA table_info(soul_persona)").map(r => r.name);
out.snapshots = q("SELECT id, version, created_at, LENGTH(payload_json) len FROM soul_snapshots ORDER BY created_at DESC LIMIT 25");
out.snapCount = q("SELECT COUNT(*) n, MIN(version) minv, MAX(version) maxv FROM soul_snapshots");
out.tenant = q("SELECT DISTINCT team_id, user_id, agent_id FROM soul_persona LIMIT 10");
console.log(JSON.stringify(out, null, 1));
