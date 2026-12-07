---
title: ADR-0036 事件发现的判读换成 LLM，规则退回标签
status: accepted
date: 2026-12-07
deciders: lead
---

# ADR-0036 事件发现的判读换成 LLM，规则退回标签

## 背景

1. **事件发现是纯正则。** `MemoryCore/src/core/soul/episode.ts` 的 `mineEpisodes` 用八张词表把用户发言归进 15 个 `kind`，没命中词表的发言整条不进事件池。生产后果：她的行为证据只剩「下一句回复」一列——两小时的排障长谈、一次失败、一个笑话，只要不含「错/不对/算了」就不算事件。
2. **计票侧早就是 LLM 了。** `MemoryCore/src/core/soul/trait-judge.ts` 的 `createTraitJudge` 只看本轮新增事件、有信息屏障、只投 `±1`。缺的不是判读能力，是它上游的候选面：词表筛掉的东西，再好的判读也看不见。
3. **规则那几十条槽位不能扔。** `appraiseBlameSlots` 用「我上一轮是否自称已修」「我下一条怎么回」判「这句是不是冲我的交付来的」，这是跨轮信号，单次判读拿不到；`taskLike/quoted` 的降级同理。

## 决定

1. **发现由 LLM 判读，规则退回展示标签。** 新增 `MemoryCore/src/core/soul/episode-discovery.ts`：把还没判过的用户原话（带前后各一条助手回复）送一次判读，输出 `recordId → kind` 覆盖表。
2. **只增不改删。** 覆盖表命中时用判读 `kind`，并把规则原判写进 `signals`（`rule:<旧kind>`）与来源戳 `llm:discovery`；判读不能撤销规则已接受的事件。理由：ADR-0033 刚把行为证据接进注入面，删事件等于把刚接好的线抽掉。
3. **规则先跑、判读后覆盖。** 槽位与 `taskLike` 降级全部保留，覆盖只换 `kind` 结论。反过来（判读先、规则兜底）会让已校准的槽位判定倒退。
4. **落库字段仍由同一段代码造。** 标题、证据 id、`speaker`、`affect`、近似去重都在 `mineEpisodes` 里，两条路共用一份——判读只提供「是不是证据、哪一类、关于什么」，不提供任何注入面字段。
5. **增量 + 有界 + 游标尝试即推进。** 游标键 `episodeDiscoveryCursor.<tenantScope>`，值 `at|recordId`，只吃严格晚于它的行；每 tick ≤ 24 轮（`EPISODE_DISCOVERY_MAX_TURNS`）。判读抛错也推进游标：否则一条判读不了的轮次会把发现永久卡住（每 tick 重试同一批），代价是这一批退回今天的规则行为——少记几条，而不是停摆。
6. **长度闸与短句闸都对覆盖行让路。** 短句闸（`raw.length < max(6, verbatimMinChars)`，缺省 8 字）先于覆盖读取，判读最小 6 字——6-7 字的原话会被判读认下、再被闸丢掉，`llmJudged` 也计不到。覆盖行不再受这两道闸约束。
7. **长度闸对覆盖行让路。** `raw.length > 800` 与 `> 400` 两道闸是给粘贴的文档设的；判读已看过这条并认定它是证据，再按长度丢掉等于白判一次。注入面不会因此被灌满：`stanceText` 仍只取标记句（≤160 字）。

## 为什么不选别的

- **让判读直接产出完整 episode（含 title/quote/affect）**：等于把注入面字段交给模型，`affect` 的数值刻度会漂，且两条路各造一份，展示与判读口径迟早分叉。
- **把判读塞进 `trait-judge` 的同一次调用**：判侧有信息屏障（看不见卡、看不见上一轮票），而发现需要「前后各一条回复」的上下文；混在一起会让判侧看到它不该看的东西。
- **先判读、规则只做兜底**：槽位判定的跨轮信号（复发、承认）会全部丢失，已校准的关系史会倒退。
- **不设游标、每 tick 重判整个窗口**：同一批原话被反复判，token 成本随窗口线性增长，且判读结果不稳定时会来回改 `kind`。

## 判据

- **A1 词表外的行为证据能进池。** 实测：`这段时间我更想把精力放在长期结构上，短期数字先不追` 在纯规则下产出 0 条；给覆盖表后产出 1 条 `preference`。同理 `今天下午在楼下走了半小时…` → `daily`。
- **A2 只增不改删。** 规则已接受的 event 在覆盖后仍然存在；`signals` 里同时有规则原信号、`llm:discovery` 与 `rule:<旧kind>`。
- **A3 判读真进了候选面，不只是日志写对。** 判读覆盖必须改变 `mineEpisodes` 的产出（A1 的那条 0→1），而不是只多一行 info 日志。
- **A4 判读失败不阻断。** 判读抛错时本轮退回纯规则（`report.episodeDiscovery.skipped = failed`），人格维护照常走完，游标已推进不会每 tick 重试同一批。

## 后果

- 每个 tick 多一次 LLM 调用（≤24 轮原话、`maxTokens` 32768、`timeoutMs` 60s）。它不吃 `llmCallBudget`——那个预算只约束「我」的改写；与 `traitJudge`/`personProfile`/`agentLife` 同口径。
- `report` 多两组读数：`episodeDiscovery{turns,judged,invalid,skipped}` 是通道账；`llmJudged/llmAdded/llmKindChanged` 是挖掘侧账。两组分开，因为「判了几轮」和「几条因此进池」不是同一层。
- 已知未解：判读只看文本，看不到「这句话之前发生过什么」；跨会话的重复发言靠 `collectDiscoveryTurns` 的会话分组各自判，不做全局去重。
- 已知未解：`object` 由判读给，质量取决于模型；但它是可选字段，抽不出就不写，绝不退回「原文前 24 字」。

## 落地清单

- `MemoryCore/src/core/soul/episode-discovery.ts`（新增）：游标、轮次挑取、prompt、解析、runner 包装、覆盖表。
- `MemoryCore/src/core/soul/episode.ts`：`EpisodeMineOptions.kindOverrides`、`EpisodeMineStats.llmJudged/llmAdded/llmKindChanged`、覆盖应用点与长度闸让路。
- `MemoryCore/src/core/soul/worker.ts`：`deps.episodeDiscovery`、游标读写、`report.episodeDiscovery` 与三个挖掘读数。
- `MemoryCore/src/core/lifecycle/lifecycle-scheduler.ts`：接线 `createEpisodeDiscovery`。
- 测试：`episode-discovery.test.ts`（21 例）、`episode-kind-override.test.ts`（5 例），两条变异负控（800 字闸、助手上下文）。
- 运行手册 `docs/soul-self-maintenance.md` 5.61 节。