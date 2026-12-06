
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const schema = q("SELECT sql FROM sqlite_master WHERE name='l0_conversations'");
const types = q("SELECT typeof(timestamp) t, COUNT(*) n FROM l0_conversations GROUP BY 1");
const roles = q("SELECT role, COUNT(*) n, MIN(timestamp) mn, MAX(timestamp) mx FROM l0_conversations GROUP BY 1");
const recent = q("SELECT id, session_key, role, timestamp, team_id, user_id, agent_id, substr(message_text,1,60) t FROM l0_conversations ORDER BY timestamp DESC LIMIT 8");
const near = q("SELECT id, role, timestamp, team_id, agent_id, substr(message_text,1,80) t FROM l0_conversations WHERE timestamp > 1795100000000 AND timestamp < 1795200000000 ORDER BY timestamp DESC LIMIT 10");
const snapSchema = q("SELECT sql FROM sqlite_master WHERE name='soul_snapshots'");
const snapN = q("SELECT COUNT(*) n FROM soul_snapshots");
console.log(JSON.stringify({ schema, types, roles, recent, near, snapSchema, snapN }, null, 1));
