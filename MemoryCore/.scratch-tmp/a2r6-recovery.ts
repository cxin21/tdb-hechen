import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";

const T = { teamId: "t-a2r6r", userId: "u-a2r6r", agentId: "ag-a2r6r" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-rec-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
const db: any = (store as any).db;
function ep(id: string, at: string, kind: any, v: number, a: number, i: number, object: string): SoulEpisode {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen"], userStance: "", agentStance: "", cost: "", outcome: "", valence: v, arousal: a, intensity: i, evidenceIds: ["m-"+id], sessionId: "s1", quote: null, affectSource: "none", episodeId: id } as any;
}
const cfg = resolveSoulConfig({});
function row(sql: string) { return db.prepare(sql).get(T.teamId, T.userId, T.agentId); }
async function tick(now: string) {
  await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
  const s = row("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?");
  const m = row("SELECT valence,arousal,half_life_hours,updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?");
  const t: any = await assembleSoulTurn({ store, tenant: T, now });
  return { now, v: +Number(s.valence).toFixed(6), a: +Number(s.arousal).toFixed(6), bv: +Number(s.baseline_valence).toFixed(6), ba: +Number(s.baseline_arousal).toFixed(6), n: s.sample_count, text: String(t.text).split("\n")[0] };
}
await tick("2026-11-10T00:00:00.000Z");
// 20 negative episodes over ~4h (a bad morning)
const negs: any[] = [];
for (let k = 0; k < 20; k++) {
  const mm = 10 + k * 11;
  const hh = 0 + Math.floor(mm / 60);
  const at = "2026-11-10T" + String(hh).padStart(2,"0") + ":" + String(mm % 60).padStart(2,"0") + ":00.000Z";
  negs.push(ep("b"+k, at, k % 3 === 0 ? "complaint" : k % 3 === 1 ? "correction" : "pressure", -0.6, 0.6, 0.6, "对象" + k));
}
store.commitSoulEpisodes(T, negs as any);
const out: any[] = [];
out.push({ phase: "bad-day", ...(await tick("2026-11-10T04:00:00.000Z")) });
for (const [label, now] of [["+1d","2026-11-11T04:00:00.000Z"],["+7d","2026-11-17T04:00:00.000Z"],["+30d","2026-12-10T04:00:00.000Z"],["+90d","2027-02-08T04:00:00.000Z"]] as any) {
  out.push({ phase: "silence" + label, ...(await tick(now)) });
}
// one more 90d
out.push({ phase: "silence+180d", ...(await tick("2027-05-09T04:00:00.000Z")) });
console.log(JSON.stringify(out, null, 1));
store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("CLEANED");
