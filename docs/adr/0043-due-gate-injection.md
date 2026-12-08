# ADR-0043 到期的事要进注入面：soul_goals.due_at 一直有列没人读

- 状态：已采纳（2026-12-08）
- 相关：ADR-0032（注入面只给数据与时点）、ADR-0041（desire 层）、ADR-0043 的对偶面 open-loop.ts、docs/soul-self-maintenance.md §5.66

## 背景

注入面的「未完的事」只认 `soul_promises` 的 open 行，且按 `updated_at` 活跃窗 + 话题共词取条。而「该发生了」这件事从来没进过提示词：

1. `soul_goals.due_at` 列一直存在（soul-event-ddl.ts:269），`listSoulGoals` 早就支持 `dueBefore` 过滤，写侧 `runGoalMaintenance` 还专门做过「due_at 过期 → blocked」的状态机——**只有注入面不读它**；
2. 结果：一个「十天后对账」的目标可以一直 active 且到期，而尾巴里只有那句不带日期的承诺原话，模型没有任何时点可依；
3. 仓内 `dueAt`/`due_at` 在注入相关代码里零命中——这不是取舍，是漏接。

## 决定

1. 新增纯函数 `dueOpenLoopLines(rows, now)`（card-service.ts）：把 `kind` 为 plan/commitment 且 `due_at` 可解析、`<= now` 的行渲染成 `- MM-DD 到期：<逐字 title>`。
2. 行形与「未完的事」同一面，不另立标题：同一件事不两处印（ADR-0032 的推论）。到期行排在活跃窗旧事之前——它比旧事更急。
3. 只给时点与原文，不写「已逾期 / 失信 / 该兑现了」这类判词。判词是结论，模型手里有日期，它自己会判断（open-loop.ts 同一口径）。
4. desire 不参与：`deriveDesires` 产出的 `due_at` 恒为 null，且愿望没有到期日这件事本身是语义正确，不看时钟。
5. 上限 2 条，超出交给尾巴的整体预算裁；`due_at` 不可解析的行直接丢，不猜。
6. 读失败（无读面 / 抛错）当这轮没有到期的事，不影响其他段——与 openLoops 的 fail-open 同一条规矩。

## 为什么不选别的

- 不新建 `soul_due` 表或 `due_at` 列：列和读面都在，缺的只是接线；多一张表就多一处要衰减、要归档的写侧负担。
- 不在 `open-loop.ts` 里合并：那个函数只看 promises 的形状（content/updatedAt），让它去认 goals 的 kind 与 due_at 会把两个账本的口径搅在一起。
- 不在尾巴新增一节「## 期待」：尾巴已经七段，再加一段就是让模型在两处读同一件事，且 segment 预算会被抢。

## 判据

- P1 过期的 plan → 输出 `- 12-18 到期：答复先给结论`；行内不出现 逾期/违约/失信/过期；
- P2 未来时刻不提前念；
- P3 desire、不可解析的 due_at、空 now 都不参与；
- P4 最多 2 条；
- P5 装配层：库里有到期行 → `/v3/soul/turn` 文本含该行；没有 → 文本不含「到期：」。

## 后果

- 每轮多一次 `listSoulGoals({status:active, dueBefore:now, limit:6})`（fail-open，读不到等于没有）；
- 到期行不记「念过」，同一件事会连续多轮出现直到被关闭或改期——这是故意的：时点事实不是一次性通知；
- 已知边界：这是「期待被说出来」，不是「主动开口」（插件没有外发路径，见 ADR-0042 边界）。

## 落地清单

- [x] MemoryCore/src/core/soul/card-service.ts：`DUE_LINES_MAX` / `dueStampOf` / `dueOpenLoopLines`，openLoops 之后的 fail-open 段
- [x] 测试 __tests__/due-injection.test.ts（到期形态与判词禁令、未来、desire/不可解析/空 now、上限、装配集成）
- [x] 变异负控：`dueOpenLoopLines` 恒返回空 → 3 例转红，恢复即绿
- [x] docs/soul-self-maintenance.md §5.66 + AGENTS.md 决策链

## 更正（2026-12-08，评测台抓到）

本节的决定「读 listSoulGoals({status:active, dueBefore:now})」在真实 tick 下永远读不到行：
goals.ts 的时间段会把 active 且已过期的 plan 降成 blocked（reason 前缀「过期未兑现：」），
于是这行在它唯一该出现的时候（第一次 tick 之后）被自己的状态机挡在门外。函数级与装配级用例都没抓到，
因为装配级用例手插的是 active 行。

改法：读面按 active 与 blocked 两档各读一次、按 goal_id 合并；到不到期只由 due_at 判，
状态只表示这条目标是否还挂在账上。判据与形态不变（仍无判词、仍上限 2 条）。
判别力由 ADR-0045 的评测台 H2/H5 承担：收回 active-only 即转红。