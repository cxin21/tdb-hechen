# ADR-0048：快到了的事提前一句（due-soon）

- 状态：已采纳
- 日期：2026-12-08
- 关联：ADR-0043（到期的事到期后念）、ADR-0019（未完的事）、ADR-0032（注入面只给数据与时点）、ADR-0045（评测台）

## 背景

ADR-0043 只用 `due_at <= now` 判「该发生了」。这条路补上了「到期之后」，但人的行为在到期之前就变了：明天要交的东西，今天心里就压着。只念已到期，等于这个系统对时间只理解过去、不理解将来——它永远在事后提醒，从不提前。

复核实证（本轮 grep）：`soul_goals.due_at` 由 `goals.ts:320` 的 `parseGoalDueAt(args.dueSource ?? title, args.at)` 写入（plan 的白名单候选里带时间表达就会落到列上），读面 `listSoulGoals` 已支持 `dueBefore` 过滤。也就是说：**写入、列、读面全都在，缺的只是「窗口内」这一段读与渲染**。

## 决定

1. 新增 `MemoryCore/src/core/soul/due-soon.ts`（纯函数，不写库）：
   - `DUE_SOON_WINDOW_HOURS = 24`、`DUE_SOON_MAX_LINES = 2`、`DUE_SOON_LINE_MAX_CHARS = 90`、`DUE_SOON_TITLE_MAX_CHARS = 40`。
   - `selectDueSoon(rows, { now, windowHours?, limit? })` 四条硬条件：`due_at` 可解析；`due_at > now`（已到期的归 ADR-0043，不重复念）；`due_at - now <= 窗口`；`status` 不是 `done`/`abandoned`（`blocked` 仍念——它还没做完）。排序 `leadMs` 升序 → `goal_id` 升序，保证同输入同输出。
   - `renderDueSoonLine`：`- 还有 6 小时：<title>（12-08 16:00 到期）`；不足一小时说「还有不到 1 小时」，不四舍五入成 0。
   - `dueSoonLines(rows, opts)` 一步到位给注入面。
2. 时区口径：时刻一律本地（+08:00）`MM-DD HH:mm`，与行为事实段、改口段同一个口径——注入面里不允许出现第二种时间写法（调研结论 C4）。
3. 注入位置唯一：`card-service.ts` 的 `openLoops` 数组，排在到期行之后、活跃窗旧事之前，共用 `OPEN_LOOPS_MAX` 的切片。不新立段落：它和「未完的事」是同一件事的两个时间视角，另起标题只会让模型读到两条互不相干的提醒。
4. 读面复用 `listSoulGoals({ status: "active", dueBefore: now + 24h })`，在内存里用同一份 `selectDueSoon` 判窗口；`dueBefore` 只是把扫描范围收窄，不承担语义。
5. 只给数据与时点：行里没有「你要」「赶紧」「已逾期」任何判词，判据表 P4 机检。

## 为什么不选别的

- **单独一段「即将到期」**：模型已经有「未完的事」这一格；同一批数据两个标题，只会让它在两处分别作答，且预算各自吃一份。
- **把窗口做成配置**：窗口是口味，不是租户差异；24 小时是「提醒」与「清单」的分界，先钉死，等有真实反例再放开。
- **提前量按目标优先级缩放**：优先级目前是派生常数量（desire 0.45 / plan 白名单固定值），拿它缩放窗口等于用假信号改时间，违 A3。

## 判据（可机检）

- P1 覆盖：`due_at` 在 `(now, now+24h]` 的行，下一次 `/v3/soul/turn` 的尾巴里必出现该行（`还有 N 小时` + 标题）。
- P2 不早念：`due_at > now+24h`（评测台用 3 天后那条 plan）不得出现。
- P3 不重念：`due_at <= now` 只由 ADR-0043 的到期行出现，同一条目标不得同时出现在两处。
- P4 无判词：行内不得含 逾期 / 已过期 / 违约 / 失信 / 必须 / 赶紧 / 你应该。
- P5 幂等：同一批 rows + 同一 now，两次调用逐字相同（去重键与排序都不含随机量）。
- P6 上限：一次最多两条；超宽标题截断，单行 ≤ 90 字。
- P7 收口即消失：目标 `status` 变 `done`/`abandoned` 后不再出现（行仍在库里，账在 `soul_goals`）。

## 后果

- 尾巴多一行「还有 N 小时」，模型第一次在到期之前就知道有东西压着；这与 ADR-0043 的「已到期」形成前后两段，时间轴从「过去」扩到「过去 + 24 小时」。
- `OPEN_LOOPS_MAX` 的预算竞争变紧：到期行 + 提前行最多占 4 行。当前上限足够（评测台实测 7/7 注入召回不受影响）。
- 不为提前行新增存储：它完全由 `due_at` 派生，删掉这一层不会留下脏数据。

## 落地清单

- `MemoryCore/src/core/soul/due-soon.ts`（新增）
- `MemoryCore/src/core/soul/__tests__/due-soon.test.ts`（11 例）
- `MemoryCore/src/core/soul/card-service.ts`：`openLoops` 段拼 `dueSoon`
- `MemoryCore/src/core/soul/__tests__/soul-eval-harness.test.ts`：场景 G（六小时后到期）
- 调研：同类项目（Generative Agents / Zep / Mem0 / Letta）都没有「到期前窗口」注入——这条是空白处的补位
