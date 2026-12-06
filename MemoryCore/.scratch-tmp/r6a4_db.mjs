
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql) => { try { return db.prepare(sql).all(); } catch (e) { return [{ error: String(e.message||e) }]; } };
const tables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul%' OR name IN ('l0_conversations') ORDER BY name");
const now = Date.now(); const since = now - 6*3600*1000;
const conv = q("SELECT team_id,user_id,agent_id, COUNT(*) n, MIN(timestamp) mn, MAX(timestamp) mx FROM l0_conversations WHERE role='assistant' AND timestamp>=?" + " GROUP BY 1,2,3");
const banned = q("SELECT COUNT(*) n FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND (message_text LIKE '%我的设定%' OR message_text LIKE '%我的特质是%')");
const bannedSample = q("SELECT substr(message_text,1,160) t, timestamp FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND (message_text LIKE '%我的设定%' OR message_text LIKE '%我的特质是%') LIMIT 3");
const sigHits = q("SELECT COUNT(*) n FROM l0_conversations WHERE role='assistant' AND timestamp>=? AND message_text LIKE '%说一声%'");
// snapshots
const snap = q("SELECT team_id, COUNT(*) n, MIN(version) mn, MAX(version) mx, MAX(created_at) last FROM soul_snapshots GROUP BY 1");
const snapRecent = q("SELECT version, created_at, substr(content_hash,1,12) h, length(content) len FROM soul_snapshots WHERE team_id='team-2k12lgb650' ORDER BY created_at DESC LIMIT 6");
const tables2 = q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r=>r.name);
console.log(JSON.stringify({ since:new Date(since).toISOString(), tables, tables2, conv, banned, bannedSample, sigHits, snap, snapRecent }, null, 1));
