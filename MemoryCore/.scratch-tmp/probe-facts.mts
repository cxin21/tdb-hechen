import { factsFromEpisode, historyToItems } from "../src/core/soul/history.js";
const eps: any[] = [
  { episodeId: "ep-a1b2c3", at: "2026-11-02T02:00:00.000Z", day: "2026-11-02", kind: "correction", title: "绿了但没真跑", object: "假绿", participants: [], userStance: "不接受没真跑就报绿", agentStance: "直接认领并重跑", cost: "", outcome: "补齐证据", valence: -0.5, arousal: 0.6, intensity: 0.6, evidenceIds: ["l0-1"], affectSource: "lexicon", sessionId: "s1", quote: { recordId: "l0-1", text: "没跑就说绿，这是假绿", role: "user" } },
  { episodeId: "ep-d4e5f6", at: "2026-11-03T05:00:00.000Z", day: "2026-11-03", kind: "divergence", title: "先取证还是先交付", object: "取证", participants: [], userStance: "宁可慢也要一手证据", agentStance: "想先交付再补", cost: "", outcome: "按他说的先取证", valence: -0.3, arousal: 0.4, intensity: 0.4, evidenceIds: ["l0-2"], affectSource: "lexicon", sessionId: "s1", quote: { recordId: "l0-2", text: "宁可慢一点，也要一手证据", role: "user" } },
];
const facts = eps.flatMap((ep) => factsFromEpisode(ep));
console.log("facts", facts.length, facts.map((f) => f.kind + "|" + f.text.slice(0, 40)));
const items = historyToItems(facts, "2026-11-10T00:00:00.000Z");
console.log("items", items.length, items.map((i) => i.itemId + " " + i.meta?.historyKind + " " + i.evidenceDays));
