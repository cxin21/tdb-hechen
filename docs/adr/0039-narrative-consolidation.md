# ADR-0039：叙事巩固——重述章与会话内的自我修订

- 状态：已接受（存储、派生层与巩固执行器均已落地，并已接进 worker tick）
- 日期：2026-12-07
- 关联：ADR-0028（人格卡 v3）、ADR-0032（注入面只给事实）、0034（情境叙事是注入单位）

## 背景

叙事层（soul_narrative）原来只有一条写路径：按自然周重算，哈希变了就 version+1 并 supersede 上一版。
这带来两个问题：

1. 没有任何「事后回看」的入口——她不能对已经翻过去的那一周说「我现在的看法变了」，因为每 tick 的周重算会把重述覆盖掉。
2. 重算与重述在库里长得一模一样（都是 status=superseded + supersedes_id），读侧无法区分「这周又算了一遍」与「我改写了对那段时间的说法」。

## 决定

1. **不新增 status**。soul_narrative 的 CHECK 只有 active / superseded，mapSoulNarrativeRow 会把第三态归一成 active——退役章会继续进注入面。改用 superseded + 既有 supersedes_id，另加 revision_kind 列区分 weekly 与 retrospective_revision。
2. **重述章锁定该周**：deriveNarrativeChapters 跑周重算时，如果该 period 的 active 章 revision_kind=retrospective_revision，就跳过（skippedRevised+1）。否则刚写好的重述会在下一个 tick 被周重算冲掉。
3. **幂等键不含 now**：consolidateKey = consol: + tenantTag + windowStart + windowEnd + evidenceHash16。evidenceHash = sha1(排序后的 episode 引用 + 排序后的 chapter#version#hash)。同一批证据重跑得到同一个键，靠唯一索引短路，不靠时间。
4. **两道闸**：BEGIN IMMEDIATE 内先查 soul_consolidate_run 短路，再由唯一索引兜底。
5. **冷却 30 天**：同一 target_chapter_id 两次重述至少隔 30 天（查 soul_consolidate_run 的 MAX(at)）。修订不该是每轮都能干的事，否则「我现在的看法」会变成噪声。
6. **证据必须回指**：>=2 条，且用 readSoulEpisodeIdsByIds 做 IN 精确校验（不用窗口集合，窗口滚动会误杀窗口外的合法证据）。
8. **冷却从「上次成功」改成「上次尝试」**：`latestSoulConsolidateRunAt` 不过滤 `outcome`，被拒也算——否则模型交不出合格输出时会退化成每 tick 重烧一次调用；「别重复写章」仍由唯一键兜。
9. **被拒的账一次一键，且先模型后占键**：`rejected` 行的 `consolidate_key` 是 `key + "|r" + sha1(now).slice(0,8)`，绝不与成功键同名——否则那条空壳行会让 30 天后的重试永远判 `duplicate`。顺序也定死：先调模型、拿到结果再占键写章，`created` 的账必须指向真实存在的章。
7. **自我模型提案单独一张表**：soul_self_model_proposal（pending/promoted/rejected/expired），kind 限 preference / boundary，至少 2 个独立日印证才可晋升。提案不进注入面——注入面只给可核对的事实（ADR-0032）。

## 为什么不选别的

- 不选「加 status=retired」：CHECK 改不了，且 mapSoulNarrativeRow 会把未知状态当 active，退役章反而常驻注入面。
- 不选「重述就直接 UPDATE 旧行」：append-only 账本是这个仓库的底线，改写历史等于让审计失效。
- 不选「用 created_at 做幂等键」：同一批证据在不同时刻重跑会各写一次，run 表就失去了「这件事只做一次」的意义。

## 判据

- C1 注入面不出现结论词（沿用 narrative 的 NARRATIVE_CONCLUSION_WORDS）。
- C2 重述行必须 >=2 条真证据回指，缺一条就不写。
- C3 双时点（章节周期 + 重述发生时刻）缺一不注入。
- C4 删掉 revision_kind 分支，周重算覆盖重述的用例必须转红。
- C5 不新增注入 marker（重述行仍在稳定段「最近的变化」块里）。

## 后果

- soul_narrative 多 6 列，新增两张表与三个索引（幂等、冷却、提案）。
- 周重算与重述从此可区分，「这周又算了一遍」不再伪装成「我改了看法」。
- runner 已接进 tick：生产会真的读模型并写重述章，注入面据此出现重述行（行渲染还要求 `evidenceIdsByChapter` 映射，见 C2）。

## 落地清单

- MemoryCore/src/core/store/soul-event-ddl.ts：6 条 ALTER + 部分唯一索引 + soul_consolidate_run + soul_self_model_proposal。
- MemoryCore/src/core/store/soul-consolidate-store.ts：run 表与提案表的读写（含 INSERT OR IGNORE 幂等）。
- MemoryCore/src/core/soul/narrative.ts：revision_kind 派生、重述周锁定、skippedRevised 记账。
- MemoryCore/src/core/soul/consolidate-run.ts：巩固执行器（章节扫描 → 证据门 → 先调模型 → 占键 → 写重述章 → 记账与提案）。
- MemoryCore/src/core/soul/worker.ts：叙事段之后调用，`report.consolidate` 回报 `{outcome, code}`。
- MemoryCore/src/core/lifecycle/lifecycle-scheduler.ts：`deps.llmRunner` 存在时构造 `createConsolidator`。