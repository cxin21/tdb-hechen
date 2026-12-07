# ADR-0037：生活四栏从卡面常驻改成按话题取一条

- 状态：已采纳（2026-12-07 落地）
- 取代：无（在 ADR-0028 的卡结构上收缩一节，不推翻）
- 关联：ADR-0032（注入面只给数据与时点）、ADR-0033（性格段改行为事实）

## 背景

第一性原理诊断（用户 m02726）问「生活是什么」。当时的答案是：她的生活只出现在两个地方——

1. 稳定段（`<persona-card>`，6 小时冻结）里的一节「你的生活」，由 `soul-prompt.ts` 的 `lifeSection` 渲染；
2. 每轮处境行里的一行 doings 回落。

两个问题：

- **不被话题触发。** 稳定段是常驻装饰：她说喜欢吃白米饭，可当用户聊到吃饭时，那一节并不会因为
  「这轮在聊吃的」而更靠前，也不会被单独取出来——它只是在卡面某处躺着。
- **读不到新行。** 卡 6 小时才换一次。她今天新说的一句口味，最晚要等 6 小时才可能出现在注入面；
  而卡面还有字数上限，四栏 × 三条会把更该被读到的东西挤掉。

同时，稳定段那份生活节与「行为事实节」（ADR-0033）在同一条流水线上有同一个病：**低分辨率的摘要
覆盖模型自己的判断**（用户 m01467）。生活节末尾那句「这些是你自己的日子。提到吃饭、发消息、出门
的时候自然带出来，不用每次都讲」就是一句指令——它替模型决定「什么时候该想起生活」。

## 决定

1. **稳定段删掉「你的生活」整节。** 渲染顺序从九节变七节（身份 / 样子 / 说话习惯 / 绝对禁止 /
   记忆 / 对方 / 最后自检）。理由与 W1 相同：同一批事实印两遍时，模板句会盖过原话。
2. **生活改成每轮按话题取一条。** 新增 `MemoryCore/src/core/soul/life-note.ts`：
   `selectLifeNote(rows, { focusText })` 从 active 行里挑一条与本轮原话共同词最多的事实，
   渲染成 `## 【你最近在过的日子】` + 一行 `- MM-DD · 你自己说过，喜欢：<陈述>`。
3. **没有话题关联就不注入。** 共同二字词为零时返回 null，不做「退回最近一条」的兜底。
   生活是被想起的，不是常驻的：一条跟本轮无关的口味，对模型是噪音，还会从记忆段抢预算。
4. **只收三栏：likes / dislikes / routine。** doings 不进——它装的是工作口径的「这两天在弄什么」，
   已由 `turn-state-assembler` 的处境行承担；再进生活段就是同一件事说两遍。
5. **沿用同一张工作口径词表。** `soul-prompt.ts` 里剔工作行的 `WORKISH` 正则整条搬进 `life-note.ts`，
   覆盖面不变（生产实测那批行是抽取时连工作一起收进来的）。
6. **把 focusText 接到两条路由。** `assembleSoulTurn` 从 W1 起就有 `focusText?` 但一直没人传：
   POST `/v3/soul/turn` 传本轮 `message`，GET `/v3/soul/turn` 传 `?focus=`（面板与回溯用）。
7. **段落可选，空节不占位。** `sections` 从 `{ character }` 扩成 `{ character?, life? }`；
   两段都空时整个 `sections` 缺席，插件侧拿到的是「没有这一段」而不是空字符串。
8. **插件侧按 character → life → state → emotion 拼。** 生活段紧跟性格段（都是「她是谁」），
   排在处境行之前——处境行讲的是此刻在做什么，生活讲的是她过什么日子。

## 为什么不选别的

- **保留卡面生活节、另外加一条每轮生活**：同一批事实两处出现，模型会读到两遍，且冻的那份会
  与热的那份冲突（卡说三条，这轮说另一条）。A2（一个事实一个权威源）不允许。
- **每轮固定注入一条「最近的生活」**：解决了新鲜度，没解决相关性。用户聊代码时报一句她喜欢白米饭，
  等于把生活段变成新的装饰。
- **用向量相似度挑生活行**：多一次 embedding 调用（每轮），且生活行都是短句，二字词重叠在这个长度上
  已经够分辨「这轮在聊吃的」与「这轮在聊部署」。先用最便宜且可解释的那个。
- **把生活行做成 `memory_recall` 可查的一类**：把「她过什么日子」混进「用户说过什么」，
  召回精度会掉；生活是人格素材，不是用户事实。

## 判据

- **A1（只给数据与时点）**：注入行只有日期、栏名、她自己的陈述；没有「综合分析」、没有「该在什么
  时候提起」这类指令。负控：给一段带两句结论的输入，渲染输出里不得出现结论词。
- **A2（一个事实一个权威源）**：稳定段不再出现「你的生活」；`soul-prompt.ts` 里 `lifeSection` 零残留。
- **A3（可观测下游）**：`selectLifeNote` 返回的 `overlap` 与 `lifeId` 进 trace（本轮为什么是这条）；
  插件侧 `sections.life` 缺席时不得补空串。
- **A4（相关性闸真的闸）**：焦点文本与本轮无关时返回 null——变异负控：把 `overlap === 0` 的跳过删掉，
  用例必须转红。
- **A5（确定性）**：同分时按 `life_id` 字典序，不看 store 返回顺序（A4r4 那类「选谁看运气」的坑）。

## 后果

- 注入面少一节常驻文案（稳定段约 100–300 字），每轮最多多一行（≤80 字）。
- 生活只在话题命中时出现。这是有意的：她不会每轮都汇报自己爱吃什么，但聊到吃的时候会想起。
- 卡面 `blocks.life`（面板回显）不受影响——那是审计面，不是注入面。
- 生活行的写面完全不变：`agent-life-maintenance` 仍按原四栏维护，退休策略不变。

## 落地清单

- `MemoryCore/src/core/soul/life-note.ts`：`selectLifeNote` / `renderLifeSection` / `cleanLifeStatement`；
  常量 `LIFE_NOTE_MAX_CHARS=80`、`LIFE_NOTE_FIELDS`。
- `MemoryCore/src/core/soul/soul-prompt.ts`：删 `lifeSection` 与 sections 数组里的调用，空卡 warning 文案改七节。
- `MemoryCore/src/core/soul/card-service.ts`：`SoulTurnAssembly.sections` 扩成 `{ character?, life? }`；
- `assembleSoulTurn` 读 `listSoulAgentLife`（独立 fail-open）并渲染生活段。
- `MemoryCore/src/gateway/soul-turn-endpoint.ts`：POST 传 `focusText: message`，响应回填 `sections.life`。
- `MemoryCore/src/gateway/soul-card-endpoint.ts`：GET 读 `?focus=`。
- `dsh-plugin/src/{memory-client,persona-card,index}.ts`：`sections.life` 透传（可选字段，旧 Core 不返回时不补）。
- 标记表两侧：`## 【你最近在过的日子】`（`injection-guard.ts` 与 `injection-markers.ts`）。
- 文档：`docs/soul-self-maintenance.md` 5.62。
