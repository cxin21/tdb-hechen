
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== E1. meta_json of rendered expired declared rows (supersededBy?) ===");
const rows = q(`SELECT item_id, layer, state, valid_to, meta_json FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND valid_to IS NOT NULL AND trim(valid_to)<>''
  AND layer IN ('boundary','values','narrative')`, T.team_id,T.user_id,T.agent_id);
let withSB = 0, withoutSB = 0, sbList = [];
for (const r of rows) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  if (typeof m.supersededBy === "string" && m.supersededBy) { withSB++; sbList.push([r.layer, m.supersededBy, m.supersededReason]); }
  else withoutSB++;
}
console.log("declared expired total=", rows.length, "withSupersededBy=", withSB, "without=", withoutSB);
console.log("sample withSB=", JSON.stringify(sbList.slice(0,5)));
console.log("metaKeysSample=", JSON.stringify(Object.keys(JSON.parse(rows[0].meta_json||"{}"))));

console.log("\n=== H2. lastDrift.at span (is the migrated field fix producing rows yet?) ===");
const lds = q(`SELECT item_id, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`, T.team_id,T.user_id,T.agent_id);
let ats=[];
for (const r of lds){ let m={};try{m=JSON.parse(r.meta_json||"{}");}catch{}; if(m.lastDrift?.at) ats.push(m.lastDrift.at); }
ats.sort();
console.log("lastDrift.at min=", ats[0], "max=", ats.at(-1), "count=", ats.length);
console.log("anyAtAfter2026-11-19T21:32Z=", ats.filter(a=>a>"2026-11-19T21:32:00Z").length);

console.log("\n=== C4. self:hx-47e2ffc59513 update/drift evidence distinctness ===");
for (const a of ["admit","update","drift","rollback"]) {
  const rs = q("SELECT at, action, evidence_json, substr(before_hash,1,8) bh, substr(after_hash,1,8) ah FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action=? ORDER BY at",T.team_id,T.user_id,T.agent_id,a);
  if (!rs.length) continue;
  const evs = new Set(rs.map(r=>r.evidence_json));
  const pairs = new Set(rs.map(r=>r.bh+">"+r.ah));
  console.log(a, "n="+rs.length, "distinctEvidenceJson="+evs.size, "distinctHashPairs="+pairs.size, "first="+rs[0].at, "last="+rs.at(-1).at);
}
console.log("\n=== C5. sample of those update rows' evidence ===");
for (const r of q("SELECT at, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action='update' ORDER BY at LIMIT 3",T.team_id,T.user_id,T.agent_id)) console.log(r.at.slice(5,19), String(r.evidence_json).slice(0,180));
db.close();
