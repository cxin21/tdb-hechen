# ADR-0040 对方模型 = 可数事实行

- 状态：已接受（2026-12-07）
- 关联：ADR-0028 / ADR-0032 / ADR-0033 / ADR-0036 / ADR-0037 / ADR-0038
- 代码：`MemoryCore/src/core/soul/meta-perception.ts`、`MemoryCore/src/core/soul/person-state.ts`、`MemoryCore/src/core/soul/card-service.ts`

## 1. 背景：一个一直空着的槽

`soul_person_state.model_json` 这一列早就存在（`MemoryCore/src/core/store/soul-event-ddl.ts` 的 `soul_person_state` 建表），但此前从未真正写入——`person-state.ts` 只把上一次的 `model_json` 原样搬运，读侧拿到的永远是空壳。

结果是「关于对面」只能靠 persona_state 四轴与叙事层说话，而这两者给的是低分辨率的档位与倾向。用户铁律（2026-11-27）：注入面只给数据与时点，不给结论与指令。空槽要填的不是判断，是可数事实。

## 2. 决定（6 条）

1. 每次 `derivePersonState` 都从窗口内事件**重算** `model_json`（不是追加）。四轴走漂移与衰减，这里不走。
2. 新模块 `MemoryCore/src/core/soul/meta-perception.ts` 承载计算：`META_WINDOW_DAYS=42`、`META_HALF_LIFE_DAYS=21`（只用于独立性判定，不缩放计数）、`META_MIN_INDEPENDENT_DAYS=2`、`META_MAX_ROWS=3`、`META_MAX_CHARS=220`、`META_QUOTE_MAX_CHARS=36`。
3. 三组事实：`expects_role` / `investment` / `tolerance`；`META_NEGATION_KINDS=correction/complaint`。
4. 注入面落在稳定段「关于对面」末块（`card-service.ts` 的 `readCounterpartFacts`）：只渲染同时带「数字 + 时刻 + 逐字引文」的行，三要素缺一整块不写。
5. 行形态逐字：
   - expects_role：`他 N 次里 M 次为「<label>」（最近 MM-DD HH:mm「<quote>」）`
   - tolerance：`他 N 次纠正里 M 次说「<label>」（最近 MM-DD HH:mm「<quote>」）`
   - investment：`他来了 N 次，最近 MM-DD HH:mm（「<quote>」）`

   `label` 是命中他原话的字面片段（如「是我搞错」），不是「接受/抵触」这类归类词。
6. 反证识别（`meta:denied`）延后一版；本版先用 resignation 与 trusted（「你自己决定」这类交权措辞）做软抑制。praise 计入 investment，不计入 tolerance。

## 3. 为什么不选别的

- **为什么不写命题**：档位词、「我猜」前缀、讨好/投射黑名单这些防御，前提都是命题要进注入面。命题根本不进，防御就不需要。任何写进提示词的状态行都必须能追溯到一条带时间的事实，低分辨率结论只会覆盖模型自己的判断（2026-11-27）。
- **为什么不做衰减**：计数要可数，4 次不能变成 2.3 次。42 天窗口与 persona_state 四轴 120 天半衰期是两种口径——四轴测「他长期是个什么样的人」，这里测「最近一个多月他怎么和我说话」。`META_HALF_LIFE_DAYS=21` 只用来判两条命中是否独立，不参与任何数字缩放。
- **为什么不用新表**：`model_json` 是每轮重算的派生视图，不是账本。既然每轮都从事件重算，落库就只是缓存，复用既有列即可，零 DDL。

## 4. 判据（M1–M8，可机检）

- M1 三要素缺一不渲染：缺数字、缺时刻、缺引文，整块不出现。
- M2 `count` / `total` 必须是整数，且 `count <= total`。
- M3 空 window 返回空数组，不占位、不写「暂无」。
- M4 越界夹取：行数超 `META_MAX_ROWS` 取前 3，字符超 `META_MAX_CHARS` 截到 220。
- M5 引文长度 ≤ `META_QUOTE_MAX_CHARS=36`。
- M6 `model_json` 坏形状解析返回 `null`，不抛、不猜。
- M7 `label` 必须是他原话的字面片段，归类词不得出现在 label 位。
- M8 重算幂等：同一窗口跑两次得到同一份 `model_json`。

## 5. 后果

- **读侧**：`/v3/soul/card` 的「关于对面」多出至多 3 行可数事实——模型看到「他 7 次里 4 次为『是我搞错』」，而不是「他倾向于认错」。
- **写侧**：`derivePersonState` 每轮多一次窗口扫描与聚合；`model_json` 由搬运改为重算，历史空值自然被覆盖。
- **注入预算**：上限 3 行 / 220 字符（不含包装），稳定段体量可控。

## 6. 落地清单

| 文件 | 动作 |
| --- | --- |
| `MemoryCore/src/core/soul/meta-perception.ts` | 新增：窗口取值、三组事实统计、行渲染与夹取 |
| `MemoryCore/src/core/soul/person-state.ts` | 改：`model_json` 由搬运改为每轮重算 |
| `MemoryCore/src/core/soul/card-service.ts` | 改：`readCounterpartFacts` 渲染稳定段末块 |
| `MemoryCore/src/core/store/soul-event-ddl.ts` | 不动：`soul_person_state.model_json` 已存在 |

数据库迁移：**零 DDL**——列已存在，无新表、无新索引、无回填脚本。
