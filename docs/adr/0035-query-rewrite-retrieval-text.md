# ADR-0035：召回查询改写——只换检索文本，观测与检索同源

- 状态：已接受（2026-12-07）
- 关联：ADR-0032（注入面只给事实）、ADR-0033（行为证据进注入面）、ADR-0034（情境叙事为注入单位）
- 落地：`MemoryCore/src/core/recall/query-rewrite.ts`、`MemoryCore/src/core/hooks/auto-recall.ts`、`MemoryCore/src/config.ts`

## 背景：召回问题里最贵的一类不是排序，而是「检索词根本不是问题」

1. 原话到检索文本这条路，此前只有 `query-expand` 一道加工：它往 FTS 里加同义词与上位词（词面足迹变宽），
   **向量路一动不动**。而「那这个呢」「为什么」「上次那个」这类短句缺的不是同义词，是**对象**——
   扩同义词只会让「这个」的近义词一起去检索无关内容。
2. 生产 journal 已经证明 expand 在热路上等不到 LLM（`recall.timeoutMs` 缺省 5000ms，expand 帽 300ms，
   只有「缓存命中」与「顶满帽」两个模态）。所以任何「靠 LLM 把问题改好再检索」的方案，都必须先回答
   **帽内没返回时怎么召回**；答不上就是把命中率换成超时率。
3. 记忆碎片化（ADR-0034）之后，检索单元的语义变宽了，但「问题指代不明」这个失败模式没变——
   两件事必须分开修：一个是写入粒度，一个是查询表达。

## 决定

### 1. 只换「检索用的那一个字符串」，语义入口一律仍吃原文

意图判定、时间窗解析、当下时态判定、assistant-recall 路由、结论层（work_fact/scene）候选，全部继续吃 `userText`。
改写的产物只落在两处：`searchMemories` 的首参（FTS 与向量腿共用的检索句）与 `applyRecallRerank` 的 query。

理由：「你之前说」这句话本身就是路由信号（它要触发「回看历史」的召回策略），一旦让改写句参与意图判定，
模型会把它改写成一句普通的陈述句，路由信号被抹掉——改写补的是指代，不是意图。

### 2. 门要窄：短句，或带指代/省略标记的中等长度句

- `chars <= triggerMaxChars`（缺省 24）→ 改写；
- `chars <= 60` 且前 60 字内出现指代词表（这个/那个/它/上面/上次/继续/为什么/怎么办/是不是/能不能/呢/吗…）→ 改写；
- 其余 → 不改（长句自己就自足，改写纯亏一次 RTT）。

### 3. 上下文来自 L0，而不是让插件传参

`recentUserTurns` 走 `store.recentL0Messages(tenant, {sinceDays:1, maxMessages:max(24, limit*8)})`，只取 `role=user`、
只取本会话（`session_id`，缺则 `session_key`）、连续重复去重、取最后 `maxTurns` 条。

为什么不改 `/v3/recall` 请求体：那要同时改插件与网关两处契约，而 L0 就在本服务里、一条索引查询即可，
钩子路（`performAutoRecall`）与端点路（`/v3/recall`）还能共用同一份实现。只取用户发言：助手的回复是
「她做了什么」，不是「他在问什么」。

### 4. 本地拼接是**兜底基线**，LLM 只是加分项

`stitchQuery`（最近几轮 + 本轮，当前句永远最后且不截断，超 `maxChars` 先丢最旧轮次）在调用 LLM **之前**就算好。
三种失败——帽内超时、runner 抛错、返回空——全部回落拼接句。因此这条路径的失败语义是
「命中率不变，最多白花 `timeoutMs`」，不存在「改写失败导致本轮不召回」。

迟到成功的结果照样写正缓存（`ttlMs` 缺省 10 分钟）：用户重复问、或客户端重试，同一句即时命中，不再付 RTT。
失败另记负缓存（`negativeTtlMs` 缺省 60s），故障期不逐请求重付 RTT。

### 5. 观测与检索同源：一处赋值，两处消费

`rewriteObservation` 在 `performLayeredRecall` 里与 `retrievalText` 由**同一个 if** 赋值，然后同时写进
`LayeredRecallOutcome.rewrite` 与 journal 行 `rewrite`。字段口径：**缺字段 = 没改写**（门未命中/开关关/无上下文/
LLM 原样返回），不是「旧条目」。

为什么必须这样：改写是个「花了时延换命中」的赌注，如果不能从 journal 回答「本轮到底改了没有、改成多长、用了几轮」，
那么上线后任何命中率变化都无从归因；而如果观测与检索各算一份，还会出现「journal 说有改写、返回值说没有」这种
无法定界的观测面。

### 6. 运行器复用 expand 的那个构造入口

`resolveQueryRewriteRunner` = `resolveQueryExpansionRunner` 的别名。它不是扩展专用，只是「拿 llm 配置造 standalone
runner」的入口；再写一份会多出 ~40 行重复与第二份进程级状态。

## 为什么不选别的做法

- **只扩同义词（现状）**：向量腿不消费，指代缺对象的问题原样存在。
- **让 LLM 改写后替换 userText**：会把「你之前说」这类路由信号抹掉，见决定 1。
- **等 LLM 回来再检索（无兜底）**：把命中率换成超时率，见背景 2。
- **把 recentUserTexts 从插件传进来**：插件确实握着这份上下文，但那要改两侧请求体契约，且钩子路拿不到，见决定 3。
- **让改写参与结论层候选**：结论层吃的是「这件事现在还成立吗」的判定语境，改写句是检索句，语义不同层。

## 判据（可测）

- A1：长且自足的句子不改写；短句与带指代标记的中句改写；标记只在窗口内生效。
- A2：帽内超时/抛错/空返回 → 仍返回可检索句（拼接或原文），且不抛错。
- A3：同一个会话里，检索腿（FTS）收到的 query 必须含上一轮原话的词元——只写观测字段而检索照旧吃原文 = 没改。
- A4：`rewrite` 字段在返回值与 journal 上逐字段相等；开关关 / 门未命中时两处都不出现该字段。

A3 是本 ADR 的核心判据：它是「功能真的生效」而不是「日志写对了」的分界线。

## 后果

1. 短句轮次最多多等 `timeoutMs`（缺省 1200ms，仍在 `recall.timeoutMs` 5000ms 预算内）；
   长句轮次零额外开销（门直接挡掉，不外呼）。
2. FTS 腿也吃改写句：`ftsQuery` 由 `searchMemories` 内部基于入参构建，因此同义词扩展叠加在改写句之上——
   两层都会生效，语义是「先把问题补全，再把词面放宽」。
3. 已知未解：改写句可能把用户原话里的**精确关键词**（编号、错误码、路径）稀释掉。目前靠两条护栏：
   `maxChars`（缺省 240）限制改写句长度、prompt 明确要求保留原句中的专名与编号；但没有机器判据，
   只能靠 journal 的 `rawChars/queryChars` 比值观察。若实测出现关键词丢失，再考虑「原文 + 改写」双跑合并。
4. 缓存是进程级的：多实例部署各自缓存，命中率按实例算；不引入共享缓存（Redis）——这条路的收益不配一个外部依赖。

## 落地清单

- `MemoryCore/src/core/recall/query-rewrite.ts`（新增）：门、拼接、prompt、解析、缓存、观测压缩（`toRewriteObservation`）。
- `MemoryCore/src/core/hooks/auto-recall.ts`：`retrievalText` 计算块、`rewriteObservation` 赋值、journal 与返回值同源写字段。
- `MemoryCore/src/core/recall/recall-journal.ts`：`RecallJournalEntry.rewrite`（类型引用 `QueryRewriteObservation`）。
- `MemoryCore/src/config.ts`：`recall.queryRewrite`（enabled/maxTurns/timeoutMs/ttlMs/negativeTtlMs/maxChars/triggerMaxChars）。
- 测试：`query-rewrite.test.ts`（23 例：门/拼接/解析/缓存/超时/负缓存/观测压缩）、
  `__tests__/auto-recall-query-rewrite.test.ts`（2 例：接线与观测同源，含 A3 判据）。
