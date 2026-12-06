
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT ts, team_id, agent_id, payload_json FROM soul_snapshots WHERE team_id='team-2k12lgb650' ORDER BY ts ASC").all();
console.log("snapshots(main tenant): " + rows.length);
function findMood(o, out) {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) { for (const x of o) findMood(x, out); return; }
  if (typeof o.valence === "number" && typeof o.baselineValence === "number") out.push(o);
  for (const k of Object.keys(o)) findMood(o[k], out);
}
let n = 0;
for (const r of rows) {
  let p;
  try { p = JSON.parse(r.payload_json); } catch { continue; }
  const out = []; findMood(p, out);
  if (!out.length) continue;
  const m = out[0];
  n++;
  if (n % 1 === 0) console.log(r.ts + " | v=" + String(m.valence).slice(0,8) + " bv=" + String(m.baselineValence).slice(0,8) + " dv=" + (m.valence - m.baselineValence).toFixed(4) + " label=" + String(m.label ?? m.emotionLabel ?? "-"));
}
console.log("total with mood: " + n);
db.close();
