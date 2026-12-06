
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);

// (A) 11-20 identity update rows
console.log("=== A. 11-20 identity update rows ===");
const rows = q(`SELECT entry_id, at, item_id, evidence_json, reason FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update'
  AND at >= '2026-11-20' ORDER BY at`, T.team_id, T.user_id, T.agent_id);
const evSet = new Set(); const itemSet = new Set(); const evCount = {};
for (const r of rows) {
  itemSet.add(r.item_id);
  let ev = []; try { ev = JSON.parse(r.evidence_json||"[]"); } catch {}
  for (const e of ev) { evSet.add(e); evCount[e] = (evCount[e]||0)+1; }
}
console.log("rows=", rows.length, "distinctItem=", itemSet.size, "distinctEvidence=", evSet.size);
console.log("topEvidenceReuse=", Object.entries(evCount).sort((a,b)=>b[1]-a[1]).slice(0,8));
console.log("first=", rows[0]?.at, rows[0]?.item_id, "last=", rows.at(-1)?.at, rows.at(-1)?.item_id);
console.log("sample reasons=", [...new Set(rows.map(r=>String(r.reason).slice(0,70)))].slice(0,6));

// (B) relationship churn latest activity
console.log("\n=== B. relationship admit/invalidate by hour (11-19..11-20) ===");
const byHour = q(`SELECT substr(at,1,13) h, action, count(*) c, count(DISTINCT item_id) items
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship'
  AND action IN ('admit','invalidate') AND at >= '2026-11-19T00' GROUP BY h, action ORDER BY h`, T.team_id,T.user_id,T.agent_id);
console.log(byHour.map(r=>`${r.h} ${r.action} c=${r.c} items=${r.items}`).join("\n"));

// (B2) is the last invalidate still repeating a fixed set?
console.log("\n=== B2. last 12 relationship ledger rows ===");
const last = q(`SELECT at, action, item_id, before_hash, after_hash, substr(reason,1,60) rs FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND action IN ('admit','invalidate')
  ORDER BY at DESC LIMIT 12`, T.team_id,T.user_id,T.agent_id);
console.log(last.map(r=>`${r.at} ${r.action} ${r.item_id} ${String(r.before_hash).slice(0,8)}->${String(r.after_hash).slice(0,8)} | ${r.rs}`).join("\n"));

// (C) self drift loop: latest occurrence per item
console.log("\n=== C. self drift loop latest ===");
const sd = q(`SELECT item_id, count(*) c, count(DISTINCT evidence_json) ev, min(at) f, max(at) l
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND layer='self' AND action='drift'
  GROUP BY item_id HAVING c>=5 ORDER BY c DESC`, T.team_id,T.user_id,T.agent_id);
console.log(sd.map(r=>`${r.item_id} c=${r.c} distinctEvJson=${r.ev} ${r.f} .. ${r.l}`).join("\n"));

// (D) expired rows count for prod
console.log("\n=== D. persona expired rows (prod) ===");
const exp = q(`SELECT layer, state, count(*) c, sum(case when valid_to is not null and trim(valid_to)<>'' then 1 else 0 end) expired
  FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer, state ORDER BY layer, state`, T.team_id,T.user_id,T.agent_id);
console.log(exp.map(r=>`${r.layer}/${r.state} c=${r.c} expired=${r.expired}`).join("\n"));

// (I) snapshots around restart: list last 14 with gaps
console.log("\n=== I. snapshots last 14 ===");
const sn = q(`SELECT id, ts, version, substr(content_hash,1,12) h, length(payload_json) len, trigger FROM soul_snapshots
  WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 14`, T.team_id,T.user_id,T.agent_id);
let prev=null;
for (const s of sn.reverse()) {
  const gap = prev ? (new Date(s.ts)-new Date(prev.ts))/1000 : 0;
  console.log(`${s.id} ${s.ts} v${s.version} len=${s.len} gap=${gap}s ${s.trigger} ${s.h}`);
  prev = s;
}
db.close();
