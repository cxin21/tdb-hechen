# ADR-0044 desire 写侧接进 tick：读面一直在，写面从来没跑过

- 状态：已采纳（2026-12-08）
- 相关：ADR-0041（desire 层与强度衰减）、ADR-0036（事件发现）、docs/soul-self-maintenance.md §5.66

## 背景

`intent-maintenance.ts` 早已导出 `deriveDesires` / `closeDesires` / `intentTurnLine`，卡面也在 `card-service.ts` 里读了 `intentTurnLine(listSoulGoals(...))`——但生产路径上 `soul_goals` 里**从来没有 kind=desire 的行**，因为 `deriveDesires` 与 `closeDesires` 全仓没有生产调用点（只有 `intent-maintenance.test.ts` 引用）。读侧那半截因此恒空：注入面的「在往哪儿使劲」段结构性不可能出现。

## 决定

1. `runGoalMaintenance` 的候选集合改为 `deriveGoals(...)` 与 `deriveDesires(episodes)` 的并集——愿望句走同一条候选循环（无 promiseRef，自然跳过承诺挂靠），账本、依赖边、状态机全部复用。
2. 候选循环之后、working 锚之前新增第 4 段：对 `byId` 里全部 active desire 跑 `closeDesires({rows, episodes})`，逐条 `doTransition`：
   - 同一句已在承诺层记账（kind=commitment 同句）→ `done`，reason「升格成承诺，同一句话不印两处」；
   - 后来有带撤回词且共享 ≥1 中文二字词的事件 → `abandoned`，reason「他自己收回了这句话」。
3. `closeDesires` 必须拿到**全部** live 行（含 commitment / plan），只传 desire 行会让升格判定永远空转。
4. 关账事件 id 用 `desire-close:<sha1(goalId|outcome)[0..16]>`：一次判决一条，重复 tick 不会写重复账（事件表按 id 幂等）。
5. `GoalMaintenanceResult` 增 `desireClosed`；读侧零改动——注入面自动开始有内容。

## 为什么不选别的

- 不在 worker 里另开一段 maintenance：desire 与目标共用同一份 episodes 与同一次账本写入，分开跑等于把「同一句话两个账本」重新引回来；
- 不用 promise 层直接造 desire 行：承诺已经由 `deriveGoals` 从 PROMISE 白名单长成 goal，再叠一条 desire 就是同一句话说两遍，`closeDesires` 的升格判定正是为此存在；
- 不让 desire 参与 `due_at` 状态机：愿望没有到期日（见 ADR-0043 决定 4）。

## 判据

- P1 愿望句原话 → `soul_goals` 出现 kind=desire 的 active 行，`why` 是那条 episode 的标题；
- P2 同句 commitment 存在 → 下一次 tick 后 desire 变 `done`，且账本有 `desire-close:` 前缀事件；
- P3 后续撤回事件（晚于 updated_at、共享二字词）→ 变 `abandoned`；
- P4 没有撤回也没有升格 → 保持 active（只有 60 天龄期能让读侧闭嘴，那是显示门不是状态门）。

## 后果

- 愿望句现在真的会进库，`soul_goals` 的增长速率上升；读侧强度门（0.35）与 60 天龄期负责让它退场；
- 升格/撤回判定是确定性的（同句相等 / 词共现），宁可漏判也不误关——误关会让一个真愿望永久消失；
- 互引：`goals.ts` 顶层 import `intent-maintenance.js`，而后者早已 import `goals.js` 的 `goalIdFor`/`stripEnvelope`；两模块顶层均无执行副作用，Node ESM 循环成立（仓内已有先例）。

## 落地清单

- [x] MemoryCore/src/core/soul/goals.ts：候选并集、第 4 段 closeDesires、`desireClosed`
- [x] 测试 __tests__/goal-desire.test.ts（真实临时库，四例）
- [x] 变异负控：候选去掉 `deriveDesires` → 4 例全红；`closeDesires` 换空数组 → B/C 两例转红；恢复即绿
- [x] docs/soul-self-maintenance.md §5.66 + AGENTS.md 决策链