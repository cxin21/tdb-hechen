# ADR-0041：desire 层——「她最近在往哪儿使劲」

- 状态：已接受
- 日期：2026-12-07
- 关联：ADR-0032（注入面只给事实）、ADR-0033（行为事实）、ADR-0037（生活按话题取一条）

## 背景

soul_goals 的 kind CHECK 早就含 desire（soul-event-ddl.ts:262），但 deriveGoals 只产 commitment 与 plan。
也就是说：desire 是声明了没人写的空槽——她有四轴漂移、有情绪、有心境、有生活，唯独没有「我想干什么」。

## 决定

1. **激活既有 kind=desire，不新建表**。目标层的生命周期（owner / status / valid_from / 证据回指）已经齐了，再开一张表等于复制一遍状态机。
2. **派生走二次判断，不改 L1 提示词**。L1 的分类是给事件池用的，改它会连带改变事件池分布与槽位判读输入。desire 只在同一批 episode 原话上按 I1–I8 再过一遍（intent-extract.ts）：第一人称、宾语非第二/第三人称、有将来指向、无承诺词、无计划词、无撤回词、非疑问、必须有逐字 quote（<=56 字，超了不记而不截断）。
3. **desire 永不 done**。它只有三条关闭路径：撤回（abandoned）、升格成承诺（done，reason=promoted）、遗忘（超过 60 天不再注入，行仍在库里）。「我想学做面」不该因为某天做了一碗面就被标成完成。
4. **强度随时间衰减**：半衰期 21 天，注入门 0.35，最大年龄 60 天。方向是会被新方向挤掉的，不是永久标签。
5. **注入两处，同一批门禁**：每轮尾巴一行（intentTurnLine，形如「在往哪儿使劲：<逐字 title>（MM-DD 你说过）」，紧跟心境之后，放不下整行丢）；成节渲染（renderIntentSection，标题「## 【你最近在往哪儿使劲】」，最多 2 行、160 字上限、单行 76 字上限）。
6. **focus 排除 desire**：buildWorkingState 的「在做」不再选 desire（goals.ts:450）。同一句不能既当「在做」又当「往哪儿使劲」——这是注入面铁律（同一批事实只印一处）。

## 为什么不选别的

- 不选「让 L1 直接抽 desire」：L1 的分类决定事件池形状，改它会让已有槽位判读的输入分布漂移，代价远大于收益。
- 不选「把方向写成形容词」（如「好奇」「进取」）：那是结论。注入面只给「她说过的那句话 + 时刻」，判断权留给模型（ADR-0032）。
- 不选「desire 也进稳定段」：稳定段在会话开头注入一次，方向会过期；尾巴每轮重算，才跟得上衰减。

## 判据

- I1–I8 每条都有负例（intent-maintenance.test.ts），改判据必红。
- 强度门的变异负控：删掉门禁判断后，「强度低于 0.35 不注入」这条必须红。
- 尾巴接线（card-service.ts assembleSoulTurn 读 listSoulGoals → intentTurnLine）有集成用例：库里有通过门禁的 desire 时尾巴出现方向行；读库抛错时整行不写且不影响心境。
- 同一句不两处：goals.ts 的 focus 用例保证 desire 不出现在「在做」。

## 后果

- 每轮多一次 listSoulGoals（limit 60），fail-open 不影响其它段。
- 尾巴 400 字预算里多一行（约 30 到 76 字），放不下就整行丢，绝不截半句。
- intent-extract 的判据是确定性字符串判断，没有相似度阈值：同一句话只有一个答案，重跑结果一致。

## 落地清单

- MemoryCore/src/core/soul/intent-extract.ts：I1–I8 判据与证据句抽取。
- MemoryCore/src/core/soul/intent-maintenance.ts：deriveDesires / closeDesires / intentStrength / pickIntentLines / intentTurnLine / renderIntentSection。
- MemoryCore/src/core/soul/turn-state.ts：intentLine 进尾巴（心境之后、未完的事之前，整行丢）。
- MemoryCore/src/core/soul/card-service.ts：assembleSoulTurn 读目标并渲染。
- MemoryCore/src/core/soul/goals.ts：focus 排除 desire。