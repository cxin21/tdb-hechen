
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const { factsFromEpisode } = await import("../src/core/soul/history.ts");
const base = { team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou", session_id: "probe-repair" };
const mk = (i: number, role: string, text: string, at: string) => ({
  ...base, record_id: "probe-r" + i, role, message_text: text, recorded_at: at, timestamp: at,
});
const rows = [
  mk(1, "user", "这条不对，回归报告第三页那一列你又漏了，我拿去对客户被当场问住。", "2026-08-20T02:00:00.000Z"),
  mk(2, "assistant", "我当场顶了回去：那一列我上周就交过，是你把版本拿错了。", "2026-08-20T02:04:00.000Z"),
  mk(3, "user", "不对，我拿的就是你昨天发的那版，前两页有你的改动，第三页空着。", "2026-08-20T02:10:00.000Z"),
  mk(4, "assistant", "是我看错了。已按你说的把第三页那一列补上了，编号逐条对过。", "2026-08-20T02:16:00.000Z"),
];
const mined = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
console.log("episodes", mined.episodes.length);
for (const ep of mined.episodes) {
  console.log(" ep", ep.kind, ep.at, "val", ep.valence?.toFixed?.(2), "sig", (ep.signals ?? []).join(","), "| out", String(ep.outcome).slice(0,30), "| outFull", String(ep.outcomeFull ?? "").slice(0,40));
  for (const f of factsFromEpisode(ep as any)) console.log("    fact", f.kind, "|", f.layer, "|", String(f.text).slice(0, 90));
}
