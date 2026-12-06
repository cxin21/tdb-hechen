
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";
import { assembleTurnState } from "../src/core/soul/turn-state-assembler.js";

const T = { teamId: "t-a2r6b", userId: "u-a2r6b", agentId: "ag-a2r6b" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2r6-verify-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
const db: any = (store as any).db;

function ep(id: string, at: string, kind: any, valence: number, arousal: number, intensity: number, object: string): SoulEpisode {
  return { at, day: at.slice(0,10), kind, title: "t", object, participants: ["hechen"], userStance: "", agentStance: "", cost: "", outcome: "", valence, arousal, intensity, evidenceIds: ["m-"+id], sessionId: "s1", quote: null, affectSource: "none", episodeId: id } as any;
}
const cfg = resolveSoulConfig({});
function st() { return db.prepare("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId,T.userId,T.agentId); }
function ms() { return db.prepare("SELECT valence,arousal,half_life_hours,updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.teamId,T.userId,T.agentId); }
async function tick(now: string) {
  await runSoulMaintenance({ store, tenant: T, now, config: cfg, trigger: "manual", llmCallBudget: 0, rewriter: async () => [] } as any);
  return { now, state: st(), mood: ms() };
}
async function turnText(now: string) {
  const a: any = await assembleSoulTurn({ store, tenant: T, now });
  const b: any = await assembleTurnState({ store, tenant: T, now });
  return { now, turnText: a?.text ?? a?.moodLine, moodLine: a?.moodLine, stateMood: b?.mood, stateText: b?.dynamicText };
}

await tick("2026-11-10T00:00:00.000Z");
store.commitSoulEpisodes(T, [
  ep("n1","2026-11-10T00:40:00.000Z","pressure",-0.55,0.62,0.6,"交付延期"),
  ep("n2","2026-11-10T00:45:00.000Z","complaint",-0.6,0.65,0.65,"召回漏检"),
  ep("n3","2026-11-10T00:50:00.000Z","correction",-0.5,0.55,0.55,"权限配置"),
  ep("n4","2026-11-10T00:55:00.000Z","divergence",-0.45,0.5,0.5,"方案取舍"),
] as any);
const t1 = await tick("2026-11-10T01:00:00.000Z");
const turn1 = await turnText("2026-11-10T01:00:00.000Z");

store.commitSoulEpisodes(T, [
  ep("n5","2026-11-10T01:20:00.000Z","pressure",-0.62,0.7,0.7,"上线回滚"),
  ep("n6","2026-11-10T01:25:00.000Z","complaint",-0.58,0.66,0.66,"接口超时"),
  ep("n7","2026-11-10T01:30:00.000Z","value_conflict",-0.6,0.6,0.6,"要不要隐瞒"),
  ep("n8","2026-11-10T01:35:00.000Z","affect",-0.5,0.55,0.55,"疲惫"),
] as any);
const t2 = await tick("2026-11-10T02:00:00.000Z");
const turn2 = await turnText("2026-11-10T02:00:00.000Z");

// 24h / 72h pure decay, computed predictions
const t3 = await tick("2026-11-11T02:00:00.000Z");
const t4 = await tick("2026-11-13T02:00:00.000Z");

function predict(prev: any, now: string) {
  const hl = Number(prev.mood.half_life_hours);
  const dt = (Date.parse(now) - Date.parse(prev.mood.updated_at)) / 3600000;
  const f = Math.pow(2, -dt / hl);
  const bv = Number(prev.state.baseline_valence), ba = Number(prev.state.baseline_arousal);
  return { dt, hl, f, pv: bv + (Number(prev.mood.valence)-bv)*f, pa: ba + (Number(prev.mood.arousal)-ba)*f,
           pvDev: (Number(prev.mood.valence)-bv)*f, paDev: (Number(prev.mood.arousal)-ba)*f };
}
const p1 = predict(t2, "2026-11-11T02:00:00.000Z");
const p2 = predict(t3, "2026-11-13T02:00:00.000Z");
const turn3 = await turnText("2026-11-13T02:00:00.000Z");

console.log(JSON.stringify({ label: "T1", ...t1, turn: turn1 }, null, 0));
console.log(JSON.stringify({ label: "T2", ...t2, turn: turn2 }, null, 0));
console.log(JSON.stringify({ label: "T3", ...t3, predictFromT2: p1, turn: turn3 }, null, 0));
console.log(JSON.stringify({ label: "T4", ...t4, predictFromT3: p2 }, null, 0));
console.log(JSON.stringify({ ledger: db.prepare("SELECT kind,at,delta_valence,delta_arousal,note FROM soul_mood_events ORDER BY at,id").all() }));
store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("CLEANED");
