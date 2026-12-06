import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { resolveSoulConfig, type SoulEpisode } from "../src/core/soul/types.js";
import { assembleSoulTurn } from "../src/core/soul/card-service.js";

const TENANT = { teamId: "t-r6", userId: "u-r6", agentId: "a-r6" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "r6a2-stim-"));
const dbPath = path.join(dir, "vectors.db");
const store = new VectorStore(dbPath, 0);
const res = store.init();
if (store.isDegraded()) { console.log("DEGRADED", res.reason); process.exit(2); }
const db = (store as any).db as any;

function ep(p: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: p.at.slice(0, 10), kind: "correction", title: "一次交锋", object: "",
    participants: ["何晨", "assistant"], userStance: "", agentStance: "", cost: "",
    outcome: "", valence: 0, arousal: 0, intensity: 0.2, evidenceIds: ["m1"],
    sessionId: "s1", quote: null, affectSource: "none", ...p,
  } as SoulEpisode;
}
const moodRow = () => db.prepare("SELECT * FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").get("t-r6","u-r6","a-r6");
const stateRow = () => db.prepare("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get("t-r6","u-r6","a-r6");
const evCount = () => db.prepare("SELECT kind, COUNT(*) c FROM soul_mood_events GROUP BY kind").all();

async function tick(now: string, tag: string) {
  const r = await runSoulMaintenance({ store, tenant: TENANT, now, config: resolveSoulConfig({}), trigger: "manual", llmCallBudget: 0 });
  const m = moodRow(); const s = stateRow();
  const turn = await assembleSoulTurn({ store, tenant: TENANT, now, config: resolveSoulConfig({}) } as any).catch((e:any)=>({ error: String(e?.message||e) }));
  console.log(tag, JSON.stringify({
    now,
    workerMood: r.mood,
    moodState: m && { label: m.label, v: Number(m.valence).toFixed(6), a: Number(m.arousal).toFixed(6), hl: m.half_life_hours },
    soulState: s && { v: Number(s.valence).toFixed(6), a: Number(s.arousal).toFixed(6), bv: Number(s.baseline_valence).toFixed(6), ba: Number(s.baseline_arousal).toFixed(6), n: s.sample_count },
    turnText: (turn as any)?.text ?? JSON.stringify(turn).slice(0,300),
  }));
}

const T0 = "2026-11-10T00:00:00.000Z";
// 基线：一条轻微正向，建立 soul_state / 基线
store.commitSoulEpisodes(TENANT, [ep({ episodeId: "ep-base", at: "2026-11-09T21:00:00.000Z", kind: "repair", object: "召回链路", valence: 0.2, arousal: 0.4, intensity: 0.5 })]);
await tick(T0, "[0]BASE");
// 连续负面
for (let i = 1; i <= 4; i++) {
  const at = new Date(Date.parse(T0) + i * 25 * 60_000).toISOString();
  store.commitSoulEpisodes(TENANT, [ep({ episodeId: "ep-neg-"+i, at, kind: "correction", object: "召回链路", valence: -0.45, arousal: 0.65, intensity: 0.8 })]);
  await tick(new Date(Date.parse(at) + 60_000).toISOString(), "[NEG"+i+"]");
}
// 连续正面（repair / 兑现 / 正类 kind）
for (let i = 1; i <= 4; i++) {
  const at = new Date(Date.parse(T0) + (4 + i) * 25 * 60_000).toISOString();
  store.commitSoulEpisodes(TENANT, [ep({ episodeId: "ep-pos-"+i, at, kind: "repair", object: "召回链路", valence: 0.5, arousal: 0.5, intensity: 0.8 })]);
  await tick(new Date(Date.parse(at) + 60_000).toISOString(), "[POS"+i+"]");
}
// work 类对照：不应推动心境
const atW = new Date(Date.parse(T0) + 9 * 25 * 60_000).toISOString();
store.commitSoulEpisodes(TENANT, [ep({ episodeId: "ep-work", at: atW, kind: "work", object: "", valence: -0.9, arousal: 0.9, intensity: 1 })]);
await tick(new Date(Date.parse(atW) + 60_000).toISOString(), "[WORK]");
console.log("EVENTS", JSON.stringify(evCount()));
console.log("DECAY_ROWS", JSON.stringify(db.prepare("SELECT at,delta_valence,delta_arousal,note FROM soul_mood_events WHERE kind='decay' ORDER BY at").all()));
console.log("REG_ROWS", JSON.stringify(db.prepare("SELECT at,delta_valence,note FROM soul_mood_events WHERE kind='regulation' ORDER BY at").all()));
store.close?.();
fs.rmSync(dir, { recursive: true, force: true });
console.log("TMP_CLEANED", !fs.existsSync(dir));
