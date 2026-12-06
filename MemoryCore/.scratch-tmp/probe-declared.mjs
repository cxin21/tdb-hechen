import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const t = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const rows = db.prepare("SELECT layer, item_id, state, weight, valid_from, valid_to, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer IN ('boundary','values','narrative')").all(t.team, t.user, t.agent);
const byLayer = {};
const parseMeta = (s) => { try { return JSON.parse(s ?? "{}"); } catch { return {}; } };
for (const r of rows) {
  const meta = parseMeta(r.meta_json);
  const b = byLayer[r.layer] || (byLayer[r.layer] = { total: 0, states: {}, withValidTo: 0, withSupersededBy: 0, movable: 0 });
  b.total += 1;
  b.states[r.state] = (b.states[r.state] || 0) + 1;
  if (r.valid_to) b.withValidTo += 1;
  if (typeof meta.supersededBy === "string") b.withSupersededBy += 1;
  // 「可放行」= frozen + 有 validTo + 无 supersededBy（纯冻结，不是被结论取代）
  if (r.state === "frozen" && r.valid_to && typeof meta.supersededBy !== "string") b.movable += 1;
}
console.log(JSON.stringify(byLayer, null, 1));
const activeVT = rows.filter((r) => (r.state === "active" || r.state === "degraded") && r.valid_to);
console.log("active/degraded + validTo 行:", activeVT.length, JSON.stringify(activeVT.map(r => [r.layer, r.item_id, r.state, String(r.valid_to).slice(0, 19), typeof parseMeta(r.meta_json).supersededBy === "string"])));