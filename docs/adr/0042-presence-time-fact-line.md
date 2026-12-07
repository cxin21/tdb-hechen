# ADR-0042 在场感：久别这件事要带得回一个时刻与一句原话

- 状态：已采纳（2026-12-07）
- 相关：ADR-0032（注入面只给数据与时点）、ADR-0033（行为事实带时刻）、docs/design/presence-time.md

## 背景

注入面里原本只有半句「有一阵没听见他」，没有量值、也无法核对。两条取证：

1. 唯一那条带天数的「距上一条 N 天」来自插件进程内的 Map（dsh-plugin/src/scene.ts 的 formatSceneGap），重启或新会话就消失——久别这一档因此结构性漏掉；
2. Core 侧确实算过 silenceHours（turn-state-assembler.ts），但唯一消费者是一个布尔闸（RECONNECT_AFTER_HOURS=2），产物只剩半句不含事实的短语。

事件层其实一直有正确形状：SoulEpisodeQuote{text, role, recordId, at} 与 SoulEpisode.at，只是注入面没有读它。

## 决定

1. 新增 MemoryCore/src/core/soul/presence-line.ts：从事件层取「他最后说的一句逐字原话 + 那个时刻」，渲染成一行事实「上次说话：12-04 21:14「先把结论给我」」。
2. 只认 role=user 的引文。她自己说过的话不是「他来过」的证据，拿它当在场感等于自问自答。
3. 间隔 < 24 小时不说——那一档由插件的场合行交代，Core 不重复同一件事。
4. 时刻按档案时区（东八区）报 MM-DD HH:mm，不跟随服务器本地时区（formatClock 用 getHours() 的老问题不扩散到新行）。
5. 引文超过 30 字只报时刻，不引半句；整行超过 80 字整行丢，不切半句（与 fitSoulPrompt 同一条规矩）。
6. 红线明说别主动开口时，这一行与旧短语一起压掉：红线说的是「先别提这件事」，不是「换个说法提」。
7. 在生产路径替掉旧短语；只有「间隔不足 24 小时但被冷落过」的旧形态保留。

## 为什么不选别的

- 不把天数交给插件算：进程内 Map 一重启就没，注册表里也没有持久化位置；把事实放进 Core 才能跨会话、跨重启。
- 不写「好久没见我了吧」这种心理话术：那是结论与邀功，不是事实（ADR-0032 铁律）。
- 不在尾巴上新增一节：同一件事两处印，模型会挑更像结论的那句。

## 判据

- P1 只认他说的：role=assistant 的行整条跳过；
- P2 时刻按东八区：UTC 08:30 → 11-11 16:30，UTC 20:00 → 次日 04:00；
- P3 不到 24 小时不印；到 24 小时印出时刻与逐字原话；
- P4 引文超 30 字只报时刻；整行超预算整行丢；
- P5 生产装配里：有事件读面且久别 → 处境行含「上次说话：」；无读面 → 整行不写，也不编空话；
- P6 红线含「别主动…」时两者一起压掉。

## 后果

- 每轮多一次 limit 40 的事件读（已在装配内 fail-open，读失败等于没有这一行）；
- 事件表很老、里面积压大量行时，读面靠 limit 保证成本恒定；
- 已知边界：她「主动开口」仍然做不到——插件只在 agent/pre-step 注入，没有外发路径，这一条不在本 ADR 范围内。

## 落地清单

- [x] MemoryCore/src/core/soul/presence-line.ts
- [x] MemoryCore/src/core/soul/turn-state-assembler.ts：port 增 listSoulEpisodes，presence 行排在待办之前
- [x] 纯函数测试 presence-line.test.ts（11 例）+ 装配集成用例（5 例，含无读面与红线）
- [x] AGENTS.md 决策链指针