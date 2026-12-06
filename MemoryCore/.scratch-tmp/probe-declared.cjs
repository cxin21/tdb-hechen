import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const t = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rows = db.prepare("SELECT layer, item_id, state, weight, valid_from, valid_to, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer IN ('boundary','values','narrative')").all(t.team, t.user, t.agent);
const byLayer = {};
for (const r of rows) {
  let meta = {}; try { meta = JSON.parse(r.meta_json ?? "{}"); } catch {}
  const sup = meta.supersededBy;
  const key = r.layer;
  byLayer[key] = byLayer[key] || { total: 0, states: {}, withValidTo: 0, withSupersededBy: 0, supStates: {} };
  const b = byLayer[key];
  b.total += 1;
  b.states[r.state] = (b.states[r.state] || 0) + 1;
  if (r.valid_to) b.withValidTo += 1;
  if (typeof sup === "string") { b.withSupersededBy += 1; b.supStates[r.state + "/" + (r.valid_to ? "vt" : "novt")] = (b.supStates[r.state + "/" + (r.valid_to ? "vt" : "novt")] || 0) + 1; }
}
console.log(JSON.stringify(byLayer, null, 1));
// 关键：declared 层里「frozen + 有 validTo + 无 supersededBy」的行数（可安全放行）
const safe = rows.filter((r) => { let m={}; try{m=JSON.parse(r.meta_json??"{}")}catch{}; return r.state==="frozen" && r.valid_to && typeof m.supersededBy !== "string"; });
console.log("frozen+validTo+noSuperseded declared rows:", safe.length, "by layer:", JSON.stringify(safe.reduce((a,r)=>{a[r.layer]=(a[r.layer]||0)+1;return a;},{})));
const supRows = rows.filter((r) => { let m={}; try{m=JSON.parse(r.meta_json??"{}")}catch{}; return typeof m.supersededBy === "string"; });
console.log("declared rows WITH supersededBy:", supRows.length, JSON.stringify(supRows.map(r=>[r.layer,r.state,!!r.valid_to])));