# ADR-0049：同一件事第 N 回了（recurrence）

- 状态：已采纳
- 日期：2026-12-08
- 关联：ADR-0046（改口：前后不同）、ADR-0033（行为事实：带时刻原话）、ADR-0047（显著性衰减）、ADR-0045（评测台）

## 背景

到上一轮，注入面已经能回答两个问题：同一件事上说法变了没有（ADR-0046），事情多重（ADR-0047）。它回答不了第三个：**这件事是不是又发生了一次**。

人判断一个人靠两条腿一起走：说法变没变、事情第几回。只有第一条时，模型看到三次相同的失误会当成三次孤立事件，每次都用同样的力气回应；看到「第 3 回」，它才会换做法。

对标取证（口径要说明）：Generative Agents 的反思是「累积重要性过阈值 → 让模型生成洞见句」（`reflect.py`：`generate_insights_and_evidence`），没有可数的重复行；Zep/Graphiti 是双时态边失效、Mem0 是 ADD/UPDATE/DELETE/NOOP、MemGPT 是分层驱逐（前序 research-bench 审计结论）。四家都没有「同一对象第 N 回 + 日期串」这种行。这条是空白处的补位，不过它也是最容易被写成判词的一条（「你总是」「屡教不改」），所以判据里专门有一条机检词表。

## 决定

1. 新增 `MemoryCore/src/core/soul/recurrence.ts`（纯函数，不写库）：
   - `RECUR_WINDOW_DAYS = 90`、`RECUR_MIN_COUNT = 3`、`RECUR_MAX_LINES = 1`、`RECUR_LINE_MAX_CHARS = 180`、`RECUR_OBJECT_MAX_CHARS = 32`。
   - `selectRecurrences(episodes, { now, windowDays?, minCount?, limit? })`：at 可解析且不晚于 now；年龄 ≤ 90 天；object 去空白后非空；按 `object + kind` 分组，命中数 ≥ 3 才算重复。排序：次数降序 → 最近一次降序 → object 字典序。
   - `renderRecurrenceLine`：`- 「注入预算」这次是第 3 回：11-08、11-28、12-06`；超过六次只留头两个与末三个（行要能读，不要变日志）。
2. 分组键必须含 kind：同一句 object 落在闲聊与事故里不是同一件事，合并计数会造出假的「第 N 回」。
3. 注入位置唯一：`turn-state.ts` 的重复行排在改口行之后。顺序有语义——先看说法变没变，再看事情第几回；反过来模型会先拿到计数再去看说法。
4. 与改口共用同一次事件读（`card-service.ts` 里 `listSoulEpisodes({limit: 400})` 读一次，两处用同一份）：两条腿同源，分开读会在并发写下判不同快照。
5. 只给次数与日期，不写判词：词表机检（总是/屡教不改/又犯/老毛病/必须/赶紧/你应该）。

## 为什么不选别的

- **同一 object 不分 kind**：把「聊天里说过一次」和「事故里错一次」数成一类，第 3 回很可能是假的。
- **次数阈值做成 2**：两次还只是「第二次」，人不会因此改变做法；阈值 2 会让几乎所有对象都进注入面，把尾巴变成统计表。
- **把「第 N 回」交给模型自己数**：模型手里只有本批注入的 6 条行为事实，数不出窗口外的次数；这一层必须由确定性的账来数。
- **给重复行加极性/情绪**：违 A3（注入面不给结论）。

## 判据（可机检）

- R1 覆盖：窗口内同一 (object, kind) 出现 ≥3 次 → 下一次 `/v3/soul/turn` 尾巴出现该行，次数等于实际条数。
- R2 保守：只出现 2 次不得出现（评测台用两条的对象兜）。
- R3 窗口：超 90 天的旧账不参与计数。
- R4 不数未来：at 晚于 now 的不算。
- R5 分组正交：同 object 不同 kind 不合并。
- R6 上限：一次最多一条；日期超过六个折叠成 `…`，单行 ≤ 180 字。
- R7 无判词：行内不得含 总是 / 屡教不改 / 又犯 / 老毛病 / 必须 / 赶紧 / 你应该。
- R8 幂等：同一批事件 + 同一 now，两次调用逐字相同。

## 后果

- 尾巴可能同时出现「改口行」与「重复行」，两行讲同一 object 时读者能自己合成「说变了、事还在犯」——这正是要的，但不合并成一句结论。
- 90 天窗口 + 3 次阈值都比较保守：评测台里其它场景（改口两条、显著性两条）都不会被误判成重复。
- 不新增存储：完全由 `soul_episodes` 派生。

## 落地清单

- `MemoryCore/src/core/soul/recurrence.ts`（新增）
- `MemoryCore/src/core/soul/__tests__/recurrence.test.ts`（12 例）
- `MemoryCore/src/core/soul/turn-state.ts`：`recurrenceLine` 槽位（改口之后）
- `MemoryCore/src/core/soul/card-service.ts`：与改口共用一次事件读
- `MemoryCore/src/core/soul/__tests__/soul-eval-harness.test.ts`：场景 H（三回）
- 待补：本轮外部对标只核了 Generative Agents 的 reflect.py 与前述审计，未跑新的系统性对标；下一轮若要写进对外文档，需要补 Zep/Mem0 的一手源码取证。
