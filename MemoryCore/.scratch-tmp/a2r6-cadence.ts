import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";

function ep(id: string, at: string, kind: any, v: number, a: number, i: number, object: string): any {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen"], userStance: "", agentStance: "",
    cost: "", outcome: "", valence: v, arousal: a, intensity: i, evidenceIds: ["m-"+id], sessionId: "s1", quote: null,
    affectSource: "none", episodeId: id };
}
const cfg = resolveSoulConfig({});

async function scenario(name: string, perHour: number, days: number, v: number, kind: any) {
  const T = { teamId: "t-"+name, userId: "u", agentId: "a" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-cad-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if ((store as any).isDegraded()) throw new Error("degraded");
  const db: any = (store as any).db;
  const rows: any[] = [];
  let id = 0;
  for (let d = 0; d < days; d++) {
    const day = String(10 + d).padStart(2, "0");
    for (let h = 8; h < 20; h++) {
      for (let k = 0; k < perHour; k++) {
        const mm = Math.floor((60 / perHour) * k) + 3;
        const at = `2026-11-${day}T${String(h).padStart(2,"0")}:${String(mm).padStart(2,"0")}:00.000Z`;
        store.commitSoulEpisodes(T, [ep("e" + (id++), at, kind, v, 0.6, 0.55, "差错" + (id % 7))]);
      }
      const now = `2026-11-${day}T${String(h).padStart(2,"0")}:50:00.000Z`;
      await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
    }
    const s: any = db.prepare("SELECT valence,baseline_valence,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId, T.userId, T.agentId);
    const t: any = await assembleSoulTurn({ store, tenant: T, now: `2026-11-${day}T19:55:00.000Z` });
    rows.push({ day, v: +Number(s.valence).toFixed(4), bv: +Number(s.baseline_valence).toFixed(4), dev: +(Number(s.valence) - Number(s.baseline_valence)).toFixed(4), n: s.sample_count, text: String(t.text).split("\n")[0] });
  }
  for (const [lab, now] of [["+30d","2026-12-25T19:55:00.000Z"],["+180d","2027-06-20T19:55:00.000Z"]] as any) {
    await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
    const s: any = db.prepare("SELECT valence,baseline_valence FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId, T.userId, T.agentId);
    const t: any = await assembleSoulTurn({ store, tenant: T, now });
    rows.push({ day: "silence" + lab, v: +Number(s.valence).toFixed(4), bv: +Number(s.baseline_valence).toFixed(4), text: String(t.text).split("\n")[0] });
  }
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  return { name, rows };
}

console.log("=== SPARSE 1/hour x3d (production-like)");
console.log(JSON.stringify((await scenario("sparse", 1, 3, -0.55, "complaint")).rows, null, 0));
console.log("=== HEAVY 4/hour x3d");
console.log(JSON.stringify((await scenario("heavy", 4, 3, -0.55, "complaint")).rows, null, 0));
console.log("CLEANED");
