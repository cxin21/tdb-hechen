# AGENTS.md — td-agemem（TDB 自进化记忆系统）

## Agent skills

### Issue tracker

Issues 记录在 GitHub Issues（仓库 `cxin21/tdb-hechen`，经 `gh` CLI 读写）。See `docs/agents/issue-tracker.md`.

### Triage labels

标签词汇 = triage 五角色默认名（`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`）+ wayfinder 五标签（`wayfinder:map` / `research` / `prototype` / `grilling` / `task`），已在仓库建齐。See `docs/agents/triage-labels.md`.

### Soul (人格卡注入)

自维护人格层 = 八层 persona（voice/identity/self/values/boundary/relationship/narrative/human）+ 6 轴特质状态（轴承载漂移、标签是视图）+ append-only 账本，0 人工采纳。**人格恒开**（已删除 `soulMaintenance.enabled` 总闸）；注入由 DSH 插件两段完成：稳定段 = 系统提示词里的 `<persona-card>`（`GET /v3/soul/card`），每轮尾巴 = `<soul-feeling>`（`GET /v3/soul/turn`）。改人格层、注入或情绪/心境逻辑前先读 `docs/soul-self-maintenance.md`（运行手册）与 `docs/adr/0028-persona-card-v3-declared-observed.md`、`docs/adr/0032-emotion-injection-surface.md`、`docs/adr/0033-turn-behavior-evidence-injection.md`、`docs/adr/0036-episode-discovery-llm.md`、`docs/adr/0037-life-note-topic-gated.md`、`docs/adr/0038-mood-blend-wired.md`、`docs/adr/0039-narrative-consolidation.md`、`docs/adr/0042-presence-time-fact-line.md`、`docs/adr/0043-due-gate-injection.md`、`docs/adr/0044-desire-write-path.md`、`docs/adr/0045-soul-eval-harness.md`、`docs/adr/0046-stance-shift-juxtaposition.md`、`docs/adr/0047-salience-decay-retrieval.md`、`docs/adr/0048-due-soon-anticipation.md`、`docs/adr/0049-recurrence-counting.md`、`docs/adr/0050-mood-congruent-recall.md`、`docs/adr/0051-persuasion-juxtaposition.md`、`docs/adr/0052-recall-arbitration.md`、`docs/adr/0053-missed-answer.md`、`docs/adr/0054-ask-channel-and-corpus-eval.md`、`docs/adr/0055-reusable-topic-phrase.md`、`docs/adr/0056-topic-pairing-over-anchors.md`（当前决策链；ADR-0026/0027 已被取代）。验收：`cd MemoryCore && node scripts/typecheck-gate.mjs && npx vitest run`；注入面改动先跑 `npx vitest run src/core/soul/__tests__/soul-eval-harness.test.ts`（评测台三数，ADR-0045）；语料级再跑 `npx vitest run src/core/soul/__tests__/soul-eval-corpus.test.ts`（对话进、尾巴出，ADR-0054）；`cd dsh-plugin && npm test`；生产看 `/v3/soul/card`、`/v3/soul/injection/stats` 与 `soul_snapshots`。

注入面只给数据与时点，不给结论与指令：任何写进提示词的状态行，都必须能追溯到一条带时间的事实；启发式判断（档位、评分、猜测）只进日志、不进注入面——模型手里有原话，低分辨率的结论只会覆盖它自己的判断（2026-11-27，用户 m01467）。

### Domain docs

single-context —— 一份根目录 `CONTEXT.md` + `docs/adr/`，架构决定走 ADR。See `docs/agents/domain.md`.
