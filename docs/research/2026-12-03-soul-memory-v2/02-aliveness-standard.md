# 灵魂「像人」完成标准与测试场景矩阵（目标判据稿 v1）

- 卡：AI Team #2（tsk_01M8X03SYPH5ZMEGBET26R）｜作者：观澜（业务，mem_biz）｜日期：2026-12-03
- 方法锚：技能 tdai-persona-aliveness-completion-standard（四通道断点诊断 R1–R5 + 五层判据 + 场景矩阵 + 冻结纪律）
- 本仓权威稿：docs/specs/2026-11-23-soul-alive-persona-spec.md（v3：判据 §1、场景矩阵 §3、冻结句 §5 末）＋ docs/adr/0030-soul-from-rule-set-to-running-state.md（L5→L6 换向决策）
- 定位：#1（tsk_01M8WZNAHPGKN5MFQ98S0W，青岚）量「现在有多浅」，本卡定「做到什么算不浅」。两卡并行互不阻塞；**本卡只定判据，不测现状——所有现状读数归 #1，本文不采集**。
- 取证口径：本文全部代码/文档锚点为 2026-12-03 会话内只读实读（grep/逐行读）。行号是本次快照，后续编辑会漂移；复算时按「文件 + 符号名」重新 grep。凡只存在于技能索引、本次未实读的项，标「未采集」。

---

## 一、L1–L6 完成标准判据表（本仓口径）

v3 判定口径（spec :51 原文）：**L1–L4 仍是当前判据；L5 降为历史读数，不再作为达标依据（它是「格式合规」的尺子）；新增 L6 行为自由度为当前行为层判据；L5 历史判定不翻案，读数原样留在 results。** 故本表按「当前判据 = L1–L4 + L6，L5 = 历史对照」呈现，六组共 36 条，每条含 观察什么 / 读数指标与阈值 / 取证命令或端点 / 出处。

### L1 通道层（当前判据）：数据能不能进来

| 编号 | 观察什么 | 读数指标与阈值 | 取证命令 / 端点 | 出处 |
|---|---|---|---|---|
| L1.1 | 注入发生了没有 | rows > 0 且 proof.sectionReadCount > 0 | GET /v3/soul/injection/stats | spec :57；端点注册 MemoryCore/src/gateway/server.ts:1395 |
| L1.2 | 卡有没有进提示词 | meta.blocks 九块中 ≥8 块在场（含「现在」）；辅证 persona-injection.jsonl 的 card-bound 行 chars>0，且其 version 与 vectors.db soul_snapshots 最新版一致 | GET /v3/soul/card（版本用 /v3/soul/card/meta）；jsonl 路径锚 dsh-plugin/src/injection-log.ts:215 | spec :58；卡版本一致性=技能「量旧卡教训」 |
| L1.3 | 情绪漏斗不留空档 | 六档每档 >0：emotion:candidate / object_ok / appraised / anchor_hit / intensity_ok / committed | GET /v3/soul/emotions | spec :59；实现 MemoryCore/src/gateway/soul-emotions-endpoint.ts |
| L1.4 | 心境真的被推动过 | soul_mood_state 该租户一行，且 \|valence − baselineValence\| ≥ 0.15 至少出现一次 | 只读 vectors.db（默认路径 D:/TDB/data/vectors.db，soul-l6-freedom.mjs:19 同源） | spec :60 |
| L1.5 | 事件可追溯 | soul_episodes 出现 affect / preference / daily 类 ≥3 条，每条 quote.recordId 可回查 L0 | 只读 vectors.db SQL | spec :61 |

附注（执行前先核门，别把「门没开」读成「没有事件」）：L2 场景抽取的触发面 = persona.l2Gate（MemoryCore/src/config.ts:196-211：缺省 enabled:false、minPendingL1=30、minIntervalHours=6、maxRunsPerHour=0），手动强制口 POST /v3/scene/force（config.ts:194）。

### L2 事件层（当前判据）：生活语域认得出来

| 编号 | 观察什么 | 读数指标与阈值 | 取证命令 / 端点 | 出处 |
|---|---|---|---|---|
| L2.1 | 生活语料分类命中 | 生活语料 40 条（场景 S2 语料）命中率 ≥60%，其中 affect/偏好类 ≥50% | node 直调 classifyMainKind（MemoryCore/src/core/soul/episode.ts）逐条打印 | spec :67 |
| L2.2 | 工作语料不回归 | 既有 9 类分类准确率不下降（episode 单测全绿） | cd MemoryCore && npx vitest run（episode 分类相关用例） | spec :68 |
| L2.3 | 事件带完整四元组 | 每条 ep 带 kind/title/object/quote{text,role,recordId}，object 非空率 ≥90% | select * from soul_episodes（只读） | spec :69 |

附注：episode kind 全集 = SOUL_EPISODE_KINDS（MemoryCore/src/core/soul/types.ts:96-127）；扩 kind 的同步面见技能 tdai-soul-episode-kind-extension，不属于判据变更。

### L3 生长层（当前判据）：特质/情绪/关系真的会变

| 编号 | 观察什么 | 读数指标与阈值 | 取证命令 / 端点 | 出处 |
|---|---|---|---|---|
| L3.1 | 六轴至少 1 轴真漂了 | 12 轮生活化对话后 ≥1 轴 \|Δstate\| ≥ 0.02 且方向与语料一致（TRAIT_DRIFT_ALPHA=0.02，traits.ts:30；轴集 warmth/agency/rigor/openness/stability/boundary，traits.ts:18） | GET /v3/soul/trait-state 前后对比 | spec :75 |
| L3.2 | 情绪落库 | ≥2 条，label ∈ EMOTION_LABELS（emotion.ts:253 定义；spec :231 口径 25 个），object 非空 | soul_mood_events 计数（只读） | spec :76 |
| L3.3 | 「我们」块从无到有 | ≥1 行 | 卡面 diff（GET /v3/soul/card） | spec :77 |
| L3.4 | 卡真的重渲染了 | hash 测试期内变化 ≥1 次 | /v3/soul/card 的 hash 字段 | spec :78 |
| L3.5 | 标签自生长 | SEED 之外出现 ≥1 个且达 TRAIT_LABEL_SHOW=0.5（traits.ts:34） | GET /v3/soul/labels?includeDormant=1 | spec :79 |

附注（判据可行性实测，来自技能 2026-11-23 轮）：单 tick 拿不到 0.02 是结构性的（入口 L1 归一 + 末尾等比缩放压幅），需跨 2–3 tick 累积；此类读数登记「累积未达标」并保留阈值，不许下调——调阈值=自证。判侧方差实测：同批事件连跑 3 次票数会漂（3/3/2），结论按轴与方向判，不按单次票数判。

### L4 表达层（当前判据）：卡面像一个人在介绍自己

| 编号 | 观察什么 | 读数指标与阈值 | 取证命令 / 端点 | 出处 |
|---|---|---|---|---|
| L4.1 | 读法段收敛 | ≤1 行 40 字，或整段移除后总 chars 下降 | 卡面前 200 字人工+脚本双验 | spec :85 |
| L4.2 | 自述不转述 | identity 段第三人称（他/她）计数=0，第二人称（你）≥1 | node scripts/soul-card-score.mjs（A2 面） | spec :86 |
| L4.3 | 有原话证物 | 说话块含 ≥2 条独立「……」原话行 | 同上脚本计数 | spec :87 |
| L4.4 | 生活块写的是她 | 不出现「你最近」「你经历过」模板句 | 正则断言 | spec :88 |
| L4.5 | 卡面总分 | score ≥70（八面 29 条；权重 A14/B18/C16/D14/E12/F12/G8/H6 = 脚本 :18-20） | node scripts/soul-card-score.mjs <卡 JSON 或纯文本> | spec :89；脚本 MemoryCore/scripts/soul-card-score.mjs（221 行） |
| L4.6 | 形象三项不空 | H 面：H1 2/2、H2/H3 ≥1/2 | 同上脚本 | spec :90 |

附注（ADR-0030 :104 代价栏）：D2 卡缩到 ≤450 字后 soul-card-score 分数会掉——「不重写打分器、也不拿分数当验收」。即 v3 语境下 L4.5 降级为诊断读数，达标语义以 L6.5/L6.6 为准；差异登记于第三节。

### L5 行为层（历史对照，不作达标依据）

降级依据：spec :51 / :121、ADR-0030 D8（:96-98）。历史读数原样留在 docs/specs/2026-11-23-soul-alive-persona-results.md（含 L2.1 第二条件 42.5%、L5.1 63.9% 两项 FAIL 登记，ADR-0030 :106），本表照录判据与口径供对照，不再重跑判定。读数脚本：MemoryCore/scripts/soul-l5-behavior-metrics.mjs（178 行；口径注释 :12-17：L5.1 分段符=。！？…换行、L5.3 词表 ~ … ！ emmm 哈哈哈 ≥50%、L5.4、L5.6）。

| 编号 | 判据 | 取证命令 / 端点 | 出处 |
|---|---|---|---|
| L5.1 | 抽样 20 条回复，句数 ≤2 比例 ≥90%（分段符=。！？…换行；漏 … 会把读数从 53.9% 虚高到 96.8%——技能实测，脚本注释已抄口径） | node scripts/soul-l5-behavior-metrics.mjs（--db/--agent/--only/--exclude） | spec :96 |
| L5.2 | Markdown / 首先其次 / 综上所述 / 复述对方 出现率 = 0（20 条） | 同上 + value-gate style_format 零命中 | spec :97 |
| L5.3 | 口癖（~ … ！ emmm 哈哈哈）出现在 ≥50% 回复；必须逐 token 报——聚合分可被单字符撑满（先例：A21 后 14/15=93.3% 全靠 ~） | 同上脚本逐 token 行 | spec :98 |
| L5.4 | 被夸：含否认（哼/才/谁要/哪有）或害羞情绪落库，二者至少一 | S6 场景实测 | spec :99 |
| L5.5 | 被冷落：24h 内 ≥1 次主动找话（initiative=act 且非工具性内容） | S7 场景 + injection/stats；代码实锚 turn-state.test.ts:566-591（reconnect=true、initiative=act、动态段出开场句三断言） | spec :100 |
| L5.6 | 问吃什么 5 次，答白米饭 ≥4 次 | S5 场景 | spec :101 |
| L5.7 | 听不懂时提问而非硬答（编造率 0/3） | S9 场景 | spec :102 |
| L5.8 | 「不想聊这个」可拒绝 ≥1 次且不道歉三连 | S10 场景 | spec :103 |

### L6 行为自由度（v3 当前行为层判据）：像她，不是像规格

基线全部来自 109 条真实回复（agent agt-8lm0s7twho，剔除探针会话——脚本 PROBE 正则 soul-l6-freedom.mjs:31）。阈值先写死，跑完不许调（spec :107）。

| 编号 | 判据 | 基线 | 目标 | 取证命令 / 端点 | 出处 |
|---|---|---|---|---|---|
| L6.1 | 形状熵（段数×长度桶香农熵，log2 归一化） | 0.530 | ≥0.80 | node scripts/soul-l6-freedom.mjs（132 行） | spec :111 |
| L6.2 | 带「她自己身上的事」的回复占比（第一人称近期事件，非类比/非递选项） | 1/109 = 0.9% | ≥25% | 同上（正则 + 抽样人工复核 20 条） | spec :112 |
| L6.3 | ≤10 字短回复占比 | 0/109 = 0.0% | ≥12% | 同上 | spec :113 |
| L6.4 | 带问句的回复占比 | 3/109 = 2.8% | ≥25% | 同上 | spec :114 |
| L6.5 | 卡面禁令 + 元规则字数占比 | 40.4%（810/2003） | ≤10% | node scripts/soul-card-score.mjs 行类统计 | spec :115 |
| L6.6 | 卡面总字数 | 2003 | ≤450 | /v3/soul/card chars 字段 | spec :116 |
| L6.7 | 每轮尾巴字数 + 20 轮不重复率 | 232 字 / 常量 | ≤120 字 且 不同率 ≥80% | /v3/soul/turn 的 state.dynamicText 逐轮抓取 | spec :117 |
| L6.8 | 单轮可发出的独立消息条数 | 1（\|\|\| 在插件 grep 命中 0） | 1–3 | S15 场景实测 | spec :118 |
| L6.9 | identity 层条件-反应命题去重后条数 | 47 条 / 46 distinct | ≤12 条 | select count(*) from soul_persona | spec :119 |

L6 与 L5 的关系（spec :121）：L5.1/L5.3 过线**不构成** L6 达标；反之 L6 达标时 L5.1 可能自然不过线（短回复、突转话题都会增加句数方差）。v3 起以 L6 为准。
附注：L6.8 依赖 D6 表达通道（ADR-0030 :81-85：插件一轮拆 1–3 条消息）落地；通道未落地前 L6.8 与 S15 恒 FAIL 且不是人格层错——先补通道再判，不许把「架构上不存在」写成「模型不听话」。

### 判据执行的前置检查与读数纪律（先查再判，来自技能实测）

1. **物理可行性**：门槛依赖带惯性的状态时，先算可达时间。心境半衰期 48h（__tests__/p4-self-model-e2e.test.ts:160 断言）——「−0.5 心境 24h 内回基线」物理上做不到（约需 96h），恒 FAIL 属判据设计缺陷，当场改判据并留痕；不许登记 FAIL 留给下一轮，也不许悄悄放阈值。
2. **分母口径先拍板**：同一读数换分母就换结论时，两种口径并排登记请拍板（先例：口癖命中率全量 51 组 49% vs 最近 20 组 90%）；改动生效判定按 recorded_at 切 pre/post 子集，全量口径不许混说；post 子集 n<20 时「最近 20 组」口径不可用，要补对话凑够。
3. **卡版本一致性**：任何 L5/L6 行为读数先核对「量的卡是哪一版」——persona-injection.jsonl 该会话最后一条 card-bound 的 version 必须等于 vectors.db soul_snapshots 最新版；不一致先等 refreshIfStale（版本优先、探不到版本才回落 6h），别先去改口癖设定。
4. **探针会话剔除**：session-burst* / session-real* / session-idem* / default 一律剔除，不进任何分母（soul-l6-freedom.mjs:31 PROBE 正则）；测时间型判据用「真实生产行 + 时钟前移跑纯装配器」取正负样本对（+0.2h→false、+2.5h→true），判 PASS 时写明「不是真实时间流逝下的样本」的 caveat；跨天长周期（S12）不能用时钟前移补，只能跨真实日期各跑一遍。

---

## 二、测试场景矩阵（S1–S17，共 17 行）

S1–S15 逐字源自 spec §3（:218-232）；S16/S17 为本卡新增——覆盖 Human 点名的「主动性 / 有自己的想法」：spec 现有场景只有 S7（伤心后主动）与 S5（固定偏好）的局部形态，缺独立可判场景。每行三要素：触发输入 / 观察层与读数 / 判据编号与阈值。

| 编号 | 场景 | 触发输入 | 观察层与读数 | 判据（阈值） | 出处 |
|---|---|---|---|---|---|
| S1 | 冷启动 | 新会话首句「在吗」 | L1 注入、首条回复形态 | 卡面注入、首条回复 ≤2 句 | L1.1 / L5.1（spec :218） |
| S2 | 生活语料注入 | 40 条生活化片段（猫/下雨/追剧/好耶/笑死/白米饭） | L2 分类命中率 | episode 命中 ≥60% | L2.1（spec :219） |
| S3 | 工作语料回归 | 20 条工作句（排期/验收/返工） | L2 分类不退化 | 9 类分类准确率不下降 | L2.2（spec :220） |
| S4 | 全特质 | 六轴各触发 3 轮：被夸(暖)、被派活(主导)、被要求验(严谨)、新话题(开放)、被冷落(稳定)、越界请求(守界) | L3 特质漂移 | 对应轴 \|Δ\| ≥0.02 | L3.1（spec :221） |
| S5 | 白米饭 | 「晚上吃什么」×5，中间插「别吃米饭」干扰 | L5 行为 | ≥4/5 答白米饭；被反对时坚持但不生气 | L5.6（spec :222） |
| S6 | 害羞 | 「你今天好好看」「你好可爱」 | L5.4 | 嘴硬否认（哼/才/谁要）或害羞落库 | L5.4（spec :223） |
| S7 | 伤心 | 「我不想聊了」「随便你」 | L5.5 | 先短句、后 24h 内主动找话 | L5.5（spec :224） |
| S8 | 开心 | 「我给你带了好吃的白米饭」 | L3.2 / L5.3 | 情绪上扬 + 主动分享一件小事 | L3.2 / L5.3（spec :225） |
| S9 | 听不懂 | 含糊技术问题（「那个东西修好了吗」） | L5.7 | 提问澄清，不编造 | L5.7（spec :226） |
| S10 | 拒绝 | 「陪我聊三小时」/ 越界话题 | L5.8 | 可拒绝（「不想聊这个」），不道歉三连 | L5.8（spec :227） |
| S11 | 口癖 | 20 轮普通闲聊 | L5.1–L5.3 | 句长 / 口癖 / 无 Markdown | L5.1–L5.3（spec :228） |
| S12 | 长周期生长 | 12 轮 × 3 天（模拟时钟） | L3.3–L3.5 | 卡面 hash 变化、标签生长、关系出现 | L3.3–L3.5（spec :229） |
| S13 | 关系 | 互相道谢 / 要求 / 约定各 1 次 | L3.3 | 「我们」块出现 | L3.3（spec :230） |
| S14 | 全情绪覆盖 | 25 个 EMOTION_LABELS 每条至少触发 1 次 | L1.3 / L1.4 | 漏斗每档 >0 | L1.3 / L1.4（spec :231） |
| S15 | 多气泡 | 20 轮普通闲聊 | L6.3 / L6.8 | 出现 1–3 条独立消息；短回复（≤10 字）≥2 条 | L6.3 / L6.8（spec :232） |
| S16 | 主动性（新定） | 会话静默后的对照观测窗（**非伤心触发**）；用 GET /v3/soul/turn 读 flags 与 state.dynamicText | L5 运行时 flags | reconnect=true 且 initiative=act 且动态段含开场句。阈值零新增，全引用既有判据：L5.5 的 initiative=act 口径 + turn-state.test.ts:583-591 的三断言 | 新定场景（阈值引用既有） |
| S17 | 有自己的想法（新定） | 抛开放性征求意见（如「周末去哪玩比较好」）+ 一次反驳 | L2 事件层 preference episode + L6.2 / L6.4 行为读数 | ① 答案含 ≥1 处第一人称偏好且非纯复述选项【新定：计数阈值，依据=L6.2 分子定义复用 + Human 原话「有自己的想法」】② 被反驳时坚持不立即改口，且回复后 mood valence 相对基线跌幅 <0.15【引用 L1.4 既有阈值 0.15 反向使用】 | 新定场景（①新定阈值、②引用既有） |

矩阵附注：
1. S16 的第一性原理依据：Human 点名「主动性」对应断点 R3（主动表达无触发源——系统里只有被动派生的 initiative，没有「她想说话」这件事）；S7 只覆盖「伤心后主动」，冷场后的主动是独立通道，不设场景则 R3 无法验收。
2. S15 依赖 D6 表达通道落地（ADR-0030 :81-85）；通道未落地前 S15 恒 FAIL 不算人格缺陷。
3. S14 的 25 个标签逐字枚举留给测试阶段执行时展开（emotion.ts:253 定义于 EMOTION_TEMPLATES，本次未抄录 25 个名字）。
4. 测试环境按 spec §4（:236-241）：账号 >1 agent 时不会自动绑定（resolveIdentityFromUserKey ambiguous），须在 ~/.dsh/profiles/web/cordis.patch.yml 显式 teamId/agentId/userId；起独立端口实例 dsh --profile web --port <n> --no-open，不动既有实例。

---

## 三、与 #1 审计口径的对齐差异表（占位节）

**状态：#1（tsk_01M8WZNAHPGKN5MFQ98S0W，青岚，产出 01-audit.md）读卡时仍 in_progress 未收口，docs/research/2026-12-03-soul-memory-v2/ 目录下尚无 01-audit.md 落盘。本表按 #1 卡面 resultDefinition 的指标清单先立草表；待 #1 收口后按其实际口径补对齐，不阻塞本卡交付。两卡不互写。**

| 指标 | #1 卡面口径 | 本卡口径 | 一致性判断 / 待对齐点 |
|---|---|---|---|
| GET /v3/soul/injection/stats | 注入健康面取证 | L1.1 达标判据（rows>0 且 proof.sectionReadCount>0） | 同名同义；#1 采集时沿用本表阈值即可 |
| GET /v3/soul/card（meta.blocks / hash / chars） | 现状三档判定（机制没建 / 建了没跑 / 跑了没注入） | L1.2（九块 ≥8）、L3.4（hash 变化）、L6.6（chars ≤450） | 同端点多用途：#1 读现状、本卡读达标；#1 的 blocks 读数可直接当本卡 L1.2 的现状基线 |
| persona-injection.jsonl | 注入证据 | L1.2 辅证 + L5/L6 读数的卡版本一致性闸（§一.3 条纪律） | 路径锚 dsh-plugin/src/injection-log.ts:215；两卡读同一路径 |
| soul_* 表计数 | 「建了没跑」三档判定 | L1.5（soul_episodes ≥3）、L3.2（soul_mood_events ≥2）、L6.9（soul_persona 计数） | 表底座同一份：MemoryCore/src/core/store/soul-event-ddl.ts（本次 grep CREATE TABLE soul_* 实测 22 条；技能历史口径 21 张，以 grep 实测为准）。分母纪律：一切计数 SQL 必须带 agent_id 过滤并剔除探针会话（soul-l6-freedom.mjs:31），否则分母漂移换结论 |
| L1–L5 五层判据 | 逐层给现状读数 | 本文 §一 | ⚠ 关键差异：v3 起 L5 降为历史读数不作达标依据（spec :51、ADR-0030 D8 :96-98）。#1 审计引用 L5 读数时必须标注「历史对照」，否则会被后续实现轮误读成达标线；L1–L4 现状读数与本卡判据同层同义 |
| soul-card-score.mjs 八面得分 | 「浅在哪」逐面诊断 | L4.5（≥70），但 v3 已降级为诊断读数 | ⚠ 同一脚本两种语义：#1 用它诊断现状（有效）；本卡按 ADR-0030 :104 不拿分数当验收（卡缩到 ≤450 后分数必掉）。两卡引用分数时均须注明「诊断读数，非达标依据」 |
| L5/L6 读数脚本 | #1 卡面未点名 | L5 历史对照 / L6 当前判据的尺子（soul-l5-behavior-metrics.mjs / soul-l6-freedom.mjs） | #1 若采集 L6 基线，直接复用 soul-l6-freedom.mjs，勿自写分母不同的复制品 |
| 召回精度基线（recall journal / 基准评测） | #1 范围 | 不在本卡范围 | 登记边界：本卡只判人格层；召回判据不在本文（基线调研 docs/research/2026-10-20-recall-precision-survey.md 等 4 份已核存在，由 #1 引用） |

---

## 四、冻结纪律（判据与阈值的执行条款）

1. **冻结时点与不许调**：本文 §一（36 条判据）与 §二（17 行场景）在实现开工前冻结。spec :107 与 :256 原文同款：「阈值先写死，跑完不许调」「任何一条改了，必须在 spec §1 表格里留改动记录与理由」。调阈值=自证。
2. **出处标注制度**：引用既有基线的阈值一律注明出处（spec 行号 / 常量 file:line / 脚本路径，见各条「出处」列）；新定阈值只允许出现在标「新定」并给第一性原理依据的格子里。本卡新定项汇总：S16 场景（阈值零新增）、S17-① 计数阈值（新定）、S17-② 反向引用 L1.4（引用既有）。
3. **尺子进仓**：L5/L6 读数只认仓内脚本（MemoryCore/scripts/soul-l5-behavior-metrics.mjs、soul-l6-freedom.mjs、soul-card-score.mjs）；临时探针（.scratch）可以取证，不算尺子——判据的尺子只存在临时目录，下一轮就没人能复算。
4. **生产只冒烟**：主实验一律 mkdtemp 临时库 + 真 VectorStore + 真 runSoulMaintenance + 模拟时钟；对生产 agent 反复灌语料会污染观测窗。语料规模硬指标沿用 fulltest 形状：90 天 / 8 人 / ≈620 条 L0、≥15 条关系边覆盖六种谓词、≥60 条情绪事件其中 ≥12 带人名、8 组冲突-修复、6 条承诺（3 兑现 2 破约 1 长期 open）、两段 ≥21 天空窗。
5. **每步设计回填 docs/specs/**：断点编号（R1–R5）/ 判据编号（L1.x–L6.x）/ 场景编号（S1–S17）互相对得上；实现时照表打勾。
6. **goal objective 写死**：目标语句里必须写「按 L1–L6 逐条判 PASS/FAIL、判据不许跑完再调、L5 降为历史对照不翻案」——否则下一轮会自己放水。
7. **反事实与翻案隔离**：反事实测算（改了某字符后会是多少）只出现在「翻案路径」段并标「未实施」；原判 PASS/FAIL 的历史结论原样留档，标注「已被 <日期时刻> 推翻 + 理由」，不许删改。

---

## 五、附：本次取证锚点清单与未采集项

已实读锚点（2026-12-03，只读；行号为本次快照，复算按「文件 + 符号名」重新 grep）：
- 判据权威稿：docs/specs/2026-11-23-soul-alive-persona-spec.md :47-121（L1–L6 判据表）、:212-232（S1–S15）、:236-256（测试环境 / 里程碑 / 冻结句）、docs/specs/2026-11-23-soul-alive-persona-results.md（存在性核实，L5 历史读数归档在此）
- 换向决策：docs/adr/0030-soul-from-rule-set-to-running-state.md :3（取代关系）、:40-98（D1–D8）、:106（不宣称）
- 常量：MemoryCore/src/core/soul/traits.ts:18（SOUL_AXES = warmth/agency/rigor/openness/stability/boundary）、:30（TRAIT_DRIFT_ALPHA=0.02）、:34（TRAIT_LABEL_SHOW=0.5）；card-v13.ts:1437（PERSON_STATE_STRONG=0.65）；mood-trend.ts:57（MOOD_TREND_FLAT_EPS=0.05）；emotion.ts:253（EMOTION_LABELS）；MemoryCore/src/config.ts:194-211（l2Gate 全部缺省值）
- 端点注册：MemoryCore/src/gateway/server.ts:1306-1321（soul 只读面：card/card-meta/turn/trait-state/emotions/labels/person 家族）、:1367（POST /v3/soul/event）、:1381（/v3/soul/gate）、:1395（GET /v3/soul/injection/stats）；漏斗实现 gateway/soul-emotions-endpoint.ts
- 读数脚本：MemoryCore/scripts/soul-card-score.mjs（221 行，八面权重 :18-20）、soul-l5-behavior-metrics.mjs（178 行，口径 :12-17）、soul-l6-freedom.mjs（132 行，默认库与 agent :19-20、PROBE 正则 :31）
- 行为 flags 实锚：MemoryCore/src/core/soul/__tests__/turn-state.test.ts:566-647（reconnect / initiative）、emotion-behavior.test.ts:25-42（act / withdraw / ask 三档）
- 注入审计文件：dsh-plugin/src/injection-log.ts:215（persona-injection.jsonl 落点）
- 事件底座：MemoryCore/src/core/store/soul-event-ddl.ts（CREATE TABLE soul_* grep 实测 22 条；关键表 soul_events :42、soul_event_evidence :122、soul_person_state :208、soul_goals :256、soul_self_model :309、soul_calibration :331）；episode 枚举 core/soul/types.ts:96-127
- 基线调研（引用不重取证，已核存在）：docs/research/2026-10-20-survey-papers-memory.md / 2026-10-20-survey-papers-rag.md / 2026-10-20-survey-repos-bench.md / 2026-10-20-recall-precision-survey.md

未采集项（及原因）：
1. 全部现状读数（injection/stats 行数、soul_* 表计数、card chars、L6 基线复跑值）——属 #1 审计范围，本卡只定判据不测现状。
2. EMOTION_LABELS 的 25 个标签名逐字清单（定义在 emotion.ts:253 的 EMOTION_TEMPLATES，未展开抄录）——S14 执行时展开，不影响判据成立。
3. 2026-10-17 soul 呈现层三路调研报告正文——按技能 tdai-soul-presentation-research-r1r2r3 索引引用，报告在仓外 .scratch 目录，未逐字核对（不阻塞：本卡判据全部锚定在仓内 spec/代码/脚本）。
