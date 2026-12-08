# ADR-0051：上一次是什么话把她讲通的（被说服）

- 状态：已采纳
- 日期：2026-12-08
- 关联：ADR-0046（改口）、ADR-0049（重复）、ADR-0033（行为事实）、ADR-0045（评测台）

## 背景

改口（ADR-0046）看的是「她自己前后变了没有」；重复（ADR-0049）看的是「这件事第几回了」。两条都不回答一个更实用的问题：**上一次是哪句话把她说通的**。

这个问题对人有用，是因为它直接决定下一次怎么说：如果上次是「先摆数据」才讲通，那这次再讲一遍立场没有意义。仓内数据其实一直都在——`soul_episodes` 同时有 `userStance`（对方当时说什么）与 `agentStance`（她当时说什么），但从来没把两侧并置起来看过。

对标口径：Generative Agents、Zep/Graphiti、Mem0、MemGPT 的检索都只做「与当前 query 相似」，没有「历史上一次成功说服」这种跨侧配对。这条属于空白处补位。

## 决定

1. 新增 `MemoryCore/src/core/soul/persuasion.ts`，纯函数，只读事件不改库：
   - `PERSUASION_WINDOW_DAYS = 90`、`PERSUASION_MAX_LINES = 1`、`PERSUASION_LINE_MAX_CHARS = 260`、`PERSUASION_QUOTE_MAX_CHARS = 60`、`PERSUASION_OBJECT_MAX_CHARS = 32`
   - `PERSUASION_OBJECTION_MARKERS`（对方反对的闭集）：不行 / 不对 / 不同意 / 不认同 / 没必要 / 有问题 / 反对 / 别这么 / 不该
   - `PERSUASION_ACCEPT_MARKERS`（她接受的闭集）：你说得对 / 你说对了 / 有道理 / 按你说的 / 你对了 / 确实该 / 接受 / 我改 / 改成你说的
   - 导出 `selectPersuasion(episodes, {now, windowDays?, limit?})` → `PersuasionShift[]`、`renderPersuasionLine(shift)`、`persuasionLines(episodes, opts)`
2. 配对条件（全部满足才算，宁缺勿滥）：同一 `object` 逐字相等；反对原话来自 `userStance` 且带闭集反对词；接受原话来自 `agentStance`（`agentStanceFull` 优先）且带闭集接受词；接受时刻**严格晚于**反对时刻；两端都在窗口内且不晚于 now；两段原话不得逐字相同。
3. 反对前件取「接受之前最近的那一条」——最近的才具备因果可能；取最早那条会把两个月前的旧争执接到今天的接受上。
4. 去重键 `object|objectionQuote|acceptQuote`，不含 now：同一对原话连跑两次逐字相同（幂等）。
5. 行骨架：`- 关于「obj」：MM-DD HH:mm 他说「A」 → MM-DD HH:mm 你说「B」`。时刻用本地时区（与 ADR-0033 的 behaviorStamp 同口径）。
6. 注入位置：`turn-state.ts` 的 `persuasionLine` 槽位，排在改口与重复之后——它比这两条更远一层（回顾一次沟通过程）；预算不够整行丢，不截半句。`card-service.ts` 与改口/重复共用同一次 `listSoulEpisodes({limit: 400})`，三条腿同源（分开读会在不同事件快照上判同一批数据）。

## 为什么不选别的

- **判「说服有效」并给结论**（「你上次说得有道理」）：违 A3 铁律，注入面只给数据与时点。
- **用模型判是否被说服**：成本高、不可复现；标记是闭集就能判，闭集外一律不认，比概率判定更保守。
- **把对方立场整段念出来**：行会膨胀到三百字以上，且与改口行重复度高；两段原话足够模型读语气。
- **合并进改口模块**：判定轴不同（改口是同侧前后变，这条是跨侧影响），合并会让标记表与去重键互相污染。

## 判据（可机检）

- P1 同 object 且方向正确：他 11-20 说「不行」，她 11-22 说「你说得对」→ 一行；反过来（接受在前）→ 零行。
- P2 闭集关门：只有「嗯」「好」这种附和 → 零行；对方只陈述顾虑（不带反对词）→ 零行。
- P3 同件才算：object 不同（注入预算 vs 注入召回）→ 零行。
- P4 最近的反对：同一 object 多次反对 + 一次接受 → 前件取最近那条。
- P5 窗口与未来：超 90 天、或时刻在未来 → 零行。
- P6 幂等：同一批事件、不同 now，两次输出逐字相同。
- P7 不泄判词：行里只有两个时刻与两段原话，不含「被说服 / 说服了 / 打脸 / 自相矛盾」等评价词（骨架比对到模板字符）。
- P8 预算：整行放不下就丢，不截半句（turn-state 层保证）。

## 后果

- 尾巴多了一条只在「历史里真有跨侧反转」时才出现的行；没有这种历史时零成本、零输出。
- 与改口行可能同时出现（一个看自己、一个看对方影响），这是刻意的：两条回答不同问题，不构成重复。
- 不新增存储、不新增读、不新增 tick 工作。

## 落地清单

- `MemoryCore/src/core/soul/persuasion.ts`
- `MemoryCore/src/core/soul/turn-state.ts`：`persuasionLine?` 槽位 + 最后一位 push
- `MemoryCore/src/core/soul/card-service.ts`：`persuasionLines(episodeRows, …)[0]`
- `MemoryCore/src/core/soul/__tests__/persuasion.test.ts`（13 例）
- `MemoryCore/src/core/soul/__tests__/soul-eval-harness.test.ts`：场景 J
