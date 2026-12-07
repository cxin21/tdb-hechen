# ADR-0033：性格节改成「带时刻的行为事实」，不再给六轴读数与综合结论

- 状态：已采纳（2026-12-07 落地）
- 取代：无（在 ADR-0028 / ADR-0032 的注入面口径上收口）
- 关联：ADR-0032（情绪注入面：只给事实与时点）、用户 m01467（注入面只给数据与时点，不给结论与指令）、用户 m01230（第四段要每轮实时）

## 背景

第四段（性格）此前由 `characterSection` 渲染，每轴一行 `- warmth（热情）0.62：<含义>`，再加一行 `- 综合分析性格：<标签>（<gloss>）`。这段文本被注入**两遍**：冻结卡的系统提示词里一份，每轮 volatile 块的 `sections.character` 里再一份。

三个问题叠在同一个形态上：

1. **数值是低分辨率结论。** 0.62 这个读数对模型没有信息增量——它手里有原话，反而是「0.62 = 比较热情」这种映射覆盖掉它自己的判断。与 m01467 的判断面冲突。
2. **综合结论是替模型下判断。** 「综合分析性格：严谨偏克制」这类句子把「她怎么做事」压缩成一个形容词，模型随后会照着形容词演，而不是照着她真正做过的事。
3. **同一事实两个权威源。** 卡里冻结一份、每轮现算一份，两处数值天然不一致（ADR-0032 A2 已在情绪段收口过同一类问题）。

## 决定

性格节的注入形态改成：**只给带时刻的行为事实**。

- 素材只取 `soul_episodes`：事件时刻 + 场合标签 + **她自己当时的原话**（`agentStanceFull || agentStance`）。
- 逐行形态固定为 `- MM-DD HH:mm（场合）你：<她的原话>`，整节标题 `## 【你最近是怎么做的】`。
- 选择规则是纯函数（`selectBehaviorRows`）：未归档、时刻可解析且不晚于 now、近 14 天、她说过话、当时对方也在说（`userStance` 非空，防助手独白）、同一句原话去重；排序 = 与本轮话题的二字词交集降序 → 时刻降序 → episodeId 升序（完全确定性）。
- 预算：最多 6 行、整节 ≤600 字，超出丢尾行、不切半句。
- **稳定段不再有性格节。** `renderSoulPromptV1`（注入面的唯一人格段，即 `card.prompt`）从九节降到八节。面板用的 `card.blocks`（`card-v13` 的 character 块）仍按层展示——那是展示面、不是注入面，本 ADR 只裁注入面。
- 每轮段的素材读失败按「没有」处理：空串，不编造（fail-open）。

## 为什么不是「把数值换成行为句」

行为句仍然要由六轴翻译层（`temperament.ts`）生成，等于把「轴值 → 形容词」的映射换个句式保留，模型读到的还是结论。要把「她怎么做事」讲清楚，唯一带证据的来源是她自己的原话 + 时刻，所以素材换源，不是换措辞。

## 为什么行为事实只留 14 天、6 条

更早的行为已经由人格卡（声明层）、叙事层、L3 画像承担；每轮段的作用是「这一阵她是怎么对人」。6 条是阅读预算：再多就变流水账，模型反过来抓不住重点。600 字与插件侧 `PERSONA_SECTION_MAX_CHARS = 1000` 的关系是「本节自己不超 600，插件无需二次切」。

## 判据（可机器判定）

- **A1 无结论**：`renderSoulLiveBehavior` 的输出不得出现 `综合分析性格`、任一轴名（warmth/agency/rigor/openness/stability/boundary）、以及 `\d\.\d{2}` 形态的读数。
- **A2 可追溯**：每一行都必须能回指一条 episode（时刻 + 场合 + 原话逐字可查）。
- **A3 中间量驱动下游**：选择结果直接决定注入文本的行数与内容；空则整节不出现（不留空标题）。
- **A4 自污染防线**：新节标题登记进 `INJECTED_BLOCK_MARKERS` 与插件 `INJECTION_TEXT_MARKERS`（两侧逐字相等），用户引用该标题不会被写回 L0 学成她的发言。

## 后果

- 模型看到的是「11-06 09:20（纠正）你：我先跑了一遍复现，把日志抓全再改」，而不是「严谨 0.62」。要判断她此刻严不严谨，模型自己从这几条事实里读。
- 时刻按**本机本地时区**渲染。`soul_episodes.at` 是 `toISOString()` 写的 UTC 时钟，直接切前 16 位会让 +08 的读者整体偏 8 小时（「今早做的」被读成「昨天半夜」）。
- 六轴状态仍然计算、仍然漂移、仍然可查（`/v3/soul/trait-state`），只是不再直接进注入面——它降级为内部状态与面板读数。
- 卡面 `sources.character` 仍标 `observed`，但块内容不再由轴值渲染（卡的 character 块与注入段是两条路径，后续如需一致再单独收口）。

## 落地清单

- 新增 `MemoryCore/src/core/soul/behavior-evidence.ts`（选择 + 格式化，纯函数）。
- `MemoryCore/src/core/soul/soul-prompt.ts`：删 `characterSection` / `AXIS_MEANINGS` / 本地 `fix2`；`renderSoulLiveCharacter` → `renderSoulLiveBehavior`；sections 九节 → 八节。
- `MemoryCore/src/core/soul/card-service.ts`：`assembleSoulTurn` 增可选 `focusText`；性格段改读 `listSoulEpisodes` + `selectBehaviorRows`。
- 标记：`MemoryCore/src/gateway/injection-guard.ts`、`dsh-plugin/src/injection-markers.ts` 各加一条（旧标题保留，历史 L0 还要认得）。
- 测试：`behavior-evidence.test.ts`（选择规则 8 例）、`behavior-surface.test.ts`（注入形态与 A1/A3 守卫 4 例）、`card-service.test.ts` 两条旧断言改成新语义。
