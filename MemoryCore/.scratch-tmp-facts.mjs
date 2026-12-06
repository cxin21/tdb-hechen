import { factsFromEpisode } from "./src/core/soul/history.js";
const base = {
  episodeId: "ep-x1", at: "2026-11-04T09:00:00.000Z", day: "2026-11-04",
  kind: "correction", title: "", object: "列表按钮状态", participants: ["何晨"],
  userStance: "列表按钮状态处理不对", agentStance: "这个问题我先看一下",
  cost: "", outcome: "", valence: -0.5, arousal: 0.5, intensity: 0.5,
  evidenceIds: ["r1"], sessionId: "s1", quote: null, affectSource: "lexicon", signals: [],
};
const cases = [
  ["默认", {}],
  ["带outcome修复", { outcome: "已按原话重做并对齐" }],
  ["complaint", { kind: "complaint" }],
  ["顶回去", { agentStance: "不是这样，我贴了取证报告", outcome: "不是这样，我贴了取证报告" }],
];
for (const [name, over] of cases) {
  const f = factsFromEpisode({ ...base, ...over });
  console.log(name, "=>", JSON.stringify(f.map((x) => [x.kind, x.layer, x.object, x.text.slice(0, 30)])));
}
