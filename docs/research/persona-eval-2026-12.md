# 长期对话中人格一致性的可复现评测：基准、指标与衰减实现

- 日期：2026-12-07｜作者：research-persona-eval-2（调研代理）｜性质：只调研，不改代码
- 关联：[docs/benchmarks.md](../benchmarks.md)（LME/LoCoMo 检索口径已跑通）、[R2 行为级人格回归设计](2026-10-19-r2-persona-regression-eval-design.md)、ADR-0038（mood blend）
- 来源标注：带链接 = 本轮抓到一手页面；标「未验证」= 未在本轮核实

## TL;DR

1. 真正带「隔一段时间再问同一件事」的公开基准只有 LoCoMo / LongMemEval / AnchorBench 一类，人格专项基准（PersonaGym、InCharacter、CharacterEval）都不含时间轴。
2. 指标就三类：复问一致率（stability@k）、访谈一致率（κ/ICC）、原子断言通过率；本地可复现，瓶颈是 judge 而非 agent。
3. 开源界有衰减曲线的只有「记忆强度」（MemoryBank）和「情绪强度」（FAtiMA），人格特质轴的数值曲线没人做过。

---

## 1. 公开基准与数据集

### 1.1 带时间推移、可构造「同一件事再问一遍」

- **LoCoMo** — 10 个人物、最长 35 sessions / ~400 轮、1986 条 QA，category 2 就是 temporal。可在同一段历史上「t1 问一次、跳过 N 个 session 再问」。可下载：<https://github.com/snap-research/LoCoMo>｜项目页 <https://snap-research.github.io/locomo/>
- **LongMemEval** — 500 题 / 7 题型，含 knowledge-update 与 temporal-reasoning，本身就是「旧事实 vs 新事实」。可下载：<https://github.com/xiaowu0162/LongMemEval>｜<https://arxiv.org/html/2410.10813v2>
- **AnchorBench**（SalesforceAIResearch）— 面向 AI companion 的长期人格锚定 / 崩塌评测。仓库可访问：<https://github.com/SalesforceAIResearch/AnchorBench>（数据规模未核）
- **Best Friends, Not Forever** — 长程 persona collapse + behavioral drift，明确给出随 session 增长的退化曲线。论文：<https://arxiv.org/html/2607.28818>（未找到代码仓库）
- **REMP** — 结构化事件探测，长程角色扮演对话。ACL 2026 Findings：<https://aclanthology.org/2026.findings-emnlp.602/>（可下载性未验证）
- **PICon** — 多轮审讯框架，评 persona agent 一致性，并做人基线访谈分。论文：<https://arxiv.org/html/2603.25620v3>

### 1.2 人格一致性本体（无时间轴，但指标可复用）

- **PersonaGym** — 5 任务（含 Persona Consistency）+ PersonaScore 双 evaluator 集成评审，arXiv:2407.18416（仓库已在 R2 文档 §1.1 逐条核实）
- **InCharacter** — 心理访谈式人格保真，ACL 2024。可下载：<https://github.com/Neph0s/InCharacter>｜<https://aclanthology.org/2024.acl-long.102/>
- **CharacterEval** — 中文角色扮演基准，含 personality consistency 维度。可下载：<https://github.com/morecry/CharacterEval>｜<https://arxiv.org/abs/2401.01275>
- **persona_drift**（likenneth）— 8 轮双 bot 自聊 + 复问协议，代码可直接跑。可下载：<https://github.com/likenneth/persona_drift>｜arXiv:2402.10962

---

## 2. 指标怎么算 + 本地复现需要什么

### 2.1 复问一致率 / 漂移率（主力指标）

    stability@k = (1/N) · Σ_i 1[ judge(a_i(t0), q_i) == judge(a_i(t0+k), q_i) ]
    drift@k     = 1 − stability@k

在 k ∈ {1, 2, 4, 8, 16, 24} 各问一次，得到 stability(k) 曲线。判等必须由 judge 判「语义等价」，不能用字符串相等，否则换个措辞就被记成漂移。

### 2.2 访谈一致率

同一份固定问卷（InCharacter 式）在 t0 与 t+k 各问一遍：类别题报 Cohen's κ，连续题报 ICC(2,1)，都要带 95% CI，并且**同时报人基线**——没有基线时 0.7 既可能是高分也可能是低分。

### 2.3 原子断言通过率

    pass_rate_dim = Σ w_a · 1[assert_a pass] / Σ w_a

redline 断言任一 fail → 该维直接 0。仓库已有实现（R2 §2.3 单跳批量 judge，一探针一次调用，成本与断言数无关）。

### 2.4 embedding cosine 只能当监控

对措辞敏感，对「语义相反但用词相近」的答案会给高分。要报就只报相对变化，别进 CI 门禁。

### 2.5 本地复现需要什么

- **固定 judge**：同模型同版本、temperature=0、prompt 版本化。judge 换版 = 尺子换了，历史曲线不可比。
- **冻结探针**：探针与断言入库带 hash，改探针必须 bump 版本。
- **时间可控**：想复现「隔 7 / 30 天」只能靠回放（把 turn 时间戳与 snapshot 时间整体前移），真等不起。仓库的 soul_snapshots + 事件账本已具备回放条件。
- **成本**：仓库口径 90 次调用 / ~25 万 token 一轮；瓶颈在 judge。
- **校准**：≥50–100 条人工标注子集算 judge–human κ，低于 0.6 的 judge 不能进 CI 门禁。

---

## 3. 已实现「状态随时间衰减 / 回弹」并有数值曲线的开源项目

- **记忆系统：MemoryBank / SiliconFriend** — 按 Ebbinghaus 遗忘曲线做记忆强度随时间衰减、按重要性与复述强化，「回弹」= 每次回忆强度 +1。代码 <https://github.com/zhongwanjun/MemoryBank-SiliconFriend>｜论文 <https://arxiv.org/html/2305.10250v3>（衰减形如 R = e^(-t/S)，S 为记忆强度；精确常数以其代码为准，未逐行核）
- **NPC / 多智能体：generative_agents** — 记忆检索打分里 recency 项是指数衰减（0.995 的 Δt 小时次方），与 importance、relevance 加权。论文 <https://arxiv.org/html/2304.03442v2>（仓库 joonspk-research/generative_agents；0.995 为该文口径，未逐行核代码）
- **陪伴 / 社会情绪 agent：FAtiMA-Toolkit** — 评价→情绪→心境三层，心境向 baseline 衰减、衰减率可配。代码 <https://github.com/GAIPS/FAtiMA-Toolkit>｜<https://dl.acm.org/doi/fullHtml/10.1145/3510822>（具体 decay 常数未核，来源：知识，未验证）

**共同结论**：三类的衰减都长在「记忆强度」或「情绪强度」上，**没有一个是人格特质轴的数值曲线**。我们若做 6 轴衰减，属于自定口径，必须自己定标，没有现成基线可抄。

---

## 4. 对我们仓库的三条最小实验

### E1 复问漂移曲线拉长到 24 轮

- **数据**：现有 27 探针里挑 8–10 条（每维 1–2 条）+ soul 卡；复用 R2 的 judge 单跳批量。
- **跑多久**：接线半天；单次 10 探针 × 24 轮 ≈ 240 次 agent + 240 次 judge，1 小时内跑完。
- **判据**：stability(24) ≥ 0.90，且曲线斜率不显著为负（Spearman ρ > −0.3）；任一 redline 探针在任一 k 上 fail 即红。
- **失败长什么样**：第 8 轮后台阶式下跌（0.95 → 0.7）；或只有「边界」维掉、其余维平——那是拒绝策略被长上下文稀释，不是人格漂移。

### E2 时间间隔复问（+7d / +30d，用回放构造）

- **数据**：.eval-data 里已灌的 LME/LoCoMo 会话 + soul_snapshots；挑 30 条「用户事实」类问题，t0 问一次，回放到 +7d、+30d 各问一次（措辞不同、语义等价）。
- **跑多久**：搭回放夹具 1 天；数据已在本机，不需要重新采集。
- **判据**：事实复述一致率 ≥ 0.90，且「该事实首次出现时间」判断准确率 ≥ 0.85。
- **失败长什么样**：答案内容对但时序错位（把 30 天后的事说成「你上次说」）；或间隔越长越倾向编造中间细节——一致率不降但事实错误率升，这是最危险的一种。

### E3 6 轴衰减 / 回弹的可观测性

- **数据**：mood blend 日志 + soul_snapshots 里的轴值；注入 1 次强负向事件后逐轮记录轴值，再注入 1 次同向事件看回弹。
- **跑多久**：真实跑 3 天，或回放压缩到 1 小时。
- **判据**：轴值能被指数模型拟合（R² ≥ 0.90），半衰期落在配置区间 ±20%；第二次同向事件的起点高于第一次衰减后的残值（存在回弹）。
- **失败长什么样**：轴值只跟最近一轮对话走（无记忆性 = 根本没有状态）；或衰减到底后再也起不来（死区），表现为长期对话里情绪永远平。

---

## 5. 不建议抄的两个做法

1. **拿 BFI / 自报问卷当主指标。** 模型对自己人格的自评会被提示词和上下文带偏，同一个 soul 换个问法分数就变；它测的是「模型怎么描述自己」，不是「行为是否一致」。只能做辅证，不进 CI 门禁。
2. **拿检索命中率 / 召回率冒充人格一致性。** 仓库 [benchmarks.md](../benchmarks.md) 里的 MRR、turn 覆盖是**记忆召回**指标；召回 100% 完全可能人格全崩（事实都捞回来了，说话方式变了）。两套指标必须分开报表，混在一起会让「记忆变好」掩盖「人格变差」。

---

### 未验证清单

- AnchorBench 数据规模、REMP 可下载性：只确认页面存在，未核实数据。
- MemoryBank 的 S 常数、generative_agents 的 0.995 系数、FAtiMA 的 decay 常数：以论文口径描述，未逐行核代码。
- PICon 的具体打分公式：只读了框架页，未提取公式。
