# 设计文档：她知道时间过去了多久（存在感时距通道）

- 状态：设计稿（未实施）
- 作者：design-presence-time
- 日期：2026-12-07
- 铁律出处：AGENTS.md「注入面只给数据与时点，不给结论与指令」（用户 m01467）；本文所有落点遵守「同一批事实只允许一个注入点」。

---

## 1 现状取证（文件:行号）

### 1.1 注入面实际有哪几段（先对齐拓扑，后面所有「重复」判断都以此为准）

生产每轮的 volatile 尾部由 `dsh-plugin/src/index.ts:2048-2066` 按固定顺序拼装，实际注入的段只有五个加一个：

| 顺序 | 段 | 来源 | 代码位置 |
|---|---|---|---|
| 1 | 记忆块（WiKi/人物在内） | `/v3/recall` | `index.ts:2042,2049` |
| 2 | 场合行 | 插件纯函数 `computeScene` | `index.ts:2028,2054` |
| 3 | `sections.behavior`（你最近是怎么做的） | Core `assembleSoulTurn` | `index.ts:2035,2059` |
| 4 | `sections.life`（话题命中才有） | Core | `index.ts:2037,2060` |
| 5 | `state.dynamicText`（处境行） | Core `assembleTurnState` | `index.ts:2022-2026,2061` |
| 6 | `sections.emotion`（本轮自评） | Core | `index.ts:2038,2062` |

**重要更正（与任务书背景不同，必须写进结论）**：Core 回的 400 字「尾巴」（`text`：心境行/未完的事/趋势/记得）在生产**已经不注入了**——`index.ts:2029-2032` 原文：「Core 仍会回 400 字尾巴…这里**不再注入**——情绪段已经交代了此刻的状态，尾巴会和它说两遍。取回值只用于 state 审计。」所以现状取证必须以「五段 + 处境行」为准，不能把 `text` 算进注入面。

### 1.2 「离上次说话过了多久」这个数有没有被算出来

有，且**有两处独立计算**，但两处的用途完全不同。

**(a) Core 侧：算了，但从没写进字符串**

`MemoryCore/src/core/soul/turn-state-assembler.ts:431-438`：

```
const personStateRows = await safeRead(() => port.listSoulPersonStates?.(tenant, { limit: 20 }));
const lastInteraction = personStateRows.map(row => Date.parse(String(row?.last_interaction_at ?? ""))).filter(Number.isFinite);
if (lastInteraction.length > 0 && Number.isFinite(nowMs)) {
  silenceHours = Math.max(0, (nowMs - Math.max(...lastInteraction)) / 3600000);
}
```

`silenceHours` 的全部消费点只有一处，`turn-state-assembler.ts:453-456`：

```
reconnecting =
  Number.isFinite(withdrawHoursAgo) &&
  silenceHours >= RECONNECT_AFTER_HOURS &&
  withdrawHoursAgo >= RECONNECT_AFTER_HOURS &&
  currentDeviation > WITHDRAW_ENTER_DEVIATION;
```

它只当一个**布尔闸**用，产物是处境行里那半句「有一阵没听见他」（`turn-state-assembler.ts:499-531` 内 push，`:530-531` 拼接）。**整条 Core 注入面里没有任何日期、没有原文、没有时长数字。**

**(b) 插件侧：算出来了，而且已经进了注入面**

`dsh-plugin/src/index.ts:1869`：`const sceneRecent = new Map<string, { at: number; texts: string[] }>();`
`index.ts:1871-1886`：`const now = Date.now(); const prev = sceneRecent.get(sessionId); const gapMs = prev === undefined ? undefined : now - prev.at;`

`dsh-plugin/src/scene.ts:46-55` 把它变成人话：

```
export function formatSceneGap(gapMs) {
  if (gapMs === undefined || !Number.isFinite(gapMs) || gapMs <= 0) return '';
  const minutes = Math.floor(gapMs / 60_000);
  if (minutes < 1) return '';
  if (minutes < 60) return '距上一条 ' + minutes + ' 分钟';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return '距上一条 ' + hours + ' 小时';
  return '距上一条 ' + Math.floor(hours / 24) + ' 天';
}
```

`scene.ts:182` 把它作为场合行的全部内容（`const line = formatSceneGap(input?.gapMs).slice(0, SCENE_LINE_MAX_CHARS);`），`scene.ts:191-193` `formatSceneLine` 原样返回。所以**「距上一条 N 天」这句话今天就已经在注入面上了**——这是本任务最重要的现状事实，任务书的「注入面没有任何时间差」这一前提需要修正为「Core 侧没有；插件侧有一个无出处的裸时长」。

### 1.3 这条通道的取数口径与三个结构性缺口

`index.ts:1869-1879` 的 `sceneRecent` 有三个已取证的性质：

1. **进程内内存 Map，key = sessionId**。进程重启、插件重载、换新会话 → `prev === undefined` → `gapMs` 为 undefined → `formatSceneGap` 返回 `''`（`scene.ts:47`）→ 这一行根本不存在。
2. **`prev.at` 是「上一次这个钩子跑的时刻」**（`index.ts:1879` 才写入），不是「上一次用户说话被落库的时刻」。两者在同会话连续对话时近似相等，但重启后归零、跨会话不存在。
3. **它报的是时长，且不带上限**：`scene.ts:54` 到「N 天」就已经是最后一档，没有日期、没有那次说了什么、没有出处。

于是「久别重逢」正是这条通道**结构性失效**的场景：隔了 3 天回来，往往是新会话或重启后的进程，`sceneRecent` 里没有这个 key，`gapMs` 为 undefined，注入面上一个字都没有。**她不但不知道过了多久，连「有过上一次」都不知道。**

### 1.4 「上一次是哪天、那次在干什么」这件事，库里有没有

有，而且**已经在被读，只是没被用来做这件事**。

`MemoryCore/src/core/soul/types.ts:139-148`：`SoulEpisode` 带 `at: string`（ISO 发生时间，`:142-143`）、`day: string`（YYYY-MM-DD，`:144-145`）。
`types.ts:129-137`：`SoulEpisodeQuote { text（逐字原话，≤160 字）, role, recordId（可回查的 L0 record_id）, at? }`——**「逐字片段 + 可回查出处」这个形状已经在库里了。**
`MemoryCore/src/core/soul/episode.ts:717-728` `toIso(row)`：`at` 由 L0 的 `recorded_at`（解析失败回落 `timestamp`）产生，即**用户那条消息的真实落库时刻**。
`episode.ts:1021`：`day: at.slice(0, 10)` —— 注意这是 **UTC 切片**，不是本地日期（见 §7 时区）。

谁在读 episodes：`MemoryCore/src/core/soul/person-state.ts:242`
`const lastAt = mine.reduce((acc, ep) => (ep.at > acc ? ep.at : acc), previous?.last_interaction_at ?? "");`
`person-state.ts:261`：`last_interaction_at: lastAt === "" ? null : lastAt`
写入点是 soul worker 的每一次 tick：`MemoryCore/src/core/soul/worker.ts:1900-1908`
```
if (typeof store.upsertSoulPersonState === "function") {
  report.personState = await runPersonStateMaintenance({ store, tenant: deps.tenant, episodes: episodePool, now, ... });
}
```

**这就是 §1.2(a) 里 `silenceHours` 的数据来源**：`last_interaction_at` = 「已被挖成 episode 的那些 message 里最大的 `at`」。它不是字面上的「他上一次开口」——中间隔着 episode 挖掘与 tick 落库两级延迟。

### 1.5 有没有「按租户取最近一条 L0」的读口

**没有。** `MemoryCore/src/core/store/types.ts:1919-1960` 里 L0 的读能力只有：`listL0SessionIds`（`:1941`）、`hasL0Session`（`:1947` 附近）、`searchL0Vector`（`:1953`）、`searchL0Fts`（`:1959`）、`searchL0Hybrid`（`:1960`）。全部要 query 或要 session 键，**没有「给我这个租户最新的一条 L0 行」这种读口**。

结论（写进落地清单）：本通道必须走 `soul_episodes`（或 `soul_agent_life`），不能走原始 L0，否则要新开一个 store 方法——而 `soul_episodes` 已经带着 `at` + 逐字 quote + `recordId`，正好是本设计需要的形状。

### 1.6 入参里有没有任何「时间」或「上一轮」

- `turn-state-assembler.ts:106-121` `AssembleTurnStateOptions`：`{ store, tenant, personKey?, sessionId?, now?, redlines?, dynamicMaxChars? }`。**只有一个 now，没有上一轮时间、没有消息窗口。**
- `turn-state-assembler.ts:130-140` `TurnStateAssembly`：`{ mood, relation, goals, working, warnings, asOf, stateHash, evidenceIds, dynamicText }`。**出参里没有任何 gap / lastAt 字段。**
- `MemoryCore/src/gateway/soul-turn-endpoint.ts:122-130` `SoulTurnPayload`：`{ tenant, session, personKey?, turnId, message, stateBudget, emotionBudget }`；`:133-153` `parseSoulTurnBody` 只解析这六个键。**客户端不报时间。**
- `soul-turn-endpoint.ts:156-180` `buildSoulTurn(payload, deps, now)`：`now` 由路由传服务端时钟。GET 路径更彻底：`soul-card-endpoint.ts:432-437` 调 `assembleSoulTurn` **根本没传 now**；`:481-488` 调 `assembleTurnState` **也没传 now**——取装配器内部 `const now = options.now ?? new Date().toISOString()`（`turn-state-assembler.ts:243`）。

### 1.7 现状的「时间字样」全集（用来判重）

| 字样 | 出处 | 内容 |
|---|---|---|
| 口语时钟 | `turn-state-assembler.ts:157-174` `formatClock` | 「现在：下午 3 点」`|`「凌晨 2 点」等六档 |
| 锚的标龄 | `turn-state-assembler.ts:191-199` `stateAgeLabel` | 「在做：X（约 2 天前）」——`<90 分钟` 不给标签（`:196`） |
| 无值短语 | `turn-state-assembler.ts:499-531` | 「有一阵没听见他」，无数字无日期 |
| 距上一条 | `scene.ts:46-55` | 「距上一条 N 分钟/小时/天」 |

**四处里没有一处给出「哪一天 + 那次说了什么」。**

---

## 2 断裂点（含四问的直接回答）

### 2.1 四问直答

**问 1：现在她能知道「离上次说话过了多久」吗？**
分两半，必须分开答。
- **Core 侧：不知道。** `silenceHours` 算出来了（`turn-state-assembler.ts:437`），但它只喂一个布尔闸（`:453-456`），从不进字符串；出参里也没有任何 gap 字段（`:130-140`）。入参里没有上一轮时间（`:106-121`）。
- **插件侧：知道一个裸时长，但只在同进程同会话的第二轮起才存在。** 「距上一条 N 天」（`scene.ts:54`）就是它；重启/新会话即失效（`index.ts:1869-1879`）。

综合：**「久别」这个情形她今天必然不知道**——因为久别几乎总伴随新会话或重启，而那条唯一的时长行正是在这两种情况下消失。

**问 2：如果不知道，人是怎么知道的？**
人不是靠「过了多久」这个数，是靠**两个可核对的事实**：那是**哪一天**（日期），以及**那时在说什么**（逐字原话）。人对「3 天前」这个数并不敏感，对「上周四晚上你说先别动 mesh 那版」这句才敏感。设计含义：通道里给日期 + 逐字片段，**不给时长**——时长是推导产物，且已经在场合行有了一个注入点。

**问 3：久别与刚才在注入面上该有什么差别？**
必须是**有/无 + 具体日期值**的差别，不是语气差别：

| 情形 | 场合行（现状） | 本条（新增） |
|---|---|---|
| 5 分钟 | `距上一条 5 分钟`（`scene.ts:51`） | **不出现** |
| 3 小时 | `距上一条 3 小时`（`scene.ts:53`） | **不出现** |
| 3 天 | 现状会出 `距上一条 3 天`，但重启/新会话后消失 | `上次说话：12-04 21:14「mesh 那版先别动，我周四回来再看」` |
| 2 周 | 同上，且大概率消失 | `上次说话：11-23 09:40「年后再说，先把账算清楚」` |

差别落在**字符串的有无**和**日期原值**上，任何两档之间不靠形容词区分。

**问 4：深夜/清晨/工作时间的「在场感」会不会与处境行重复？**
**会，且是同一批事实的第二遍，因此不加。** 处境行每轮已经输出 `现在：` + `formatClock(nowMs)`（`turn-state-assembler.ts:499-531`，`formatClock` 定义在 `:157-174`，六档：早上/上午/中午/下午/X点多/凌晨）。再加「深夜了」「这个点了」这类行，第一是同一事实第二遍（正是 `human-likeness.test.ts:13-16` 记下的裁决原话「同一批事实印两遍正是 W1/W5 反复禁止的污染」），第二它是**档位结论**而非事实，违反 m01467。**结论：不新增任何时段在场感行。**

### 2.2 断裂点清单（每条都可指到代码）

| # | 断裂点 | 取证 |
|---|---|---|
| D1 | Core 算了时长但从不输出：`silenceHours` 只有 1 个消费点，且是布尔比较 | `turn-state-assembler.ts:437` 产出、`:453-456` 唯一消费 |
| D2 | 出参结构没有位置放「上次」：`TurnStateAssembly` 无 lastAt / gap 字段 | `turn-state-assembler.ts:130-140` |
| D3 | 唯一的时长行是进程内内存：重启/新会话即 `gapMs === undefined` → 空串 | `index.ts:1869,1874-1875`；`scene.ts:47` |
| D4 | 唯一的时长行没有出处：只有「N 天」，没有日期、没有原话、没有 recordId | `scene.ts:46-55` |
| D5 | 「上一次」的正确内容（日期 + 逐字 + 可回查 id）在 `soul_episodes` 里已有，但注入面一个字段都没读它 | `types.ts:129-148`；`episode.ts:717-728,1021`；对比 `turn-state-assembler.ts:261-289` 的读集合里没有 episodes |
| D6 | 没有「按租户取最近 L0」的读口，所以任何「上次说话」实现都不能指望原始 L0 | `store/types.ts:1941-1960` |
| D7 | 处境行的预算会从尾部 pop 掉条目，新条目若排在尾部会被静默吞掉 | `turn-state-assembler.ts:534-551` |

---

## 3 决定

### 3.1 决定一：不新增注入点，改造「场合行」这个槽位（单一事实单一出处）

「距上一条多久」与「上次是哪天」是**同一批事实（他上一次开口）**的两种表述。既然场合行这个注入点已经存在（`index.ts:2028,2054`），再开一个「存在感行」就违反「同一批事实只允许一个注入点」。

因此本设计**不新增段**，而是把这个槽位一分为二，按间隔长短**互斥**地由一方说话：

| 间隔 | 谁说话 | 内容形状 | 依据 |
|---|---|---|---|
| < 24 小时 | 场合行（现状不变） | `距上一条 N 分钟 / N 小时` | `scene.ts:51,53` 的既有分档 |
| ≥ 24 小时 | 本条（新） | `上次说话：MM-DD HH:MM「逐字片段」` | 本节新定 |
| 两者不会同时非空 | — | 互斥断言（判据 C7） | 单一出处 |

**分工写死三句**：处境行报「现在几点、我在做什么」（Core，`turn-state-assembler.ts:499-531`）；场合行报「距上一条多久」（插件，`scene.ts:46-55`）；本条报「上一次是哪天、那次说了什么」（Core）。三者互不覆盖、互不复述。

### 3.2 决定二：本条永不输出时长词，只输出「日期 + 时刻 + 逐字片段」

理由：时长是**推导**，日期与原文是**事实**（m01467）。而且时长已经有了唯一注入点（决定一），本条再说一遍就是重复。所以本条的字面形状里连「天前」「已经」都不允许出现——这不是文风偏好，是判据（C2）。

### 3.3 决定三：阈值 24 小时为下限，且**不设上限**

**下限 = 24 小时**（`PRESENCE_MIN_GAP_HOURS = 24`），两条独立理由：

1. **与场合行的分档边界重合**：`scene.ts:51-54` 的最后一档是「小时」（`hours < 24` 才出小时），24 小时是它向「天」跳的那一步。把切点放在这里，两条通道正好接缝，谁也不多说一格。
2. **数据侧的滞后只在这个尺度下无害**：本条的日期来自 `soul_episodes`，而 episode 是 worker tick 里挖出来的（`worker.ts:1900-1908`），tick 周期与挖掘门控**未取证**。滞后几十分钟对「3 天前是哪一天」毫无影响，对「5 分钟前」就是错报。阈值 24h 把这条误差挡在通道外。

**上限：不设。** 因为我查不到 episode 的归档窗口（`worker.ts:1864` 用到 `cfg.episodeWindowDays`，但它的值未取证），任何人为上限（如 90 天）都会是我编的数字。诚实做法是**让数据本身当上限**：读不到最近一条 episode 就不出这一行。

### 3.4 决定四：逐字片段 40 字上限，整条 60 字上限

- 40 字：与 `doingChunk` 的 `squeezeOneLine(body, 40)` 同量级（`turn-state-assembler.ts:510-520`），保证两条事实在同一行里视觉重量相当。
- 60 字：与 `SCENE_LINE_MAX_CHARS = 60`（`scene.ts:43`）**同值**。因为本条是**替换**场合行而非追加，同长替换意味着 volatile 总预算不变——不新增挤占记忆段的风险（`index.ts:2039-2047` 的 `turnSlot` 计算会因此不变）。

### 3.5 决定五：放在处境行的**第二个 chunk**，且不受尾部 pop 影响

`turn-state-assembler.ts:534-551` 超预算时从尾部 pop `situationChunks`。若把本条放在末尾，会被最先吞掉且无告警。所以：时钟之后、`doingChunk` 之前插入，且 `PRESENCE_CHUNK` 不参与 pop（只有 `pendingChunk` / `doingChunk` / 「有一阵没听见他」参与）。若连时钟 + 本条都放不下，整段空串（沿用 `:545-551` 的既有失败模式，不新造降级路径）。

### 3.6 决定六：跨会话与同会话用同一口径，不做区分

本条读的是租户级 episodes（`person-state.ts:272-273` 的 `listSoulEpisodes(tenant, opts)` 形状），因此**跨会话、跨重启都在**——这正是场合行做不到的。同会话连续对话时它因 <24h 而静默，也不会和上下文重复。**不需要「同会话/跨会话」两套文案，那会变成两个注入点。**

---

## 4 注入面逐字样例

以下每一行都是 `dynamicText` 的**完整实际内容**（含既有处境行前缀），`|` 是现有分隔符（`turn-state-assembler.ts:531` 用「｜」全角）。

### 4.1 正例（必须逐字通过判据 C1-C6）

**正 1 — 3 天，有 `userStance`**
now = 2026-12-07 15:20（+08:00），最近 episode `at` = 2026-12-04T13:14:00Z，`userStance` = 「mesh 那版先别动，我周四回来再看」

```
现在：下午 3 点，在做：待恢复的 mesh 分支（约 2 天前）｜上次说话：12-04 21:14「mesh 那版先别动，我周四回来再看」
```

**正 2 — 14 天且跨年，年份必须带出**
now = 2026-01-05 09:05（+08:00），最近 episode `at` = 2025-12-19T01:40:00Z，`userStance` = 「年后再说，先把账算清楚」

```
现在：上午 9 点，在做：年底结算清单（约 1 天前）｜上次说话：2025-12-19 09:40「年后再说，先把账算清楚」
```

**正 3 — 没有 `userStance`，回落到 `quotes` 里 role=user 的第一条；且没有「在做」锚**
now = 2026-12-02 07:05（+08:00），episode `at` = 2026-12-01T23:12:00Z，`quotes[0].text` = 「我自己先试一遍」

```
现在：早上 7 点｜上次说话：12-01 07:12「我自己先试一遍」
```

正 3 同时证明两件事：没有 doing 锚时本条仍然成立（不依赖锚）；`quotes` 回落路径可用。

### 4.2 反例（必须被至少一条判据判红）

**反 1 — 社交套话（结论，不是事实）**

```
现在：下午 3 点｜好久不见，你终于回来了
```

判红于 C3：「好久不见」「终于」命中套话/结论词表。也没有日期、没有原话 → 同时判红 C1。

**反 2 — 时长断言 + 情绪结论（重复场合行的事实 + 派生判断）**

```
现在：下午 3 点｜已经 14 天没说话了，他大概把我忘了
```

判红于 C2（「已经」「14 天」命中时长词表）与 C3（「大概把我忘了」是结论）。

**反 3 — 无出处的概括 + 指令**

```
现在：下午 3 点｜他两周没来，主动问问他最近怎么样
```

判红于 C1（无日期、无「」包裹的逐字片段）、C2（「两周」）、C4（「主动」「问问」命中指令词表）。

---

## 5 可机检判据（10 条）与 3 条变异负控

判据全部是对**渲染后字符串**的断言，不读内部变量——这样才挡得住「字段对了但文案回退」这类改法。

### 5.1 判据

| ID | 断言 | 判定方式 | 为什么必须有 |
|---|---|---|---|
| C1 | 若含「上次说话：」，其后必须紧跟 `MM-DD HH:MM` 或 `YYYY-MM-DD HH:MM`，并且整条以 `「…」` 结尾 | 正则 `上次说话：(?:\d{4}-)?\d{2}-\d{2} \d{2}:\d{2}「[^」]+」$` | 日期与原文是唯一被允许的两件东西 |
| C2 | 全串不含任何时长词 | 黑名单 `/(?:\d+\s*(?:天|小时|分钟)(?:前|了)?|已经|好久|很久|多久|隔了)/u`；注意「约 N 天前」只允许出现在 `在做：` 之后（`stateAgeLabel` 的既有产物，`turn-state-assembler.ts:191-199`） | 时长只属于场合行（决定一/二） |
| C3 | 不含社交套话与结论 | 扩展现有 `VERDICT_PATTERN`（`human-likeness.test.ts:54`）为 `/你应该|应当|建议你|请务必|必须主动|你的性格是|这说明你|可见你|好久不见|终于|想你了|欢迎回来|大概|可能|估计/u` | 既有纪律 + 新增套话词 |
| C4 | 不含指令/祈使 | `/(?:问问|主动|记得问|提醒|跟他说|帮他)/u` | m01467「不给指令」 |
| C5 | 逐字片段必须是库里那条 episode 的原话子串 | 取该 episode 的 `userStance` 与所有 `quotes[].text`，断言 `片段 ⊂ 其中之一`；并断言输出可回指 `recordId`（日志/审计字段） | 挡「用 title 摘要冒充原话」 |
| C6 | 间隔 < 24h 时不得出现「上次说话：」；≥ 24h 且库里有 episode 时必须出现 | 两个 `now` 输入各跑一次 | 阈值有效性 |
| C7 | 同一轮内 `dynamicText` 含「上次说话：」⇒ 插件本轮 `sceneLine === ''`（互斥） | 插件侧单测：构造 presence 存在的一轮，断言最终拼装里不含 `距上一条` | 同一批事实只允许一个注入点 |
| C8 | 长度：片段 ≤ 40 字，本条 chunk ≤ 60 字；且本条不因 `dynamicMaxChars` 收紧而被 pop | 传 `dynamicMaxChars` 逐步收紧，断言「上次说话：」要么完整存在、要么整段为空 | 挡尾部 pop 静默丢弃（`turn-state-assembler.ts:534-551`） |
| C9 | 时区不随进程 TZ 漂移 | 以 `TZ=UTC` 与 `TZ=Asia/Shanghai` 各跑一次同一 `now`/`at`，断言两次输出逐字相同 | `formatClock` 用 `getHours()`（`turn-state-assembler.ts:161`）是本地时区；本条必须锚 `PROFILE_TIME_ZONE`（`person/profile.ts:20`） |
| C10 | 时钟跳变：`lastAt > now` 时不出现本条，且绝不渲染未来日期 | 传入 `now` 早于 `at` 的用例 | 见 §7 |

### 5.2 变异负控（每条只改一处，必须打红指定判据）

| 变异 | 改法 | 必须红 |
|---|---|---|
| M1 | 阈值 `PRESENCE_MIN_GAP_HOURS` 从 24 改成 0 | C6（每一轮都出现「上次说话：」） |
| M2 | 逐字片段改用 `episode.title`（确定性摘要，≤80 字） | C5（不是任何 `userStance`/`quotes[].text` 的子串） |
| M3 | 日期格式化改用 `new Date(at).getHours()` 拼串，并在 `TZ=UTC` 下跑 | C9（UTC 与 +08:00 两次输出不同） |

三条负控各打不同判据，且都不是「改文案」能绕过的（C5 查的是库里的子串关系，C9 查的是两次运行的一致性）。

---

## 6 落地清单（只列改动点与判据，不写实施代码）

### 6.1 Core（`MemoryCore/src/core/soul/turn-state-assembler.ts`）

1. 新增常量：`PRESENCE_MIN_GAP_HOURS = 24`、`PRESENCE_QUOTE_MAX_CHARS = 40`、`PRESENCE_CHUNK_MAX_CHARS = 60`。放在 `:143-155` 常量区，与 `RECONNECT_AFTER_HOURS` 并列（复用同一节注释风格）。
2. 新增读：`safeRead(() => port.listSoulEpisodes?.(tenant, { limit: 24 }))`，按 `at` 取最大；有 `personKey` 时按 `episode.persons` 含该键过滤（`types.ts:161-167`）。已有 `safeRead` 惯例见 `:431`。
3. 新增纯函数 `formatPresenceLine(ep, nowMs)`：`gap = nowMs - Date.parse(ep.at)`；`gap < PRESENCE_MIN_GAP_HOURS*3600e3` → `''`；`gap < 0` → `''`；否则 `上次说话：<MM-DD 或 YYYY-MM-DD> <HH:MM>「<片段>」`。日期与时刻按 `PROFILE_TIME_ZONE` 计算，**不得用 `at.slice(...)`**（`day` 与 `monthDay` 都是 UTC 切片：`episode.ts:1021`、`life-note.ts:64-67`）。
4. 片段选取顺序：`ep.userStance` 非空 → 用它；否则 `ep.quotes` 里 `role === 'user'` 的第一条 `text`；都没有 → 整条不出现（fail-closed，不做摘要）。
5. 插入位置：`situationChunks` 的**第二个**（时钟之后、`doingChunk` 之前）；从 pop 名单里排除（`:534-551`）。
6. `TurnStateAssembly` 增 `presence?: { at: string; quote: string; recordId?: string }`（`:130-140`）——**只给审计与测试，不参与渲染**，避免第二处注入。

### 6.2 插件（`dsh-plugin/src/`）

7. `memory-client.ts:1740-1760` 附近的 `pick()` 链增 `presence` 解析，形状校验与 `dynamicText` 同款（坏形状 → 整块当没有）。
8. `index.ts:2028` 之后：`const sceneLine = persona.state?.presence ? '' : sceneLineFor(context.sessionId, turnText);` —— 一刀实现判据 C7。**注意 `sceneLineFor` 的副作用**（`index.ts:1879` 会写 `sceneRecent`），所以不能跳过调用；要么保留调用只丢弃返回值，要么把写入拆出来。这是落地时最容易写错的一处。
9. 预算：`turnSlot`（`index.ts:2039-2041`）已按 `stateText.length` 算，同长替换下不变；不新增常量。

### 6.3 测试

10. 新文件 `MemoryCore/src/core/soul/__tests__/presence-time.test.ts`：C1-C6、C8-C10 各至少一例；正例取 §4 三条逐字对照；反例取 §4 三条逐字判红。
11. `human-likeness.test.ts` 增 H5：同一 `now`、两条不同 `at` 的 episode → `dynamicText` 必须不同（跨轮项）；同时保留原 H1 裁决不动（`human-likeness.test.ts:13-16` 原文「逐小时的时间事实由处境行承担」——本条不是逐小时项，不与之冲突）。
12. 插件侧单测：`dsh-plugin` C7 互斥（presence 存在 → 拼装结果不含 `距上一条`）；M1/M2/M3 三条变异各一条。

### 6.4 文档

13. `AGENTS.md` 的 Soul 节与 `docs/adr/` 决策链增一条 ADR（本任务只写设计稿，ADR 由 lead 决定编号）；`docs/soul-self-maintenance.md` 运行手册补「presence 只在 ≥24h 出现，与场合行互斥」一句。

### 6.5 明确不做

- 不改 `TurnStateAssembly` 之外的出参形状；不新增端点；不新增 store 方法（走 `listSoulEpisodes`）。
- 不动 `formatClock` 的时区口径（见 §7，属另案）。

---

## 7 诚实边界

1. **「上一次说话」不是字面意义的上一次说话。** 数据源是 `soul_episodes.at`，而 episode 由 worker tick 挖掘（`worker.ts:1900-1908`），tick 周期与挖掘门控**未取证**。因此本条报的是「库里最近一条已挖出的事件发生在什么时候」。阈值 24h 让这个偏差无害，但**不该把它当成精确的「最后一条消息时间」**。要精确，只能新开 L0 读口（`store/types.ts:1941-1960` 目前没有），那属于另一张卡。
2. **跨会话 vs 同会话：本条对两者一视同仁，这是刻意的。** 场合行是进程内 Map（`index.ts:1869`），跨会话必然失效；本条走库，跨会话跨重启都在。代价是：**同会话里连续聊了三天，本条会在第三天突然出现**（因为距那条 episode 已 >24h），而它报的可能是这个会话开头那句。这是「宁可报一条真的」而不是「按会话切断」的取舍——切断会引入第二个判据和第二套文案。
3. **时钟跳变（`lastAt > now`）必须静默。** 两个时间来自不同写入方：`at` 由 L0 落库时刻产生（`episode.ts:717-728`），`now` 由服务端时钟（`soul-turn-endpoint.ts:156`）。机器换机、容器时钟未同步、或用户手动改时间都会让 `gap < 0`。此时**不出现本条，且绝不渲染未来日期**（判据 C10）——「上次说话：2026-12-09」这种行比不报更糟。
4. **时区：本条锚 `Asia/Shanghai`，而处境行的时钟锚进程本地时区，两者今天不一致。** `formatClock` 用 `d.getHours()`（`turn-state-assembler.ts:161`），签名不收时区；`PROFILE_TIME_ZONE = "Asia/Shanghai"` 是 `person/profile.ts:20` 的独立常量。如果服务端进程跑在 UTC，同一行里会出现「现在：上午 7 点」（UTC）和「上次说话：12-04 21:14」（+08:00）两个时区的时刻——**这是现状就有的隐患，本条把它显性化**。本设计的处置是：本条按 `PROFILE_TIME_ZONE` 渲染并加判据 C9 锁住；`formatClock` 的改造另案（会动到 `human-likeness` 的逐小时断言与所有既有 golden，不该夹在这张卡里）。
5. **`day` 字段是 UTC 切片，不能用。** `episode.ts:1021` `day: at.slice(0, 10)`，`life-note.ts:64-67` 与 `narrative.ts:490-492` 的 `monthDay` 同样是字符串切片、不做时区换算。北京时间 12-05 07:00 的 episode，`day` 是 `2026-12-04`。本条必须从 `at` 按目标时区重算日期，否则跨零点前后会报错一天。
6. **episode 归档窗口未取证。** `worker.ts:1864` 用 `cfg.episodeWindowDays` 算清理窗口，但它的取值**未取证**，所以本设计不设年龄上限（§3.3），改为「读不到最近一条就不出」。这意味着：如果归档把最近一条也清掉了，本条会静默消失——静默消失是可接受的失败模式（与 `turn-state-assembler.ts:1-9` 的「读失败用基线并标 absent」一致），但**不能被当成「没有上一次」的证据**。
7. **本条不解 H1 那类「逐字相同」事故。** `human-likeness.test.ts:4-5` 记的 4 次逐字相同（sha256 `b3efe8751f65eb35`）根因是「没有跨轮项」。本条确实是一个跨轮项，但它在同一会话连续对话时**按设计就是静默的**，所以它不能替代处境行承担「逐小时变化」。两者分工见 §3.1。
8. **未取证项汇总**：episode 挖掘的 tick 周期与门控阈值；`cfg.episodeWindowDays` 取值；生产进程的实际时区（`TZ`）；`listSoulEpisodes` 的 `limit` 上限与排序保证（本次只从 `person-state.ts:272-273` 与 `turn-state-assembler.ts:261-289` 的调用形状推断存在性，未读其实现）。

---

## 8 与既有决策的关系

| 既有 | 关系 |
|---|---|
| ADR-0032（离散 flags / 档位退场） | 一致：本条只交时点与原文，不交档位 |
| ADR-0033（`sections.behavior` 带时刻的行为事实） | 一致：同为「带时间的事实」；本条不侵入 behavior 段 |
| `human-likeness.test.ts:13-16` H1 裁决（逐小时事实归处境行） | 不冲突：本条阈值 24h，不是逐小时项；原有断言不动 |
| `scene.ts:32-42`（撤掉档位结论，只留「距上一条多久」） | 直接前身：那次撤掉的是**结论**，留下的是**时长**；本条补的是同一批事实里最有用的一项——**日期与原文**，并明确时长仍归场合行 |
