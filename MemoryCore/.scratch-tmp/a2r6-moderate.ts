import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";
const T = { teamId: "t-a2r6m", userId: "u-a2r6m", agentId: "ag-a2r6m" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-mod-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
const db: any = (store as any).db;
function ep(id: string, at: string, kind: any, v: number, a: number, i: number, object: string): SoulEpisode {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen"], userStance: "", agentStance: "", cost: "", outcome: "", valence: v, arousal: a, intensity: i, evidenceIds: ["m-"+id], sessionId: "s1", quote: null, affectSource: "none", episodeId: id } as any;
}
const cfg = resolveSoulConfig({});
async function tick(now: string) {
  await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
  const s: any = db.prepare("SELECT valence,baseline_valence FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId,T.userId,T.agentId);
  const t: any = await assembleSoulTurn({ store, tenant: T, now });
  return { now, v: +Number(s.valence).toFixed(4), bv: +Number(s.baseline_valence).toFixed(4), dev: +(Number(s.valence)-Number(s.baseline_valence)).toFixed(4), text: String(t.text).split("\n")[0] };
}
const out: any[] = [];
await tick("2026-11-01T00:00:00.000Z");
// moderate: 8 complaints/day, valence -0.4, intensity 0.5, 3 days
for (let day = 0; day < 3; day++) {
  const d = String(1 + day).padStart(2, "0");
  const eps: any[] = [];
  for (let k = 0; k < 8; k++) {
    const hh = 9 + k, mm = (k * 7) % 60;
    eps.push(ep("m"+day+"e"+k, `2026-11-${d}T${String(hh).padStart(2,"0")}:${String(mm).padStart(2,"0")}:00.000Z`, "complaint", -0.4, 0.5, 0.5, "验收不过"+k));
  }
  store.commitSoulEpisodes(T, eps as any);
  out.push({ phase: "bad-day-" + (day+1), ...(await tick(`2026-11-${d}T18:00:00.000Z`)) });
}
for (const [lab, now] of [["+2d","2026-11-06T18:00:00.000Z"],["+14d","2026-11-18T18:00:00.000Z"],["+90d","2027-02-03T18:00:00.000Z"]] as any) {
  out.push({ phase: "silence" + lab, ...(await tick(now)) });
}
// then 3 good days to test recovery direction
for (let day = 0; day < 3; day++) {
  const d = String(21 + day).padStart(2, "0");
  const eps: any[] = [];
  for (let k = 0; k < 8; k++) {
    const hh = 9 + k, mm = (k * 7) % 60;
    eps.push(ep("g"+day+"e"+k, `2027-02-${d}T${String(hh).padStart(2,"0")}:${String(mm).padStart(2,"0")}:00.000Z`, "praise", 0.45, 0.5, 0.5, "交付顺利"+k));
  }
  store.commitSoulEpisodes(T, eps as any);
  out.push({ phase: "good-day-" + (day+1), ...(await tick(`2027-02-${d}T18:00:00.000Z`)) });
}
console.log(JSON.stringify(out, null, 1));
store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("CLEANED");
