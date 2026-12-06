import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";
const T = { teamId: "t-a2r6x", userId: "u-a2r6x", agentId: "ag-a2r6x" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-ratchet-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
const db: any = (store as any).db;
function ep(id: string, at: string, kind: any, v: number, a: number, i: number, object: string): SoulEpisode {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen"], userStance: "", agentStance: "", cost: "", outcome: "", valence: v, arousal: a, intensity: i, evidenceIds: ["m-"+id], sessionId: "s1", quote: null, affectSource: "none", episodeId: id } as any;
}
const cfg = resolveSoulConfig({});
async function tick(now: string) {
  await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
  const s: any = db.prepare("SELECT valence,baseline_valence,baseline_arousal,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId,T.userId,T.agentId);
  const t: any = await assembleSoulTurn({ store, tenant: T, now });
  return { now, v: +Number(s.valence).toFixed(4), bv: +Number(s.baseline_valence).toFixed(4), n: s.sample_count, text: String(t.text).split("\n")[0] };
}
const out: any[] = [];
await tick("2026-11-01T00:00:00.000Z");
for (let day = 0; day < 5; day++) {
  const d = String(1 + day).padStart(2, "0");
  const eps: any[] = [];
  for (let k = 0; k < 20; k++) {
    const mm = 10 + k * 11, hh = Math.floor(mm / 60);
    eps.push(ep("d"+day+"e"+k, `2026-11-${d}T${String(hh).padStart(2,"0")}:${String(mm%60).padStart(2,"0")}:00.000Z`, k%3===0?"complaint":k%3===1?"correction":"pressure", -0.7, 0.65, 0.65, "差错"+k));
  }
  store.commitSoulEpisodes(T, eps as any);
  out.push({ phase: "bad-day-" + (day+1), ...(await tick(`2026-11-${d}T04:00:00.000Z`)) });
}
for (const [lab, now] of [["+1d","2026-11-06T04:00:00.000Z"],["+10d","2026-11-15T04:00:00.000Z"],["+60d","2027-01-04T04:00:00.000Z"],["+365d","2027-11-05T04:00:00.000Z"]] as any) {
  out.push({ phase: "silence" + lab, ...(await tick(now)) });
}
console.log(JSON.stringify(out, null, 1));
store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("CLEANED");
