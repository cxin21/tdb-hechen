
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";

const T = { teamId: "t-a2r6", userId: "u-a2r6", agentId: "ag-a2r6" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-mood-"));
const dbPath = path.join(dir, "vectors.db");
const store = new VectorStore(dbPath, 0);
store.init();
if (store.isDegraded()) throw new Error("degraded: " + JSON.stringify(store.isDegraded()));
const db: any = (store as any).db;

function ep(id: string, at: string, kind: any, valence: number, arousal: number, intensity: number, object: string): SoulEpisode {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen","assistant"], userStance: "", agentStance: "", cost: "", outcome: "", valence, arousal, intensity, evidenceIds: ["m-"+id], sessionId: "s1", quote: null, affectSource: "none", episodeId: id } as any;
}
function stateRow(): any {
  return db.prepare("SELECT * FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId,T.userId,T.agentId);
}
function ledger(): any[] { return db.prepare("SELECT kind,at,delta_valence,delta_arousal,note FROM soul_mood_events ORDER BY at ASC, id ASC").all(); }
const cfg = resolveSoulConfig({});
async function tick(now: string, label: string) {
  const rep: any = await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
  const s = stateRow();
  const out = { label, now, written: rep?.mood?.written, v: s && Number(s.valence), a: s && Number(s.arousal), bv: s && Number(s.baseline_valence), ba: s && Number(s.baseline_arousal), labelMood: s && s.label, intensity: s && s.intensity, halfLife: s && Number(s.half_life_hours), updatedAt: s && s.updated_at, mreport: rep?.mood ? { integrated: rep.mood.integrated, events: rep.mood.events } : rep?.mood };
  console.log(JSON.stringify(out));
  return out;
}

// Tick 0: neutral baseline, no episodes
await tick("2026-11-10T00:00:00.000Z", "T0-empty");

// Round A: 4 negative episodes (pressure/correction/complaint), spread over 40 min before tick
store.commitSoulEpisodes(T, [
  ep("neg1","2026-11-10T00:40:00.000Z","pressure",-0.55,0.62,0.6,"交付延期"),
  ep("neg2","2026-11-10T00:45:00.000Z","complaint",-0.6,0.65,0.65,"召回漏检"),
  ep("neg3","2026-11-10T00:50:00.000Z","correction",-0.5,0.55,0.55,"权限配置"),
  ep("neg4","2026-11-10T00:55:00.000Z","divergence",-0.45,0.5,0.5,"方案取舍"),
] as any);
await tick("2026-11-10T01:00:00.000Z", "T1-neg4");

// Round B: 4 MORE negative episodes -> should pull down further
store.commitSoulEpisodes(T, [
  ep("neg5","2026-11-10T01:20:00.000Z","pressure",-0.62,0.7,0.7,"上线回滚"),
  ep("neg6","2026-11-10T01:25:00.000Z","complaint",-0.58,0.66,0.66,"接口超时"),
  ep("neg7","2026-11-10T01:30:00.000Z","value_conflict",-0.6,0.6,0.6,"要不要隐瞒"),
  ep("neg8","2026-11-10T01:35:00.000Z","affect",-0.5,0.55,0.55,"疲惫"),
] as any);
await tick("2026-11-10T02:00:00.000Z", "T2-neg8");

// Round C: 4 positive episodes (praise / resignation? use praise + affect positive)
store.commitSoulEpisodes(T, [
  ep("pos1","2026-11-10T02:20:00.000Z","praise",0.6,0.55,0.6,"问题定住了"),
  ep("pos2","2026-11-10T02:25:00.000Z","praise",0.65,0.6,0.65,"账算清了"),
  ep("pos3","2026-11-10T02:30:00.000Z","affect",0.55,0.5,0.55,"松了一口气"),
  ep("pos4","2026-11-10T02:35:00.000Z","decision",0.5,0.5,0.5,"拍板"),
] as any);
await tick("2026-11-10T03:00:00.000Z", "T3-pos4");

// Round D: NO new events, +24h wall clock -> pure decay toward baseline
const d1 = await tick("2026-11-11T03:00:00.000Z", "T4-decay24h");
// Round E: +48h more (total 72h) -> pure decay
const d2 = await tick("2026-11-13T03:00:00.000Z", "T5-decay72h");

// bookkeeping dump
const rows = ledger();
console.log(JSON.stringify({ ledgerCount: rows.length, ledger: rows.slice(-14) }));
console.log(JSON.stringify({ dbPath, dir }));
store.close();
console.log(JSON.stringify({ predicted24: null }));
fs.rmSync(dir, { recursive: true, force: true });
console.log("CLEANED");
