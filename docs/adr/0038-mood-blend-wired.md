# ADR-0038：混合情绪接上真数据，别再让读侧对着空字段说话

- 状态：已采纳（2026-12-07 落地）
- 关联：ADR-0032（情绪注入面）、ADR-0033（性格段行为事实）

## 背景

`SoulMoodState` 上有个 `blend?: { label, intensity }` 字段，读侧 `renderMoodLine` 早就把它写成了
人话：「愧疚里带着着急（懊恼）」——两个情绪叠在一起时不只报一个标签。`compoundMoodName` 还专门维护了
六组有公认说法的复合名（愧疚+着急=懊恼、失望+恼火=憋闷……），其余组合不硬造。

问题是：**写侧一直是空的。** 全仓 `blend` 的出现只有三处——类型声明、读侧判断、两条用手搓 mood
构造 `blend` 的单测。生产路径（`assembleSoulTurn`）从来没给这个键赋过值，`soul_state` 也只留
最后一条标签与强度，没有第二条。于是那段分支在生产是死路：代码在、判据在、复合名表在，数据永远不到。

这正是 ADR-0032 的 A3 要禁的那种形态：**中间量必须驱动可观测下游**。反过来也成立——下游在，
中间量没来源，等于给未来留了一个「看起来支持、实际从不发生」的能力。

## 决定

1. **接上写侧，不删读侧。** 复合情绪是真信息（她同时愧疚和着急，比只说愧疚更接近事实），
   而且判据已经在，不需要新模型调用。
2. **来源唯一：同批在场读数里第二强的那条标签。** 新增 `pickMoodBlend({ primaryLabel, readings, now })`：
   排除主标签自身，按 `decayedIntensity`（半衰期衰减到此刻）取最强的一条。
3. **门是 0.3，与读侧一致。** `BLEND_MIN_INTENSITY = 0.3`：不及门的第二条不配叫「带着」——
   衰减后只剩一点余温的情绪，说出来只会让人以为她还在气。
4. **没有主标签就没有混合。** `primaryLabel` 为空直接返回 undefined：主情绪缺席时，
   第二条不能独自成段（那会变成「无缘无故的着急」）。
5. **半衰期与慢心境同源。** 取 `soul_mood_state.half_life_hours`，没有行时用 36（与本函数其余段一致），
   不另设一个只给混合用的常数。
6. **读不到就不写键。** `listSoulEmotions` 缺席或抛错时只报一条；不拿 `soul_state` 的旧标签凑数。

## 为什么不选别的

- **删掉 blend 字段与那段渲染**：能立刻消除死代码，但也删掉了一个真表达力，而且 `compoundMoodName`
  的六组复合名是人工校准过的口径，删了以后要重建。
- **在 worker 写入侧算好 blend 存库**：`soul_state` 是每租户一行，加列要迁移；而 blend 的含义是
  「此刻还压着哪一条」，随时间衰减，存下来就固定了，读侧每次都要重新判死。读侧算更诚实。
- **用 `emotionIntensity` 排序而不衰减**：落库强度是写入时刻的值，两小时前的 0.5 和刚才的 0.5
  不是一回事；不衰减就等于把旧情绪永久挂在「带着」里。

## 判据

- **A1（只给数据）**：混合只说「A 里带着 B」，复合名只从固定表取；不解释因果、不给档位、不给建议
  （行为提示仍由 `emotionBehaviorHint` 单独给，且只挂在主情绪上）。
- **A2（一个权威源）**：blend 只有一个写点（`assembleSoulTurn`），一个算点（`pickMoodBlend`）。
- **A3（可观测下游）**：接上之后，「A 里带着 B」必须能在真实 turn 响应里出现——集成用例钉住这一点。
- **A4（不编造）**：读不到同批读数时不得出现「里带着」。
- **A5（衰减）**：三条半衰期前的一条 0.9 强度读数必须掉到门下（0.1125），不得算作混合。

## 后果

- 每轮多一次 `listSoulEmotions(limit 8)`（仅当有存活主情绪时）；失败 fail-open。
- 注入面在最坏情况下多十几个字（`里带着着急（懊恼）`）。
- 复合名表仍是六组；表外组合只写「A 里带着 B」，不硬造名字（行为不变）。

## 落地清单

- `MemoryCore/src/core/soul/emotion.ts`：`BLEND_MIN_INTENSITY`、`pickMoodBlend`。
- `MemoryCore/src/core/soul/card-service.ts`：`moodHalfLifeHours` 提升到函数级；有存活情绪时读
  `listSoulEmotions`，映射成 `EmotionEvent`，算 blend 并挂到 `mood.blend`。
- 用例：`soul-emotion.test.ts` 的 `pickMoodBlend` 三判据；`card-service.test.ts` 的复合名集成用例 + 无读数负控。
- 文档：`docs/soul-self-maintenance.md` 5.63。
