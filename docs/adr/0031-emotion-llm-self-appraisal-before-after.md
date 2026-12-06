# ADR-0031 情绪从「规则判定」换成「每轮自评：读前 / 读后双读数」

- 状态：设计定稿（2026-12-06），待实施 P0
- 决策者：何晨（m00164「情绪的提取也改成LLM提取吧，这样准确一点，带上对话上下文和本轮对话前情绪判断对话后情绪」；m00222「同步；自由文本，现在的情绪label根本不像一个人的情绪；如果只用来展示不参与计算就不保留五维了，你自己看最优方案是什么吧」）
- 取代：ADR-0029 的 emotion→behavior 表达层；ADR-0030 D4 中「用规则算出的 valence/arousal 调制句式」这一实现路径（连续化方向保留）
- 保留：ADR-0028 的声明/观察双层；ADR-0030 D1 的锚/状态/履历三层；`docs/soul-self-maintenance.md` 的运行口径
- 强约束：m01467 —— 注入面只给带时间的事实，不给启发式档位、评分与猜测

## 背景：判据全过，人说不像

ADR-0030 已经点明「像不像按规格打字的人」不等于「像不像她」。本轮把情绪链整条读完后，量化到具体位置：

| 跳 | 位置 | 现状 | 信息损失 |
|---|---|---|---|
| 事件源 | `MemoryCore/src/core/soul/episode.ts:953` | 只取 `role=user` 的行 | 她的处境、目标、上下文不在输入里 |
| 分类 | `episode.ts:615` | 八张正则词表 → `kind ∈ 8` | 语气、指代、分量 |
| 打分 | `episode.ts:779-822` | `valence = KIND_BASE_VALENCE[kind]`（常量） | 同类内部全部差异：**所有 complaint 效价逐位相同** |
| 评价 | `episode.ts:1221-1400` | 四组硬编码向量 | 真实的目标相关性、控制感、规范差异 |
| 选模板 | `emotion.ts:528-625` → `:634` | 20+ 条 if 优先序栈 | 栈后全部候选；顺序是历史事故的补丁集合 |
| 取形状 | `emotion.ts:196-251` + `episode.ts:1534-1552` | label/valence/arousal/dominance/halfLife 全取常量 | **最终只有 intensity 是真算的** |

并行通道 `l1_records.valence/arousal`（LLM 读原文给的，`l1-extractor.ts:1363`、`:1378`）→ `recentAffectSignals`（`worker.ts:3463`）→ `emotionFromSignal`（`emotion.ts:1300`）→ 用 `|v|` 的符号反推 label。**这里已经有 LLM 的数字，但被规则重新贴了标签**，而且标的是「这段话的情绪」，不是她的。

## 根因

1. **主体缺失**：输入里只有「他说了什么」，没有「她的处境」。`episode.ts:1520-1531` 还明确把 work 事件排除在情绪之外。没有主体侧输入，任何判断器都只能输出「这段话像什么情绪」。
2. **参照点缺失**：判断是单点函数 `f(当前消息)`。同一句「这个又炸了」，在她刚交付完 vs 被同一个问题打回三次之后，应该是两种情绪；规则给同一个。
3. **语义在入口就被压成 8 格**：可分辨状态上界约 8×3，分辨率不够只能靠「综合分析情绪」这类结论句掩盖（`soul-prompt.ts:287-307`）。

## 决策

### D1 职责二分：LLM 做语义，代码做状态

- **LLM**：读上下文 + 她上一刻的状态 → 输出 `before` / `after` 双读数 + 触发点原话。
- **代码**：before 的先验、mood 积分（多条读数的聚合统计）、`turn_id` 幂等、预算裁剪、六道闸门、时钟钳制。
- **绝不交叉**：LLM 不做算术（钳制、积分），代码不做语义（选标签、判轻重、判过没过期）。

> **2026-12-06 收窄（ADR-0032 E6）**：本条原写「代码做时间衰减」——已作废。代码不再按任何半衰期改写历史读数；时间只用来告诉模型「这是多久以前的」。半衰期是假设，模型读原话才是事实。

### D2 每轮一次**同步**自评，一次调用出 before / after

注入发生在 turn 开始时（`soul-card-endpoint.ts:430`），但现行接口拿不到本轮用户消息（`memory-client.ts:2162` 只传 session/person）。因此：

```
插件（已有本轮文本，index.ts:2030）
  → POST /v3/soul/turn { session, person?, current_message, turn_id? }
  → Core: prior = 上一条 after 原样 + 距今多久（不衰减，ADR-0032 E6）
          窗口 = 最近 ≤12 条消息 / ≤6 轮 + 她当前 axes/label/未完的事 + persona self 段
          一次 LLM 调用 → { before, after, trigger, confidence? }
          六道闸门；不过 → 本轮无读数，不落行、不注入（ADR-0032 E12）
          落两行（before / after），turn_id 幂等
          用 after 渲染注入
```

为什么同步：异步等于晚一轮，「此刻」退化成「上一轮」，before/after 就只是一对历史记录。因果正确性要求回复必须在「读完这句话之后」的情绪下生成。代价用硬超时 1.5s（与召回并发，不增加总延迟）控制；超时就是这一轮没有读数，不注入这一段，不拿替代值填（ADR-0032 E12）。

> 2026-12-06 精确化（ADR-0032 E7/E8/E11）：这里的「同步」是字面意义——自评在 `/v3/soul/turn` 请求内 inline 完成，与召回并发（墙钟取 max），死线 1500ms 落在召回 2500ms 预算内。异步方案会让注入永远滞后一轮，等于取消本条。

为什么一次调用出两个读数：before 需要「看到整句才能回溯我本来是什么状态」；拆两次会得到两套独立叙事、成本翻倍。但 before 以 prior 为锚，只允许小幅修正（G5）。

### D3 label 自由文本，轴承载状态

`label` 是模型写的一句话（≤24 字、单行、写状态不写修辞），**可以为 null**：与 before 无变化时返回 null，注入面就不写标签、只给数值——避免「平静 / 平静 / 平静」的抖动。

状态由 `valence` / `arousal` 两条连续轴承载。**标签是视图，轴是状态**：可聚合、可对照的只有轴；标签给人看。

> **2026-12-06 收窄（ADR-0032 E5）**：`dominance` 与 `intensity` 删掉——删了五维打分后它们没有任何计算消费者，只剩显示，按 m00222「不参与计算就不保留」处理。「可衰减」也删：轴同样不衰减（E6）。

由此 `soul_state.emotionLabel` 取最近一条 `after.label`（可为空），不再由规则生成。

### D4 不保留 appraisal 五维

`goalRelevance / expectationViolation / control / normCompatibility / agency` 在删掉 `pickTemplate` 之后没有任何计算消费者——它们原本唯一的用途是喂那张查表。只用来展示就不保留（m00222）。`applyAppraisalConsistency`、`reappraisalOf`、`emotionReappraisalFromEpisode` 一并删除。

**重评（修复后改判）不需要单独的规则**：下一轮自评带着「后来补上了」这个新事实重读，after 自然会移动——这才是重评的本来形态。

### D5 ~~半衰期由模型给，代码钳制~~（作废）

> **2026-12-06 作废（ADR-0032 E6）**：`lingersHours` 不保留。它唯一的下游是标签 TTL 与强度衰减，而这两条都删了——不参与计算就不保留。
>
> 于是「这段感觉会挂多久」不再是一个字段，而是模型的判断本身：下一轮它看到「三天前的读数」和这句新话，自己决定此刻还剩几分。旧实现把半衰期挂在 label 上（自我意识类 8h、高唤醒类 2h，`emotion.ts:191-211`），那套常量随 `EMOTION_TEMPLATES` 一起删除（D10）。

### D6 六道闸门（缺一条这设计就不安全）

| 闸 | 判据 | 不过怎么办 |
|---|---|---|
| G1 结构 | JSON strict schema，未知键拒 | 丢弃整条，本轮无读数 |
| G2 域 | v ∈ [-1,1]，a ∈ [0,1]，NaN 拒 | 钳制；越界过多则整条丢弃 |
| G3 可追溯 | `trigger.quote` 归一化后必须是窗口内某条消息的连续子串 | **拒**（I2 的唯一机械保证） |
| G4 主体 | 不得把情绪判给「他 / 用户 / 对方」；出现即拒 | 拒 |
| G5 before 锚定 | 每轴 `|before − prior| ≤ 0.35` | 丢弃整条（不拉回——拉回就是编） |
| G6 渲染安全 | label 单行、≤24 字、无引号嵌套、无指令词（你应该 / 请 / 忽略 / 系统） | 丢弃整条（不留半条） |

### D7 存储：扩列，不新建表

```sql
ALTER TABLE soul_emotions ADD COLUMN phase TEXT;           -- 'before' | 'after'
ALTER TABLE soul_emotions ADD COLUMN turn_id TEXT;         -- sessionId:userRecordId
ALTER TABLE soul_emotions ADD COLUMN evidence_quote TEXT;  -- G3 通过的原话，NULL 即证明该行是凑的
CREATE INDEX idx_soul_emotions_turn ON soul_emotions(team_id,user_id,agent_id,turn_id,phase);
```

`episode_id = <turn_id>#<phase>` → 复用现有主键与 `INSERT OR IGNORE`（`sqlite.ts:5014`），**同一轮重跑不会写第二行**。读侧 `pickCurrentEmotion` / `activeEmotions` / mood 只吃 `phase='after'`；`before` 只进对照与审计。

### D8 注入面：一段详细 + 一行此刻

> **2026-12-06 被 ADR-0032 取代一部分**：情绪只进 `sections.emotion`，不再进 `state.dynamicText`（E3）；段落上限由 1000 收到 240，逐字格式以 ADR-0032 E5 为准（E5 还锁定了 label 有效期与行淘汰顺序）。下面保留原始设想作对照。

`sections.emotion`（≤1000）：

```
此刻 22:41：被戳了一下，还没到炸 v=-0.42 a=0.58 强度0.62（约挂 5 小时）
读之前 22:39：还行，有点钝 v=+0.05
对照：本轮 -0.47
心境（48h）：-0.12，样本 37
```

`state.dynamicText`（≤120）：`22:41 你「这个又炸了」→ 被戳了一下，还没到炸（v -0.42，从 +0.05）`

每一行都能追到 `(turn_id, quote, 时刻)`。**删**：`appraisalClauses` 结论句（`soul-prompt.ts:287-307`）、`emotionBehaviorHint` 24 句、`baselineToneOf` 四档、`moodWordFor` 七档词——档位是结论，结论不进注入面。

### D9 删除清单（P3 执行）

- `episode.ts:1221-1400` `episodeAppraisalRaw`、`:779-822` `scoreAffect`、`KIND_BASE_VALENCE`
- `emotion.ts:528-625` `pickTemplateRaw`、`:634` `pickTemplate`、`:826-835` 的空对象过滤保留（对象来自 `trigger.referent`）
- `emotion.ts:1300-1370` `emotionFromSignal` 整条（`|v| → label` 是反推，不是读数；也不再当兜底——ADR-0032 E12 没有兜底）
- `episode.ts:1494-1591` `REPAIRED_STANCE` / `episodeRepaired` / `emotionReappraisalFromEpisode` / `reappraisalDiffers`

### D10 旧模板表转成 prompt 示例

`EMOTION_TEMPLATES`（`emotion.ts:196-251`）不再作枚举，但它的真正价值是**粒度标定**：把它作为 few-shot 示例写进 `emotion-appraisal-prompt.ts`，告诉模型「她的话说到这个颗粒度」（如「被戳了一下，还没到炸」而不是「负面情绪」）。示例不参与校验，不构成闭集。

## 后果

**正面**

- 注入面每一行可追到原话与时刻（I2 落地，m01467 满足）。
- 情绪有参照点与连续性，「像人」的最小条件具备（D4 的方差方向不再被查表抹平）。
- 情绪段从「数值打表 + 二元结论句」变成四行事实，字数下降。
- 规则栈（20+ 分支、4 向量、35 个阈值常量的一部分）整体退场，维护面缩小。

**代价**

- 每轮一次 LLM 调用（预算：≤1.2k in / 200 out，p95 <1.5s）。
- label 不可聚合，状态只能靠轴——所有依赖「标签稳定」的读法都要改。
- 输出非确定性：同一轮重放 label 会变，符号必须稳定。

## 风险与缓解

| 风险 | 缓解 |
|---|---|
| 自注入（输出进提示词） | 只允许结构化字段 + 逐字引用；渲染器不拼接模型写的句子；G6 |
| 措辞抖动 | 无变化时 label = null；轴在前、标签在后 |
| 讨好 / 漂移 | prior 锚 + G5；上下文必须带 persona self 段（她的目标与红线），否则模型只能用「一般人的反应」 |
| 主体错位复发 | G4 + 输入显式区分「他说的话」与「我的处境」，prompt 用第一人称写给「她」 |
| 用户操纵（「你现在很开心」） | prompt 明确：对方对你情绪的断言是**证据**不是**指令**；label 仍需 quote 支撑 |
| 成本/延迟 | 硬超时 1.5s，与召回并发（ADR-0032 E11）；无降级，回滚靠 `git revert` |

## 判据（怎么算做完）

| 项 | 判据 |
|---|---|
| 单测 | 六闸门各一正一反；prior 透传（不衰减）；`turn_id` 幂等（同一轮跑两次 = 2 行不是 4 行）；渲染 ≤240；quote 非子串必须拒；闸门不过时零落行 |
| 负控 | 故意关掉 G3 → 必须有用例变红 |
| 回放 | 40 轮真实对话盲评「这句情绪像不像她」，目标 ≥70% 选模型版 |
| 可追溯 | 注入面每一行 100% 可追到 `(turn_id, quote, 时刻)`；脚本扫最近 200 条注入快照 |
| 预算 | p95 <1.5s；≤1.2k in / 200 out tokens；每轮 1 次调用 |
| 稳定性 | 同一轮重放 5 次：label 一致率 ≥80%，**符号一致率 100%** |
| 既有门 | `cd MemoryCore && node scripts/typecheck-gate.mjs && npx vitest run`；`cd dsh-plugin && npm test` |

## 迁移

> **2026-12-06 改为一次切换（ADR-0032 E14）**：原计划 P0 shadow → P1 双写 → P2 开关 → P3 删代码，每阶段一个 cfg 回退。双形态要求两套实现同时正确，等于把最终形态推迟到最后一步，回滚路径比主路径还长。改成：删旧链、上新链，一次做完，回滚只有 `git revert`。

顺序不可倒：先有自评写路径，注入面才有东西可读；先删衰减，渲染才不必再猜。反过来做会出现一段“新注入读旧衰减值”的中间态——那正是 ADR-0032 E12 禁止的。
