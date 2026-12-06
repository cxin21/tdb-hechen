
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s, ...p) => { try { return db.prepare(s).all(...p); } catch (e) { return [{ err: String(e.message) }]; } };
const A = 'agt-2m7buribzz';
const out = {};
out.snap_n = q("select count(*) c, min(ts) mn, max(ts) mx from soul_snapshots where agent_id=?", A);
out.snap_recent = q("select id, ts, version, parent_hash, substr(content_hash,1,12) h, trigger, reason_detail, length(payload_json) len from soul_snapshots where agent_id=? order by id desc limit 12", A);
out.gate_by_code = q("select code, sum(count) s, count(*) rows, min(day) d0, max(day) d1, max(last_at) last from soul_gate_stats where agent_id=? group by code order by s desc", A);
out.gate_by_day = q("select day, sum(count) s from soul_gate_stats where agent_id=? group by day order by day desc limit 15", A);
console.log(JSON.stringify(out,null,1));

