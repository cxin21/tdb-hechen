# ADR-0054 问句通道（ask）与语料级评测台

- 状态：已采纳（2026-12-08）
- 相关：ADR-0036（事件发现）、ADR-0045（函数级评测台）、ADR-0053（欠着的回答）

## 背景

ADR-0045 那台评测台用 vi 手造事件行直接喂写侧，快，但整段绕过了「从对话挖事件」。
于是有一类缺陷它结构上看不见：**写侧根本不会为某句话产生事件**。

本轮新建第二台评测台 `MemoryCore/src/core/soul/__tests__/soul-eval-corpus.test.ts`，把整条链路走完：
四段合成对话 → L0 行 → `runSoulMaintenanceTick` → 真实 sqlite 落库 → `assembleSoulTurn`。
首跑实测：**提取召回 1/4、注入召回 1/5、违禁 1**。查下去只有 **1 条 episode** 落库：

- `MemoryCore/src/core/soul/episode.ts:966` 是 `if (!cls) continue;`——分类器返回 null 的轮次整条丢弃；
- `classifyMainKind` 尾部在 `isTaskInstruction` 之后直接 `return null`，十五张标记表（纠正/追责/催促/作罢/拍板/取舍/认可/心情/偏好/约定/日常/打趣/派活…）**一张都没覆盖普通问句**；
- 「对账脚本你到底什么时候给我？」「注入预算又超了，这次怎么压？」都落 null → 不进事件层。

后果不是「少记一句话」，而是能力失效：**ADR-0053 的欠答读的是事件层的 userStance**，
事件层里没有「他问过什么」，那条能力在生产上只对「恰好命中词表的问句」生效——
函数级用例 13/13 全绿，端到端是 0。这正是两台评测台分工的意义。

## 决定

1. **新增 episode kind `ask`**（`MemoryCore/src/core/soul/types.ts`）：中性问句通道。
   语义边界写死在四张穷举表里（`episode.ts`）：`KIND_ZH.ask = 提问`、`KIND_BASE_VALENCE.ask = 0`、
   `KIND_WEIGHT.ask = 0`、`EPISODE_KIND_LAYERS.ask = []`。
2. **`ask` 不挂任何人格层**：`layersOf()` 对 ask 直接返回 undefined，附带信号也不许翻案。
   问句只回答「他问过什么」，不回答「我是谁 / 我信什么 / 我们的边界在哪」。
3. **`ask` 不进情绪**：`scoreAffect` 给固定的 0 / 0.15 / 0.1（与 work 同口径），
   `emotionObjectForEpisode` 对 ask 返回空串——他问事不等于他对这件事有态度。
4. **`ask` 是兜底，不是抢占**：分支放在 `classifyMainKind` 最末尾（生活语域与任务指令之后）。
   「这你也叫改完？」这种句子里有槽位判定冲我来的，仍走既有升格路径变成 complaint——
   判据加在 `episode.ts:916` 那张让位清单里，ask 与 work 同级。
5. **问句判据抽成零依赖小文件** `MemoryCore/src/core/soul/question-mark.ts`（`QUESTION_MARKS` /
   `MISSED_QUESTION_MIN_CHARS=6` / `MISSED_QUESTION_MAX_CHARS=60` / `isQuestion`）。
   两个消费者共用（事件层兜底、欠答选择），`missed-answer.ts` 原样再导出，既有 import 与测试一个字不改。
   不放在 episode.ts 里的理由：那是更底层的事件层，让它反向 import 注入面模块迟早成环。
6. **语料级评测台的指标口径**：提取召回（故事关键词是否进了事件行）、注入召回（问那个话题时尾巴是否念出）、
   违禁数（无关话题念出话题门控行、出现判词）。
   断言写成**地板**（当前 3/4、3/5）而非等式，逐轮抬高；`writeExpected`、`injectExpected` 写死，
   防止有人靠删故事把分母做小。
7. **无关话题的违禁清单只含话题门控能力**（欠答 / 被说服 / 重复）三条。
   常驻 desire 行（ADR-0044「在往哪儿使劲」）按设计不跟话题，无关话题念出它是对的——
   把它算违禁等于要求产品自废一条能力。

## 为什么不选别的

- **只扩词表**：每出现一种新问法（「X 什么时候给我」「X 又超了怎么办」）就得改表，且改表救不了「没命中」这个集合。
  ask 是兜底通道，覆盖的是「所有表都落空」这一类，不是某几个句式。
- **把问句塞进 work**：work 是派活通道，会给 6 轴特质投票（`episode.ts:1097` 的上下文事件、`:1101` 的人格候选判据）。
  问句不是派活，让它投票会把「他常问我」写成「他常指挥我」。
- **让欠答直接读 L0**：等于给同一批事实开第二个读面，绕过事件层的去重/对象/时刻口径，
  两条路径的数字从此不可比。事件层是唯一事实源。

## 判据（可机检）

- P1 `MemoryCore/src/core/soul/__tests__/soul-episode-layers.test.ts`：三句问句落 `ask`，`layers` 为空，人格候选 0。
- P2 `MemoryCore/src/core/soul/__tests__/soul-p0-work-channel.test.ts`：问句的 kind 不是 work（派活语义不许被吃掉）。
- P3 语料级评测台：`违禁 === 0`，`提取召回 >= 3/4`，`注入召回 >= 3/5`。
- P4 变异负控①：把 `if (isQuestion(text)) return { kind: "ask" … }` 改成 `return null` → 提取召回掉到 1/4，评测台红。
- P5 变异负控②：把 `layersOf` 的 ask 守卫改成永假 → 人格候选变 1，layers 用例红。
- P6 既有 548 文件 / 5303 用例全绿（ask 不得改变任何既有 kind 的判据）。

## 后果

- 事件层开始出现问句行（`title = 提问：…`）。它们不计权重、不进情绪、不进人格候选，
  只让「他问过什么」可被欠答与自我史读到。
- `SOUL_EPISODE_KINDS` 白名单自动纳入 ask（`sqlite.ts` 按表校验），无需迁移：旧行不受影响。
- 语料级评测台成为第二台门禁：任何改动只要让「对话进、尾巴出」断链就会红。

## 本轮实测的剩余缺口（下一轮项）

语料级评测台当前 3/4 与 3/5，两处缺口同一个根因，已记录不隐藏：

1. **事件对象取整句 stance**：`episode.ts:1000` 是 `extractAffectReferent(stanceText) || cleanObjectPhrase(stanceText)`，
   实测对象是「注入预算又超了」「对账脚本你到底什么时候给我」这类整句。
   于是重复（ADR-0049，键 = object + kind）与被说服（ADR-0051，object 必须逐字相等）**跨句永不配对**——
   这两条能力只在函数级用例（手造 `object="注入预算"`）里绿过，端到端从未验证。
2. **追责词表缺「话怎么说」这一族**：「答复语气不行，这么说太生硬」零命中 → 落 ask，
   追责史与说服史都收不到这条证据。

下一轮方向：把 `object` 做成**稳定短指称**（名词短语抽取，抽不到才退回整句），
并给重复/说服加「同义词归一」判据；两处都要先写评测台的期望，再改实现。

## 评测口径的研究结论（本轮调研）

- 公开基准里能纯规则算的只有「检索命中」与「集合/计数」，「像不像人」必须模型或人评（LoCoMo 的 MM-Relevance、
  CharacterEval 的 13 项、Generative Agents 的访谈打分皆如此）。本仓库分层正确：检索/形态可规则，生成质量不冒充指标。
- 现行函数级评测台 13 个观测点各 1 次，13/13 的 95% Wilson 下界只有 **0.77**；要做到 0.98 需约 **216** 个观测点（24 会话 × 24 轮 × 多能力）。
- 除召回/精确率外必须单列：**预算饿死率 S**（400 字预算把回顾行整行丢）、**双印率 D**（behavior 与 life 念同一条事实）、
  **全命中轮率 A**（只报 micro 召回会掩盖「每轮只念一行」）。这三个量目前没有读数，是下一轮评测台的扩展项。

## 落地清单

- [x] `MemoryCore/src/core/soul/question-mark.ts`（判据共用）
- [x] `types.ts` 增 `ask`；`episode.ts` 四张穷举表 + `scoreAffect` + `layersOf` + 让位清单 + 分类兜底
- [x] `missed-answer.ts` 改为再导出（公开 API 不变）
- [x] `__tests__/soul-eval-corpus.test.ts`（语料级评测台，四个故事 + 无关话题）
- [x] 两处既有用例口径更新（`soul-episode-layers` / `soul-p0-work-channel`）
- [x] 本 ADR + 运行手册 §5.76 + `AGENTS.md` 决策链