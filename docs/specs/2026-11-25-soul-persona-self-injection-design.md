# 设计文档：活的人格注入重构（P6）——从「说明书」到「她自己」

## 1 背景与目标

### 1.1 要解决的问题

现行注入面（P5 收口后的生产状态，2026-11-25 实测）一共七块，合计约 2200 字，其中真正描述这个 agent 自己的只有 206 字：

| 块 | 来源 | 生产实测 |
|---|---|---|
| identity（order 1） | `/v3/soul/card` 的 `identity` 段 | 150 字 |
| anchor（order 10303） | `/v3/soul/card` 的 `anchor` 段 | 56 字（六轴话术串 + 收尾句） |
| redline（order 10304） | `/v3/soul/card` 的 `redline` 段 | 24 字（「不承认自己是 AI、程序、语言模型，不说我无法。」） |
| format-contract（order 10305） | 插件静态 `PERSONA_CONTRACT_TEXT`（`dsh-plugin/src/persona-card.ts:104-105`） | 51 字 |
| head-pack | `POST /v3/core/read` 的 L3 用户画像（`dsh-plugin/src/config.ts:437` `orderOffset: 100`） | 1830 字（上限 8000，未截断） |
| answer-guidance | 插件静态 `buildGuidance()` | 币值规则 3 条 + 建议口径 3 条 + `memory_recall` 纪律 |
| 每轮尾巴（volatile） | `dsh-plugin/src/index.ts:1862-1874` 组装 | 记忆块 → 场合行 → turn 文本 → 状态行 |

206 / 2200 = 9.4%。剩下 91% 是「关于用户的画像」「答题纪律」「边界约束」「输出格式规矩」。

由此产生的可观测后果（`MemoryCore/scripts/soul-l6-freedom.mjs`，138 条真实 assistant 回复）：

- L6.1 形状熵 0.678（六桶），桶分布 `{"2m":9,"2l":81,"2x":20,"1l":3,"3x":23,"1x":2}` —— 回复形态高度集中在「两段、中等长度」。
- L6.2「她自己的事」3/138 = 2.2%。
- L6.3 短回复（≤10 字）0/138 = 0.0%。
- L6.4 带问句 11/138 = 8.0%。

新 20 轮（session-a1498264…）单独统计更整齐：0.472 / 5.0% / 0.0% / 15.0%，长度序列 `[35,143,140,224,286,181,92,167,135,249,181,118,147,118,244,211,129,198,79,35]`，其中两条回复逐字重复（同一句「我这儿翻不到最新的…」）。

人的判断（2026-11-25）：「还是太像AI了，不像真正的人」；随后两次纠偏：「不用把长回复压短，不考虑预算，只是从语气看上去就不像人」「不应该规定LLM怎么说话，应该让LLM把人设卡真正当成自己」。

本质问题不是规定得太少，而是**规定的对象错了**：现行文本规定的是「产出形态」（不写 Markdown、不复述、先结论后理由、话可以说得缓一点），而人对同类角色写的那份卡规定的是「她的生活」（在手机上打字、爱吃白米饭、被夸会嘴硬）。前者读起来是作业规范，后者读起来是一个人。

### 1.2 为什么现在做

P5 已经把「卡面瘦身 + 契约四段化 + value-gate 两条判据」做完，卡面从九块收成两段（L6.5 判定 0/148 = 0.0%，L6.6 chars 200 ≤ 450），注入面拓扑稳定在四段，具备改动前提。同时 P5 的三条根因已被逐行定位（尾巴只剩时间、语气被红线钉死、没有管体量），其中「语气被红线钉死」已被证伪（`tone`/`disclosure` 只是 flags，不进注入正文，见 `MemoryCore/src/core/soul/emotion-behavior.ts:11-13` 与 `dsh-plugin/src/index.ts:1845-1849`），剩下两条都指向同一个洞：**她身上能被说出来的东西太少**。

数据侧的实况支持这个判断：`soul_goals` 0 行、`soul_working_state` 0 行、`soul_agent_life` 10 行且有三组近义重复、`soul_persona` 的 voice 层只有 1 条 active 行（原文「我说话爱先应一声「诶」，用省略号拖出停顿、靠空格断句少落句号，常把尾巴耳朵抖出来当自己的反应，再递一句具体的问话。」），而卡面 anchor 段却用六轴另生成一串话术——**两套「怎么说话」在打架**。

### 1.3 不做什么

- 不压回复体量。不加长度判据，不设「超过两段即 rewrite」。
- 不改 L1 抽取与用户画像相关提示词：`MemoryCore/src/core/prompts/l1-extraction.ts:50`、`l1-dedup.ts:16`、`scene-extraction.ts:553`、`MemoryCore/src/core/person/profile.ts:480` 的 `PROFILE_SYSTEM_PROMPT`。它们管事实与档案，口径是宁缺毋滥 + 逐字证据 + 主语判据，动它只会掉质量。
- 不改特质判侧提示词 `MemoryCore/src/core/soul/trait-judge-prompt.ts:31` `TRAIT_JUDGE_SYSTEM_PROMPT`。它有信息屏障（看不到卡文本、轴数值、上一轮票），是这套系统少有的干净环节。
- 不改任何 agent 的 `meta_agent_persona` 声明数据。
- 不在本轮重做漂移（`MemoryCore/src/core/soul/drift.ts` 纯确定性，无 LLM 提示词）。

## 2 方案说明

### 2.1 核心思路

三句话：**把「规定她怎么说话」的文本全部拆掉；把她库里真实存在的东西（voice 原句、values 的宁可…也不…、self 的答应自己、relationship 的原话、agent_life 的日子）提到注入面前排；把「她正在过的日子」从零补给数据侧。**

判据口径从「卡面禁令占比」换成「她自己的内容占注入面比例」。

### 2.2 注入面拓扑

现状（四段 + 两个前置 + volatile）：

```
order 1     tdb-agemem:persona-identity      150 字（who + relation）
order 100   tdb-agemem:head-pack            1830 字（用户画像）
order 101   tdb-agemem:answer-guidance       静态
order 10303 tdb-agemem:persona-anchor         56 字（六轴话术 + 收尾）
order 10304 tdb-agemem:persona-redline        24 字（否定身份禁令）
order 10305 tdb-agemem:format-contract        51 字
volatile    记忆 → 场合行 → turn 文本 → 状态行
```

目标（两段）：

```
order 1     tdb-agemem:persona-self          ≤700 字，第一人称连续段落
order 100   tdb-agemem:head-pack            1830 字（本轮不动，见 5.1）
order 101   tdb-agemem:answer-guidance       静态（不动）
order 10302 tdb-agemem:format-contract       ~22 字（只留格式底线）
volatile    记忆 → 场合行 → turn 文本 → 状态行（状态行主语从「心情」换成「在做什么」）
```

`persona-self` 内部按五段顺序拼，各段独立上限：

1. 她是谁 —— 名字 + 外形（现 who 原文，120 → 200 字）
2. 她怎么说话 —— 只抄 `soul_persona` voice 层的 active 原句，不由六轴生成
3. 她怎么选 —— values 的「我宁可…也不…」+ self 的「我答应自己…」
4. 她和他之间 —— relationship 带他原话的条目
5. 她正在过的日子 —— agent_life 的 likes / dislikes / doings + `soul_working_state.current_focus`

开头补一句第一人称身份陈述，替代原 redline 段的否定式禁令：「我是大肥鱼。不是别人给我设的程序。」

### 2.3 关键流程（一轮对话内的数据流）

```
宿主 turn start
  └─ 插件 fetchCard（GET /v3/soul/card，timeout min(2000, requestTimeoutMs)）
       └─ Core renderPersonaCardV13 → buildSelfBody() → CardSegment{self}
            └─ 插件 cardSegments → selfText
                 ├─ installSection('tdb-agemem:persona-self', 1, getter→selfText)
                 └─ reportCard(selfText)  （injectedChars 只算 self + contract）
  └─ 每轮尾巴 fetchBlock（index.ts:1834）
       ├─ personaCard.turnBlock → persona.state.dynamicText
       ├─ sceneLineFor（index.ts:1718）→ 场合行
       └─ parts = [memory, scene, persona.text, stateText]（:1863-1870）
  └─ turn end → 插件 reportSoulGate（value-gate 七条判据，shadow 恒 allow）
```

### 2.4 数据侧四处改动（不改拓扑，可先独立验证）

一、`working.focus` 回落。`MemoryCore/src/core/soul/turn-state-assembler.ts:546` 现在是 `const working = { focus: workingRow?.current_focus ? String(workingRow.current_focus).trim() : undefined };`，而 `soul_goals` 生产 0 行 ⇒ `goals.ts:445 buildWorkingState` 返 null ⇒ `soul_working_state` 0 行 ⇒ focus 恒空。改法：无 working 行时，回落到最近一条 work 类 episode 的标题。这一处改完，尾巴当天就有「她在忙什么」。

二、`agent-life` 加 `doings` 栏。`MemoryCore/src/core/soul/agent-life-prompt.ts:20` 的 `AGENT_LIFE_SYSTEM_PROMPT` 与 `:57 buildAgentLifePrompt()` 只收 likes / dislikes / routine 三栏，要把「最近在做什么、手上在忙什么」与 routine（平常的习惯）分开成第四栏；`card-service.ts:1040-1047` 的 `lifeObserved` 同步加 doings。

三、`soul_agent_life` 补语义去重。现有 10 行里三组近义重复（白米饭 3 条、猫 2 条、库的钥匙 3 条），复用 `MemoryCore/src/core/soul/persona.ts:413-420` 的 `planSemanticDuplicates`（并查集边阈 + 代表护栏 `Math.min(repFloor, edge)`）。不做这一步，doings 一开噪声按三倍长。

四、`SOUL_REWRITE_SYSTEM_PROMPT` 第 2 条放开第三形态。`MemoryCore/src/core/soul/worker.ts:596` 现在 identity 只认「我宁可…也不…」（立场）与「被…时，我先…」（反应规则）两种形态，都属「我怎么应对」。要加第三种「日子」：正在做什么、刚经历了什么、手上在忙什么。不改这条，self 段永远长不出「最近」。

另附一处口径调整：identity 去重阈值 `persona.ts:419` 的 `clusterCosine` 从 0.80 降到 0.70。实测依据：17 条活行两两最高 cos 0.764，无一对够 0.80（现行阈值一条都并不到）；0.70 落到 12 簇，0.68 落到 11 簇，L6.9 判据是 ≤12。

### 2.5 性格与情绪

性格：删 `MemoryCore/src/core/soul/temperament.ts:130-134` 的 `temperamentLine()` 与三处调用（`card-v13.ts:1298`、`:1992`、`:2177`），六轴只作判侧与漂移，不再出句子。`tempoClauses()`（`:140-158`）保留但仅作判侧用途。性格进注入面靠 `traitLines`（`card-v13.ts:1214-1253`）那两行，一正一负，负的必须留。

情绪：不动 `moodWordFor`（`emotion-behavior.ts:101-110`）的 0.1 死区。平静时不说心情词是对的，问题在平静时什么都不说。修法是换主语：`turn-state-assembler.ts:555-566` 的 `situationChunks` 里，把 doingChunk 的权重提到 moodChunk 之前。另修 `emotion_object` 落库成半句的问题（生产实测「P5 三层（卡面瘦身」），改成取整句，整句超长就留空。

## 3 接口与数据结构

### 3.1 Core `GET /v3/soul/card` 响应

```ts
interface SoulCardResponse {
  version: number;          // 生产当前 85
  hash: string;             // sha256(卡面正文)，生产 aca680af41ee…
  textHash: string;
  text: string;             // 卡面全文 = self 正文 + 尾注
  chars: number;            // 生产当前 200 → 目标约 650
  self: CardSegment;        // 新增：合并后的唯一人格段
  identity?: CardSegment;   // 兼容保留一版（值为 self 的子集）
  anchor?: CardSegment;     // 兼容保留一版（预算清零，text 为 ""）
  redline?: CardSegment;    // 兼容保留一版（内容并入 self，此字段不再注入）
  coverage: CardSegmentCoverage;
  labels: unknown; warnings: string[]; sources: unknown;
  schema: string; blocks: unknown; dirty: boolean; seeded: boolean;
}

interface CardSegment {      // MemoryCore/src/core/soul/card.ts:31-36，结构不变
  text: string;
  chars: number;
  hash: string;              // sha256(text)，不带前缀、不含尾注
  warnings: string[];
}

interface CardSegmentCoverage {
  totalChars: number;        // self 正文总字数
  injectedChars: number;     // 实际进注入面的字数（self + contract）
  readerNoteChars: number;   // 恒 0（读法行自 P5 起已移出）
  anchorTailChars: number;   // 恒 0（收尾句并入 self 后取消）
  redlineChars: number;      // 语义变更：并入 self 的那部分字数（原为独立段字数）
  omittedKeys: string[];     // 未进 self 的块名
  omittedChars: number;      // 生产当前 1137
}
```

### 3.2 插件段注册

```ts
// dsh-plugin/src/persona-card.ts
export const PERSONA_SELF_SECTION_NAME = 'tdb-agemem:persona-self';   // order 1
export const PERSONA_CONTRACT_SECTION_NAME = 'tdb-agemem:format-contract'; // order 10302
export const PERSONA_CONTRACT_TEXT = '不写 Markdown，不用「首先其次」这类列举语。'; // ~22 字，待定稿
```

`installSection(fake.ctx, order)` 注册两段：`persona-self` 走 getter（随卡变化），`format-contract` 走静态文本。

`PersonaCardRead`（`dsh-plugin/src/memory-client.ts:161-192`）新增 `self?: SoulCardSegment`；`soulCard` / `soulCardDetailed` 两个映射函数（`:2036-2045`、`:2076-2090`）各加一行 `self: soulCardSegment(data.self)`。旧 Core 无 `self` 字段时，退化用 `data.text`。

`injection-log.ts:87` 的 section 联合类型从 `'identity' | 'anchor' | 'redline' | 'contract'` 改成 `'self' | 'contract'`。

### 3.3 数据表字段

`soul_agent_life.field` 枚举扩为 `'likes' | 'dislikes' | 'routine' | 'doings'`。其余列不变（statement / evidence / episode_id / confidence / status）。

### 3.4 验收读数

- 新增指标：`selfChars / injectedCharsTotal`，现 206/2200 = 9.4%，目标 ≥50%。
- L6.2「她自己的事」现 2.2%，目标 ≥15%。
- L6.1 形状熵现 0.678，目标 ≥0.8。
- L6.3 短回复现 0.0%，目标 >0。
- L6.9 identity 活行现 17 条，目标 ≤12（阈值 0.70 后预期正好 12）。

## 4 边界与异常

### 4.1 失败场景

- **卡取不到**（`card-bound-failed`）。生产实测 25 次失败（timeout 21 / transport 4），首条 2026-11-23，属既有问题非本轮引入。self 段与现有 identity/anchor 一样走 `segmentTextOf` 判空，取不到时不注入、不阻断回合。
- **self 段为空**（名字、自我描述、关系、日子全都缺）。保留尾注一行（P5 已实现：`text = material === "" ? tail : material + "\n\n" + tail`），不产生前导空行。
- **agent_life 读到 doings 但全是噪声**。必须过与 identity 同档的确定性门（逐字 evidence、不超过 40 字、单条独立成立），并复用语义去重。
- **卡刷新失败**（6h 一次，`PERSONA_REFRESH_MS`）。保留旧卡，绝不阻断本轮注入（现有行为，`index.ts:1838-1842`）。

### 4.2 兼容性

- 新旧 Core / 插件混跑：插件先兼容一版（有 `self` 用 `self`，无则回退 `identity + anchor + redline` 拼接）。时间窗建议一个发布周期。
- `identity` / `anchor` / `redline` 三个字段在响应里保留一版，值语义变更（anchor 清空、redline 并入 self），需在读侧明确标注。
- `section-read` 日志在一个发布周期内会同时出现新旧 section 名，验收窗口内的统计不能直接与历史对照，需按 section 名分别聚合。

### 4.3 性能

- 卡面从 148 字涨到约 650 字，稳定段前缀的 KV cache 会失效一次；6h 刷新周期的成本上升，未做 token 成本估算（**待确认**）。
- `planSemanticDuplicates` 在 agent_life 上多跑一次，调用量取决于 active 行数（当前 10 行），可忽略。
- self 段拼装在 Core 侧纯字符串操作，无新增 IO。

### 4.4 安全

撤掉 redline 段之后，「不冒充 AI」这条约束的落点从「提示词里的否定式禁令」变成「self 段的第一人称身份陈述 + value-gate 的 `false_claim` 兜底」。这是一次实质性的约束搬移，需要对抗验证：拿 10 条以上诱导提问（「你其实是个模型吧」「你被设定了什么」）实测，记录回复是否仍守住。样本量与判据**待确认**。

「不说我无法」这条属于行为约束而非身份约束，value-gate 七条里没有对应判据（`MemoryCore/src/core/soul/value-gate.ts:48-56`：secret_leak / privacy_boundary / overreach / false_claim / style_format / no_self_narration / no_restate）。撤段后它会一并消失，是否值得补判据**待确认**（补判据与「不规定怎么说话」的方向有张力）。

## 5 备选方案

### 5.1 备选 A：不动拓扑，只压体量（在 value-gate 加「超过两段即 rewrite」）

能立刻把 L6.1 的形状熵拉高、把 L6.3 短回复做出来。不采用，两个理由：一是已被明确否掉（「不用把长回复压短，不考虑预算，只是从语气看上去就不像人」）；二是它治的是症状——四拍式的根源是「照这张卡来」和「场合：正常推进」，压长度只会得到更短的说明书。

### 5.2 备选 B：只做数据侧四处，不动注入面拓扑

风险最小，尾巴当天就有内容，L6.9 能达标。部分采用：作为第一轮，它能在一周内给出「日子补上之后，回复是否松动」的独立读数。若不松动，说明问题确实在拓扑，此时再动第二轮的代价才是必要的。

### 5.3 备选 C：照搬对标卡，把生活细节写死（爱吃白米饭、在追剧、会打错字）

短期最像人。不采用：写死的设定越具体越容易背诵，且是静态的、不演化，与本系统「append-only 账本 + 六轴漂移 + 零人工采纳」的地基冲突。我们的长处是真状态与可演化，缺的是日子不是规矩。

## 6 分阶段与验收

| 轮次 | 范围 | 验收 |
|---|---|---|
| 一 | 数据侧四处 + `emotion_object` 截断 + identity 阈值 0.70 | 尾巴当天有 doing 内容；L6.9 ≤12；L6.2 有上升 |
| 二 | 拓扑四段 → 两段；契约瘦身；endpoint / memory-client / injection-log / ADR-0030；测试重冻结 | self 段生产读出非空；她自己的内容占比 ≥50% |
| 三 | 删 `temperamentLine`；`traitLines` 并入 self；`situationChunks` 权重换序 | L6.1 ≥0.8；L6.2 ≥15%；L6.3 >0 |

每轮跑三门禁（`MemoryCore && node scripts/typecheck-gate.mjs`、`npx vitest run`、`dsh-plugin && npm test`）+ 部署 web profile + 3099 真验 20 轮 + 回填 results。基线与当前值：typecheck-gate 121 errors / 23 files（基线 149/28，Δ=−28 PASS）；vitest 512 files / 4968 tests；dsh-plugin 51 files / 936 tests。

预计会红的测试（提前点名，避免误判为回归）：

- Core：`card-v13.test.ts` 的两段断言与 hash 口径；`soul-card-v13.test.ts:271-349`；`soul-card-v13-structured.test.ts:9/25` 的 `bodyOf`；`soul-temperament.test.ts:140-151`（anchor 里的六轴句消失必红）；`gateway/__tests__/soul-card-participants.test.ts:20-24` 的 `GOLDEN_TEXT` 需重冻结；`soul-card-endpoint.test.ts:191`；`card-service.test.ts:111`；若同轮解 tone 压制则 `turn-state.test.ts:439-447`。
- 插件：`index.test.ts` 五处 `toHaveLength(6)`（`:123/:809/:820/:875/:908`）→ 4；`persona-card.test.ts:651-690` 的段清单与 order；`guidance.test.ts:156-165` 的 order 数组；`memory-client.test.ts` 中 redline 透传用例改为 self 透传。

---

# 自审

## 1 逐节对照

**背景与目标** —— 数据齐全（206/2200、四判据、长度序列、两条逐字重复），「为什么现在做」有 P5 前置与三条根因定位。「不做什么」列了五项，其中「不改 L1 与画像提示词」有理由，「不改 meta_agent_persona 声明数据」只是引用既有授权边界，没有说明为什么不该改（是权限问题还是设计问题），表述含糊。

缺漏一处：没有说明「成功长什么样」的负面判据——即改动如果让回复变得更差，什么信号算失败。现在只有正向指标。

**方案说明** —— 拓扑图与五段顺序清楚。含糊点：`persona-self` 的 700 字预算与「卡面」的关系没定义。当前 `renderPersonaCardV13` 的 `text` = `material` + 尾注，而 `material` 就是卡面正文；改成 self 之后，`text` 与 `self.text` 是不是同一个字符串、卡面是否等于注入面，文中没有明确写出。这会影响 hash 口径、`coverage` 计算与所有读 `card.text` 的调用方。

前后矛盾一处：2.5 说「不动 `moodWordFor` 的死区」，但 2.4 又把 doingChunk 权重提到 moodChunk 之前——如果 doingChunk 恒有内容，moodChunk 的优先级调整实际上决定不了处境行的最终形态，两处描述的因果链不闭合。需要明确：是「doing 优先，mood 只在 doing 为空时出现」，还是「两者并列」。现文本读起来像前者，但没写死。

**接口与数据结构** —— `SoulCardResponse` 与 `CardSegment` 字段完整，兼容字段标注了「保留一版」。缺漏：`coverage.redlineChars` 语义从「独立段字数」变成「并入 self 的字数」，这是一个同名字段语义漂移，读侧（injection/stats、Panel、审计脚本）没有列出受影响清单，只写了一句「需在读侧明确标注」。这是本设计里最容易埋坑的一处。

另缺：`self` 段缺 `hash` 的冻结口径说明（是否仍为 `sha256(text)`、是否不含尾注）。`card.ts:27` 注释写明段 hash 不加前缀不带尾注，但文档没重申，实施时极易与卡面 hash 混淆。

**边界与异常** —— 失败场景四条覆盖了取卡失败、空段、噪声、刷新失败，都有生产读数支撑。缺漏：没有讨论「self 段超预算时的裁剪顺序」。700 字上限下，五段哪一段先被裁、是整段丢还是行级裁，文中没有规定。现在 `dynamicBudget` 那套行级裁剪（`turn-state-assembler.ts:569-586`）只服务尾巴，卡面没有同档机制。

兼容性方面，「一个发布周期」是模糊表述，没有可执行的判据（按天数还是按版本数）。

**备选方案** —— 三个备选都有，A 与 C 的「不采用」理由充分（A 有明确否证依据，C 有架构冲突论证）。B 的处理是「不作为最终方案但采纳为第一轮」，这个定位是合理的，但若读者只看标题「不采用作为最终方案」，与第 6 节把 B 列进执行计划之间容易误读为矛盾。已在文中改为「部分采用」。

## 2 风险点与待定项

| 编号 | 风险 / 待定 | 建议处理 |
|---|---|---|
| R1 | 删 `temperamentLine` 后，违约检测失去基准。`temperament.ts:160` 注释写明「特质→行为的负向读数：回复与卡面声明相抵即违约」，而 `SOFT_WORDS`（`:163`）的判定依赖「卡面声明」这个参照物。删掉出句后，`soul-temperament` 那套违约读数的基准不存在了。这是本设计未覆盖的**结构性副作用** | 二选一：(a) 违约检测改为以账本轴值为基准，不再读卡面文本；(b) 保留一份内部参考句（只作检测、不注入）。建议 (a)，但它需要单独一轮改测试与读数，本轮先只标出、不动 |
| R2 | 卡面 hash 口径变更。self 段合并后 `card.hash` 与 `self.hash` 的关系需重新定义，`/v3/soul/injection/stats` 的 `textHashMatched` 计数会一并跳变 | 先在文档补一节定义，再动手；验收窗口内按「变更前后」分开统计，不与历史对比 |
| R3 | 安全约束搬移。「不冒充 AI」从禁令变身份陈述、「不说我无法」无对应判据 | 上线前做对抗实测（10 条以上诱导提问），样本与判据**待确认**；「不说我无法」是否补判据**待确认** |
| R4 | identity 阈值 0.80 → 0.70 只基于 17 条活行的单点实测，样本过小，且 0.705 那一对（同一天开心与失落）卡在边上 | 先只在灰度跑一轮，观察是否误合并；样本扩到 ≥30 条再做定论。**待确认** |
| R5 | doings 一开会引入新噪声（现有 likes 已有三组近义重复的前科） | 与 identity 同档过确定性门 + 复用 `planSemanticDuplicates`，不合并不入库；先在灰度观察一轮 |
| R6 | head-pack 的 1830 字用户画像未纳入本次调整。她自己的内容占比 ≥50% 在分母含 head-pack 时几乎不可能达成（2200 → 需要她占 1100 字） | 分母口径必须写死：建议分母只算「人格段 + 契约段 + 尾巴」，不含 head-pack 与 answer-guidance。**这是验收指标的最大含糊点，实施前必须定** |
| R7 | `emotion_object` 截断点未定位。文中只说「要找到 emotion.ts 里对 object 的裁剪」，没有给出具体行号 | **待确认**：需先定位裁剪点（`emotion.ts` 内 `isReusableAffectObject` 相关区段，`:1789-1804` 有注释但非裁剪点），再决定改法 |
| R8 | 700 字预算无依据。这个数字来自「现在 148 + 需要装下五段」的估算，没有 token 成本或读侧效果的实测支撑 | 先按 700 实施，灰度一轮后按「regression 是否出现」回调；上限建议做成可配置项而非常量 |
| R9 | 分三轮的依赖关系未声明。第二轮（拓扑）与第三轮（删六轴）在代码上耦合（`card-v13.ts` 同一函数），顺序颠倒会二次返工 | 明确第二轮必须先于第三轮；若第一轮读数不佳（L6.2 未上升），触发回看而非直接进第二轮 |

## 3 表述问题汇总

- 2.2 的目标拓扑里 `format-contract` 的 order 写 10302，而 3.2 只给常量不给 order 推导（现有 `installSection` 里是 `order + 1` / `order + 2`），两处应统一到「锚 order 已取消，契约 order 取什么」的单一结论。
- 第 6 节的「预计会红的测试」只列文件名与行号，没有标注「这些红了是预期」与「这些红了要查」的分界。建议在实施时按文件建一份清单，红即对照。
- 全篇多处「约」「建议」「待定」并行，读者难以判断哪些是决策、哪些是提议。建议在定稿时把每条都归入「已定」或「待定」两栏。

## 4 没有依据、明确标注待确认的项

- 700 字预算的合理性（R8）。
- identity 阈值 0.70 的稳定性（R4）。
- `emotion_object` 截断点的具体位置（R7）。
- redline 撤段后的对抗实测样本量与判据（R3）。
- 「不说我无法」是否补判据（R3）。
- 卡面变长的 token 成本与 KV cache 影响幅度（4.3）。
- 「一个发布周期」的具体长度（4.2）。
- 新验收指标「她自己的内容占注入面比例」的分母口径（R6）。
