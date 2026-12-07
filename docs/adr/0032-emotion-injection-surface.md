# ADR-0032 情绪注入面：两层分工、请求契约、没有中间态

- 状态：设计定稿（2026-12-06 第二版），待实施
- 决策者：何晨（m00235「再想想系统提示词注入和每轮注入时怎么注入，接口请求等等，怎么展示」→ m00251「先定死设计」→ m00317「不要加降级逻辑，要做就一步到位做对做好」）
- 依赖：ADR-0031（谁判情绪：LLM 每轮自评 before/after）
- 取代：ADR-0031 D1 的「代码按半衰期衰减」、D5 的 `lingersHours`、D3 的 `dominance` / `intensity` 两轴、D7 的 `source` / `confidence` 列；ADR-0030 D3 的 dynamicText 情绪行
- 强约束：m01467 —— 注入面只给带时间的事实，不给启发式档位、评分与猜测

## 第二版删了什么

第一版有三处“看起来稳妥、实际是自欺”的东西，全部删掉：

| 第一版 | 错在哪 | 现在 |
|---|---|---|
| `source='decay'` 行 + 七行降级矩阵 | 模型没算出来时，代码拿 prior 衰减值凑一行写进库。库里于是多了一条“看起来是读数”的假数据；降级率变成需要管理的指标，而不是需要消灭的缺陷 | 模型没算出来 → 这一轮没有读数 → 没有这一段。库里只有模型写的行 |
| 代码按 `2^(-Δt/lingersHours)` 衰减 + 标签 TTL | 半衰期是心理学假设，不是事实。把“三天前的怒气该剩多少”交给一个常数，比交给能读到原话和原时刻的模型更不准；而且这套判据在生产里已经有四份各自为政的实现 | 时间不改写历史读数。prior 原样交给模型，只说清“这是三天前的”，判断归模型 |
| P0–P3 灰度 + GET/POST 双形态并存 | 双形态要求两套渲染同时正确，等于把最终形态推迟到 P3；每阶段一个 cfg 开关，回滚路径比主路径还长 | 一次切换：删旧链、上新链。回滚只有 `git revert` |

一句话：**情绪要么是这一轮真读出来的，要么不存在。不存在比假的强。**

## 背景：同一件事被写进两个寿命层

生产链路上情绪同时出现在三处，且都从同一批读数渲染：

| # | 位置 | 寿命 | 现状 |
|---|---|---|---|
| 1 | 系统提示词 `<persona-card>` 的 `## 【你当前的情绪】`（`soul-prompt.ts:506` 装配、`:317` 渲染） | 卡版本（6h 或版本变更） | 冻结在绑定那一刻的读数 |
| 2 | 每轮 `sections.emotion`（`card-service.ts:1523` → `renderSoulLiveEmotion`） | 一轮 | 每轮现算 |
| 3 | 每轮 `state.dynamicText` 的 mood 行（`turn-state-assembler.ts:658`） | 一轮 | 同一件事的第二种说法 |

后果不是“两处不一致”，而是三种：

1. **陈旧值占据最强位置。** 系统提示词语义最像“设定”。模型读到“你当前的情绪：对着接口，是恼火（强度 0.62）”，会当成恒定属性；那是 8 小时前的读数，早已回基线。第 2 处再给新的，两句打架，旧的那句在更强势的位置。
2. **注入面同一件事说两遍**（第 2、3 处），第 3 处用的还是档位词（`moodWordFor` 七档），正撞 m01467。
3. **接口拿不到本轮消息。** `GET /v3/soul/turn` 只传 session/person（`memory-client.ts:2162`），Core 不知道这一轮用户说了什么，ADR-0031 的 before/after 无从算起。

## 决策

### E1 寿命决定归属：两层各放什么

| | 稳定段（系统提示词） | 每轮段（volatile 尾部） |
|---|---|---|
| 载体 | `installSection`，`PERSONA_CARD_SECTION_NAME`（`persona-card.ts:65`） | 每轮拼进 volatile 块（`index.ts:2036-2051`） |
| 寿命 | 卡版本 | 一轮 |
| 放 | 她是谁、怎么说话、边界、关系、六轴性格 | 此刻读数 + 时刻 |
| **不放** | **任何会变的值** | **任何不变的设定** |

一句话：**稳定段给“她怎么表达情绪”，每轮段给“她此刻什么情绪”，两者不共享任何数值。** 共享一个数，就必然有一个是过期的。

### E2 稳定段删除情绪节

- `renderSoulPrompt` 的 sections 数组（`soul-prompt.ts:500-511`）移除 `emotionSection(...)`，即 `:506`。
- `emotionSection` 保留：它仍是 `renderSoulLiveEmotion`（`:536-542`）的实现，只服务每轮段。
- `injection-guard.ts:96` 的 `## 【你当前的情绪】` 识别项**保留**：历史 L0 与旧快照里还有这一节，识别清单不能跟着删。
- `persona-card.ts:206-211` 的 `LIVE_SECTION_TITLES` 保留：它是诊断工具（`stripLivePersonaSections`）的判据，不参与注入。

**不加新句子。** 不在系统提示词里补“情绪是你自己的，随对话移动”这类元规则：voice 层已有表达口径（`speechSection`，`soul-prompt.ts:207`），再补一句就是新增一条指令，与 m01467 方向相反。

### E3 每轮段只出一处

情绪**只**进 `sections.emotion`。`state.dynamicText` 删掉 mood 行（`turn-state-assembler.ts:658`），只留 现在/关系/目标/边界/优先级。

理由：dynamicText 是“约束与处境”，情绪是“此刻”。两者寿命相同但读者不同——前者要当规则读，后者要当状态读。混在一段，模型会把情绪也当规则执行。

### E4 顺序与预算

顺序改为（现在 `index.ts:2036-2051` 是 记忆→场合→性格→情绪→状态）：

```
记忆 → 场合行 → 性格 → 状态 → 情绪
```

情绪最后，唯一理由是 **recency**：越靠近本轮用户消息，模型越当“现状”读。情绪是唯一每轮都变的段。

| 段 | 上限（字符） | 来源 | 常量 |
|---|---|---|---|
| 记忆 | 1500 | `/v3/recall` | `MEMORY_CEILING_CHARS`（`index.ts:1800`） |
| 场合 | 60 | 本地 `computeScene` | — |
| 行为事实 | 1000 | `sections.behavior` | `PERSONA_SECTION_MAX_CHARS`（`persona-card.ts:194`）；2026-12-07 由 `sections.character` 改名，内容自 ADR-0033 起已是带时刻的行为事实 |
| 状态 | 400（含标头 18） | `state.dynamicText` | `PERSONA_STATE_MAX_CHARS`（`:180`） |
| 情绪 | **240** | `sections.emotion` | **`EMOTION_SECTION_MAX_CHARS`（新增）** |
| 合计 | 3200 | | ≤ `volatile.maxChars` 6000 |

`turnSlot` 算法不变：仍只扣“状态 + 场合”对记忆天花板的占用（`index.ts:2027-2035`）。性格与情绪不扣记忆预算，由整块 `volatile.maxChars` 兜底。

### E5 情绪段渲染规格（逐字锁定）

标题沿用 `## 【你当前的情绪】`（`section()` 产出），不另起新标题。

```
## 【你当前的情绪】
- 22:41 被戳了一下，还没到炸（v -0.42 / a 0.58）
- 22:39 读之前：还行，有点钝（v +0.05）
- 对照 v -0.47；心境 48h -0.12（37 条）
```

**行 1（必有，只要有读数）**

`- {时刻} {label}（v {v} / a {a}）`

- `label` 为 null 时整段省略 label 与相邻空格：`- 22:41 v -0.42 / a 0.58`
- 数值：`v` 带符号两位小数（`%+.2f`），`a` 两位小数
- 时刻：同日 `HH:MM`，跨日 `MM-DD HH:MM`，本地时区；取 `after.created_at`，不打成“现在”（这段要回答“这是什么时候的事”）
- **不带原话、不带 id**：原话就在紧邻的上文里，重复零信息增益；`traceId` 走响应体与回执，不进提示词——对模型是噪声，对审计是 join 键，两者不该混
- **只有两个轴**：`v`（好不好）与 `a`（多激烈）。`dominance` 与 `intensity` 没有任何消费者（ADR-0031 删了五维打分后它们的唯一用途是显示），按 m00222 的“不参与计算就不保留”一并删掉

**行 2（有条件）**：`|after.v − before.v| ≥ 0.05` 或 `after.label ≠ before.label` 时出现，给“读之前”的读数与时刻。

**行 3（2026-12-07 删除）**：原为「48 小时心境 v {v} / a {a}」。删因：同一份 48 小时心境在同一轮已被尾巴的「近期心境：…」整句说过一次（`renderSoulTurnState` 第一行，预算优先级最高），数值再印一遍就是同一状态两个注入点，违反 ADR-0037 的「同一批事实只允许一个注入点」。原始数值仍在 `soul_mood_state` 与情绪账本里，诊断侧可取。

**超预算淘汰顺序**：只剩行 2 可丢；行 1 不淘汰——若行 1 单独超 240，把 label 截到 12 字（仅在此时截断）。

**删**：`appraisalClauses` 结论句（`soul-prompt.ts:285-307`）、心境底子行 `:363-364`、`emotionBehaviorHint`、`baselineToneOf`、`moodWordFor` 七档词。档位是结论，结论不进注入面。

### E6 时间不改写读数

**没有半衰期，没有 TTL，没有衰减判据。** 一条读数在写下时是什么值，就永远是那个值；它带着时刻躺在库里，谁读谁看见时刻。

于是“现在什么情绪”只有一个产生方式：**这一轮重新读一次**。代码不再假装知道“三天前的怒气还剩几成”——这件事连人自己都说不准，一个常数更说不准。

交给模型的 prior 有两项事实，不多不少：

- 上次的读数原样（`v +0.05 / a 0.30`，label `还行，有点钝`）；
- 距今多久（`3 天前`，由 `created_at` 与 now 直接减）。

模型据此自己判“那次的气早散了，我读这句话之前是平静的”——这是语义判断，本来就该它做。

**同时删掉的现有实现**（同一套假定的四份重复，见第一轮分析 P8）：

| 位置 | 删什么 |
|---|---|
| `card-service.ts:1392` | 六个半衰期归基线的判据 |
| `card-service.ts:1416` | `isStoredEmotionExpired` |
| `emotion.ts` `decayedIntensity` / `emotionFromSignal` 的衰减分支 | 衰减与 `|v|` 反推 label |
| `worker.ts` 的 `decayedIntensity` 调用点 | 同上 |

**心境（mood EMA）保留，不动。** 它是多条读数的聚合统计（`integrateMood`，`emotion.ts:910-`，半衰期 21 天），回答“她的底子最近偏哪”，不是“某条读数衰减到几成”。两者不是一回事，不要一起删。

### E7 `POST /v3/soul/turn`（注入读取；内含一次自评调用，见 E8）

```http
POST /v3/soul/turn
Content-Type: application/json

{
  "team": "t", "user": "u", "agent": "a",
  "session": "s", "person": "p",
  "turnId": "t-8841",
  "message": "这个又炸了",
  "stateBudget": 382,
  "emotionBudget": 240
}
```

```json
200 {
  "sections": { "character": "…", "emotion": "## 【你当前的情绪】\n- 22:41 …" },
  "state": { "dynamicText": "…", "asOf": "2026-12-06T14:41:03Z", "stateHash": "…" },
  "emotion": {
    "traceId": "e-8841", "asOf": "2026-12-06T14:41:03Z",
    "label": "被戳了一下，还没到炸",
    "valence": -0.42, "arousal": 0.58,
    "before": { "label": "还行，有点钝", "valence": 0.05, "asOf": "2026-12-06T14:39:00Z" }
  },
  "chars": { "character": 348, "state": 388, "emotion": 94 },
  "emotionMiss": null
}
```

`emotion` 与 `sections.emotion` **同时存在或同时不存在**。不存在时 `emotionMiss` 给出原因码（`llm-timeout` / `llm-error` / `gate:G3` / `no-window`），只是事实记录，不是替代值。

校验与钳制（全部有确定行为，不留“看情况”）：

| 字段 | 规则 | 越界行为 |
|---|---|---|
| `turnId` | `^[A-Za-z0-9_:-]{8,96}$` | 缺失 → 服务端派生 `sha1(session + "\u0000" + message)[0:16]`（确定性，同轮重试同值，幂等成立） |
| `message` | ≤8000 字 | 截断到 8000（只少上下文，不拒绝） |
| `stateBudget` | [120, 2000] | 钳制 |
| `emotionBudget` | [120, 600] | 钳制 |

- **超时 2500ms**：这个请求内含一次自评（E8），不是纯读。550ms 给读库与装配，其余给自评 1500ms 死线 + 200ms 余量。
- **与召回并发**：插件侧 `turnBlock` 与 `loadMemoryBlock` 同时发（`index.ts:2031-2035` 已支持“先按 `turnSlot=0` 建块、拿到状态后再重裁”），本轮墙钟是 `max(召回, turn)` 而不是相加。召回预算本就 2500ms（`recallTimeoutMs`），自评 1500ms 落在它之内 ⇒ **不增加首字延迟**。
- 不保留 `GET` 形态（见 E14）。

### E8 自评：在注入路径内 inline 完成

```json
{
  "turnId": "t-8841", "session": "s", "message": "这个又炸了",
  "window": [{ "role": "user", "text": "…", "at": "2026-12-06T14:39:00Z" }],
  "prior":  { "label": "还行，有点钝", "valence": 0.05, "arousal": 0.30, "at": "2026-12-06T14:39:00Z" },
  "self":   { "axes": { "…": 0 }, "values": ["…"], "openLoops": ["…"] }
}
→ 200 { "before": {…}, "after": {…}, "trigger": { "quote": "…", "referent": "…" },
        "gates": [{ "g": "G5", "ok": true, "drift": 0.06 }], "wrote": true }
```

**落地形态**：`appraise` 不是独立对外接口，而是 `/v3/soul/turn` 内部的一次调用（服务内部函数 + 同一事务收尾）。留一个 `POST /v3/soul/emotion/appraise` 只为两个用途：回放脚本、单测注入假模型。它不参与生产注入。

- 为什么必须 inline：异步只能拿到**上一轮**的 `after`，注入永远滞后一轮——“读完这句话的我是什么状态”，只有在拿到这句话、且在本轮生成之前，才可能算出来。滞后一轮还会让 `行 2 读之前` 变成上一轮的说法，段落自相矛盾。
- 为什么必须并发：自评 1500ms 与召回 2500ms 相加是 4s，用户可感；并发取 `max`，自评整个藏在召回预算里。
- 硬死线 **1500ms**（低于召回 2500ms）。超时 = 这一轮没有读数，见 E12。
- 幂等：唯一索引 `(team,user,agent,turn_id,phase)`（ADR-0031 D7），重复调用返回已存行，`wrote=false`。

**六道闸门（全部 all-or-nothing，不做局部保留）**：

| 闸门 | 验什么 | 不过怎么办 |
|---|---|---|
| G1 | JSON 可解析、字段齐、数值域内 | 丢弃整条，`emotionMiss=gate:G1` |
| G2 | `label` ≤24 字、单行、无换行；可为 null | 截断到 24 字（唯一允许的修正） |
| G3 | `trigger.quote` 必须逐字出现在 `message` 或 `window` 里 | 丢弃整条，`gate:G3` |
| G4 | 归属：`trigger.referent` 不能是“她自己的事”而 `quote` 是用户的话 | 丢弃整条，`gate:G4` |
| G5 | `before` 相对 prior 的漂移 `|Δv| ≤ 0.35` | 丢弃整条，`gate:G5` |
| G6 | `label` 不含指令词/元话语（“你应该”“作为 AI”“请记住”） | 丢弃整条，`gate:G6` |

G3 是这套设计的承重墙：**模型必须指到一句真实说过的原话**。指不出，说明它在编，整条不算。反过来说，只要 G3 过，注入面每一行都能追到一条带时间的事实——这正是 m01467 要的。

### E9 观测接口

```http
GET /v3/soul/emotion/trace?team=t&user=u&agent=a&hours=24&limit=50
→ { "code": 0, "data": {
      "window": { "since": "…", "to": "…", "hours": 24 },
      "stats":  { "status": "ok", "total": 12, "hits": 11, "misses": 1,
                  "hitRate": 0.917, "byMiss": { "llm-timeout": 1 } },
      "turns": [ { "turnId": "t-8841", "at": "22:41", "session": "s",
                   "status": "hit", "miss": null, "traceId": "e-8841",
                   "before": { "label": "…", "valence": 0.05, "arousal": 0.40 },
                   "after":  { "label": "…", "valence": -0.42, "arousal": 0.58 } } ] } }
```

`turns` 每轮一行，来源是账本表 `soul_emotion_turns`（`turn_id` + 租户为主键，记 `status=hit|miss`、`miss_reason`、`trace_id`）——读数表只记「读到了什么」，只靠它，没读出来的轮次在时间轴上等于不存在。`before`/`after` 由 `soul_emotions` 按 `turnId` 挂回；`phase` 为空的历史行不挂（它们没有「这一轮」的身份）。`hours` 夹在 1–720，`limit` 夹在 1–200。

实现：`MemoryCore/src/gateway/soul-emotion-trace-endpoint.ts`；账本写入在 `soul-turn-endpoint.ts` 的 `buildSoulTurn`（写失败只 warn，不影响本轮注入）。

没有读数的轮次也出现在时间轴上：`"after": null, "miss": "llm-timeout"`。**缺席要可见**——否则“为什么这几轮她像没情绪”永远查不出来。

`POST /v3/soul/injection`（已有，`memory-client.ts:2206`）增一个字段：

```json
"emotion": { "traceId": "e-8841", "chars": 94, "lines": 3, "dropped": 0, "labelDropped": false }
```

`/v3/soul/injection/stats` 的 `emotion` 块（`soul-injection-stats-endpoint.ts`）：`{ status:"ok", total, hits, misses, hitRate, byMiss }`；`total=0` 时 `hitRate` 为 `null`（0/0 不是 0%，写 0 会把「还没开始跑」画成「全挂」）。闸门拒绝不单列字段——它就是 `byMiss` 里的 `gate:G3` 这类原因码，**拒绝和超时在同一个维度上**：都是「这一轮没读出来」。

账本缺实现（`emotionTurnStats` 不在 store 上）时 `status:"skipped", reason:"no_ledger"`；宿主没起 core 或取 store 抛错是 `no_store`；读库抛错是 `db_error`。三者分开，排障时才知道该往哪看。

**没有 `degradedRate`。** 没有降级这回事，就没有可降级的比率；能看的只有“多少轮真的读出来了”和“为什么没读出来”。

### E10 稳定段每轮按版本取，不留定时器

`refreshIfStale` 现在是 6 小时整卡重拉（`index.ts:2006`），一次 1500 字正文 + 十几次 SQLite 读。Core 已有轻端点 `/v3/soul/card/meta`（`soul-card-endpoint.ts` 路由表，测试见 `soul-card-endpoint.test.ts:18`）：

```
每轮：GET /v3/soul/card/meta?team&user&agent   → { version, hash, chars }
      version === cached ? 跳过 : GET /v3/soul/card
```

**6 小时定时器删掉。** 每轮都问 meta（3ms），版本变了才取卡；定时器只是“万一 meta 也被缓存”的保险，而它同时是第二个陈旧来源——两个来源就必然有一天对不上。meta 自身的缓存问题用 `Cache-Control: no-store` 解决，不用第二个时钟。

### E11 时序与延迟预算

```
agent/pre-step
  ├─ GET /v3/soul/card/meta            p50 3ms    p95 15ms    超时 500ms
  ├─ GET /v3/soul/card（版本变才发）    p50 40ms   p95 200ms   超时 2000ms
  ├─ Promise.all
  │   ├─ POST /v3/soul/turn
  │   │    ├─ 读 prior / 上次读数        p50 30ms   p95 120ms
  │   │    └─ 自评（inline）             p50 900ms  p95 1500ms  死线 1500ms  ← 唯一 LLM
  │   └─ 记忆段 /v3/recall（≤2500ms，已有）
  ├─ turn 先回 → 先拼 性格/状态/情绪；记忆回来再按剩余预算裁入
  └─ 注入 → 模型生成
```

墙钟 = `max(召回, turn)`，不是相加。自评 p95 1500ms 落在召回 2500ms 预算内 ⇒ **正常情况下首字延迟不变**。

**注入路径上只允许一次 LLM 调用，且必须并进并发组、死线短于召回预算。** 串行叠 1.5s 会把首字推到 4s；串行新增一律不接受——“一次只多 800ms”在召回慢的轮次上是叠加，不是平均。

### E12 没有中间态

这套系统只有两种状态：

| 状态 | 注入面 | 库里 |
|---|---|---|
| 这一轮读出来了 | 有 `sections.emotion`，行 1 起 | 一行 `soul_emotions`（before/after/trigger） |
| 这一轮没读出来 | 没有这一段（不是空段，是没有） | 没有新行；trace 里记 `miss` 原因 |

**没有第三种。** 具体禁止：

- 禁止用 prior 值渲染一段“看起来像读数”的文本（假的是最坏的一种，模型会把假的当事实，人以为系统在正常工作）；
- 禁止复用上一轮渲染好的段落（段首挂着 `22:41`，内容是两小时前的，等于在提示词里写假时间戳）；
- 禁止半条（G6 不过就只留轴、G2 不过就截断 label）；半条也是编。

没读出来就是缺陷，处理方式是**修让它没读出来的原因**：超时就查超时预算与模型延迟，`gateRejects` 高就改 prompt 与粒度示例。SLO 只有一条：`hitRate ≥ 95%`，低于它就是 bug，不是“降级策略不够”。

性格段可以缓存 30 分钟：六轴漂移慢、不带时刻。**这是两段唯一的差别**，不是降级，是寿命不同（E1）。

### E13 展示：三处，不要第四处

1. **会话内不展示。** 模型看到的就是注入文本本身。
2. **时间轴**（E9 的 `/v3/soul/emotion/trace`）：唯一给人看的面。一眼回答三件事——这轮她读到什么、为什么是这个值、有没有真进提示词。缺席也在上面。
3. **注入健康面**（`/v3/soul/injection/stats`）：`emotion.hitRate` + `emotion.gateRejects`。

不做独立“情绪面板”：它只会变成第二个渲染器，与注入面分叉。

### E14 不并存：一次切换

插件与 Core 同仓（`dsh-plugin/` 与 `MemoryCore/`），同版本发布，因此**不做双形态**：

- 不保留 `GET /v3/soul/turn`。
- 不加 `soul.turnPostEnabled` / `soul.emotionEngine` 这类阶段开关。
- 旧插件打到新 Core 会 404，属部署错误，日志报错即可——那种情况 Character 段本来也一起失效，靠开关救不回来，只会把错误藏起来。

回滚只有一条路：`git revert`。新列全部 nullable，但不为回滚保留第二套读写路径。

## 判据（机器可验）

| # | 判据 | 验法 |
|---|---|---|
| 1 | 稳定段无情绪节 | `curl /v3/soul/card \| grep -c '你当前的情绪'` == 0 |
| 2 | 格式 | 情绪段行数 ∈ {1,2,3}，每行 `- ` 起，行 1 匹配 `^- (\d\d:\d\d\|\d\d-\d\d \d\d:\d\d) ` |
| 3 | 每行可 join | 扫最近 200 条注入快照，全部能按 `(session, turnId, asOf)` 命中 `soul_emotions` |
| 4 | 幂等 | 同一 `(session, turnId)` 连发两次，`sections.emotion` 逐字节相同，`soul_emotions` 行数不变 |
| 5 | 库里只有真读数 | `select count(*) from soul_emotions where phase='after' and evidence_quote is null` == 0 —— G3 保证每条读数都指着一句真说过的话；这条为 0 就证明没有一条是凑出来的 |
| 6 | 时钟无关 | 把系统时间拨 +48h，同一条读数渲染出的行 1/行 2 **逐字节不变**（2026-12-07 起情绪节只剩这两行，心境只在尾巴） |
| 7 | 并发 | 打开慢召回（灌 2400ms），总墙钟 ≤ 2600ms，证明两者并发而非相加 |
| 8 | 失败不留假值 | 停掉 LLM：`sections.emotion` 不存在、`emotionMiss=llm-timeout`、`soul_emotions` 零新增行、`hitRate` 下降 |

判据 6 是“删干净了”的机器证明：只要还有人偷偷做衰减，拨时钟必然露馅。

## 实施（一次切换，不灰度）

| 步 | 删 | 加 / 改 |
|---|---|---|
| 1 | — | `core/soul/emotion-appraisal.ts`（契约 + G1–G6）、`emotion-appraisal-prompt.ts`（含粒度示例，模板降级为示例） |
| 2 | `episode.ts` 的 `scoreAffect` / `appraiseBlameSlots` / `episodeAppraisalRaw`；`emotion.ts` 的 `EMOTION_TEMPLATES` / `pickTemplate*` / `applyAppraisalConsistency` / `emotionFromSignal` 的 `|v|` 反推 | 自评写路径（`soul_emotions` 加 `phase` / `turn_id` / `evidence_quote` 列，`episode_id = turnId#phase` 幂等） |
| 3 | 四处衰减判据（E6 表） | `POST /v3/soul/turn` 收 `message`/`turnId`，inline 调自评 |
| 4 | `soul-prompt.ts:506` 卡内情绪节；`turn-state-assembler.ts:658` mood 行；`appraisalClauses`/`baselineToneOf`/`moodWordFor`/`emotionBehaviorHint` | `EMOTION_SECTION_MAX_CHARS=240`；插件顺序改成 记忆→场合→性格→状态→情绪 |
| 5 | `index.ts:2006` 6h 定时器；`GET /v3/soul/turn` | `card/meta` 每轮探测；`/v3/soul/emotion/trace`；`stats` 加 `hitRate`/`gateRejects` |

顺序有意义：先有自评写路径（步 1–2），注入面才有东西可读；先删衰减（步 3），渲染才不必再猜。反过来做会有一段“新注入读旧衰减值”的中间态——那正是 E12 禁止的东西。

## 退场清单（2026-12-07 落地）

删干净的标准只有一条：**生产入口能不能走到它**。测试不是消费者——一个符号若只被测试引用，它就是死代码或未完成的半成品，而不是“会被走到的分支”。三条公理：

1. **A1 注入面只补偿模型看不见的事实**（时刻 + 原话），不放结论与指令（用户 m01467）。
2. **A2 一个事实只能有一个权威源**；第二来源是矛盾源（r7a2 生产同秒实测：卡印「意外」、尾印「平静」）。
3. **A3 中间量必须驱动一个可观测下游**（文本 / 预算 / 召回 / 路由），否则是装饰。由 A3 推出的唯一合法“接入”形态是**驱动系统参数**，不是把值写进提示词。

| 处置 | 符号 / 文件 | 理由 |
|---|---|---|
| 删 | `appraiseEmotion`、`applyAppraisalConsistency`、`pickTemplate`、`pickTemplateRaw`、`appraisalFromEpisode`、`episodeAppraisal`、`episodeAppraisalRaw`、`emotionEventFromEpisode`、`emotionReappraisalFromEpisode`、`reappraisalDiffers`、`emotionFromSignal` | 第二标签源：同一件事与 LLM 自评各判一次，必然打架（A2） |
| 删 | `scoreAffect` | 词表打分只服务旧评价链；极性判断归模型 |
| 删 | `EMOTION_TEMPLATES`、`TEMPLATE_BY_LABEL`、`EMOTION_LABELS`、`EMOTION_TEMPLATE_VERSION`、`templateHalfLifeHours`、`EMOTION_HALF_LIFE_SCALE`、`APPRAISAL_RULE_REV`、`rankLabelsByPad`、`padTriple`、`padUnit`、`padIsReading`、`EMOTION_PAD_NEAR_MAX` | 24 模板降级为 prompt 里的粒度示例（ADR-0031 D6），不再是枚举或查表 |
| 删 | `decayedStoredIntensity`、`isStoredEmotionExpired` | 代码侧判死 = 拿衰减值凑一行（E6）；年龄由读数自带的 `at` 承担 |
| 删 | `emotion-behavior.ts` 整文件（`moodWordFor` / `behaviorFromMood` / `shape` / `tone` / `initiative`） | 七档词与三张映射表算完即弃，唯一被消费的只有 `kind==="withdraw"`（A3） |
| 删 | `turn-state` 的 `flags` 八字段（`tone`/`initiative`/`repairFirst`/`evidenceStrict`/`disclosure`/`uncertainty`/`goalReminder`/`reconnect` 及 `MOOD_LABEL_*`/`reconcileMoodLabel`） | 组装完只进审计，插件从不读；派生档位名是第二标签源 |
| 留 | `renderMoodLine` / `baselineToneOf` / `emotionBehaviorHint` | 只服务召回行与 `promptMoodBias`（内部判断提示），**不进注入面** |
| 留 | `integrateMood` 里的 `decayedIntensity` | 聚合权重（多条读数合成一个心境），不是给单条读数判死 |
| 留 | `isEmotionExpired` / `pickCurrentEmotion` / `moodFocusOf` / `moodGrowthGate` / `moodBiasLine` / `objectRecurrence` | 各有活的生产消费者（判断轨、注意力、召回） |
| 留 | `episodeRepaired` / `REPAIRED_STANCE` | 承诺链语义（“他后来补上了”），不是情绪判定 |

回归钉子：`MemoryCore/src/core/soul/__tests__/emotion-rules-chain-retired.test.ts` —— 上面“删”列的符号若再出现在 `episode.ts` / `emotion.ts` / `turn-state-assembler.ts`，或 `emotion-behavior.ts` 被重新加回，用例直接红。

## 风险

| 风险 | 缓解 |
|---|---|
| 模型编一句没发生过的情绪 | G3 必须指到原话 + G4 归属校验；指不到整条丢弃 |
| `hitRate` 上不去 | 当成 bug 修：prompt 里给粒度示例、收紧输出 schema、查模型延迟；不引入替代值 |
| 注入面每轮少一段，模型变得“没有情绪” | 缺席可见（trace + hitRate），且 `hitRate` 是发布门槛而非运行期策略 |
| 情绪段被当规则执行 | 与状态段分离（E3），无“你应该”类句式，G6 拦指令词 |
| 240 字装不下 | 淘汰顺序明确（E5），先丢对照再丢 before，行 1 固定 |
| `turn` 每轮读库成热点 | 单查询 + 索引 `(team,user,agent,session,created_at DESC)`，p95 120ms 已含余量 |

## 附：与 ADR-0031 的关系

- 0031 定“谁判、判什么”（LLM 每轮自评 before/after + 六闸门 + 存储）；
- 0032 定“怎么进提示词、怎么问、怎么看”（两层分工 + 两个接口 + 一个观测面 + 没有中间态）。
- 0031 D1 的代码衰减、D4 的 `lingersHours`、D7 契约里的 `intensity`/`dominance`/`source` 由本 ADR 作废（见头部取代行）。
- 0031 D2 的“同步”由 E8 精确化：inline、与召回并发、死线 1500ms。
