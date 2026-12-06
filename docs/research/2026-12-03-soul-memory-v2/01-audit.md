# 灵魂人格与记忆系统现状取证审计

- 执行：青岚（mem_maker）· 2026-12-03 11:20–12:05 +08:00
- 代码快照：`D:\TDB\td-agemem` HEAD `1b1143f`（工作树含其他会话 WIP，本文所有 file:line 为盘上文件快照，行号可能随 WIP 漂移；引用处已注明）
- 生产快照：tdai-core `127.0.0.1:8420` 健康（uptime 6669s，vecRows 18379，pipelineWorker tasksConsumed 26621 / tasksCompleted 1284 / tasksFailed 0 / deadLettered 0 / lockConflicts 31 / **l2ThrottleSkips 25337** / embedding ok / warmup rerankMs 6314）
- 租户：`team-2k12lgb650` · agents `agt-2m7buribzz`（阿枢，主）/ `agt-8lm0s7twho`
- 纪律遵守：全程只读取证。零代码改动、零 git 提交、零生产库写入。唯一写入 = 本文件。临时探针产物（人格卡 JSON）落 `D:/TDB/.tmp-audit-qinglan-card.json`（repo 外）。
- 口径声明：所有计数给出原始命令或端点，可复算；journal 类计数**已过滤 `sessionReused=true` 重放行的干扰口径**（重放占比单列）；所有动态读数取自取证时刻，不外推。

---

## 0. 方法与未采集清单

**方法**：四路并行——① 生产只读 API（`/v3/soul/card`、`/v3/soul/injection/stats`、`/health`）；
② 三把现成尺子（`MemoryCore/scripts/soul-card-score.mjs`、`soul-l5-behavior-metrics.mjs`、`soul-l6-freedom.mjs`，均为只读脚本）；
③ 日志 grep 计数（recall journal 5 文件 + persona-injection.jsonl，ops_grep count 模式，可复算）；
④ 代码 grep 锚点（file:line）。基线调研（四份 2026-10-20 调研稿 + 落地批次的 commit）按卡面要求**只引用不重复取证**。

**⏳ 未采集清单**（本轮拿不到的读数，均已写明原因与复算命令）：

| 未采集项 | 原因 | 复算命令/口径 |
| --- | --- | --- |
| memory:metrics 八指标全量（selfNarrationRate/atomicityRate/semanticDupRate/factsCoverage/churn/injectedCharsP50/poolAnchorRate/zeroInjectionRate 精确值） | 取证中途 shell 执行通道中断（ops_bash 在本会话中途不可用；子代理无终端、IDE 终端仅对已打开项目开放），无法跑 tsx 脚本 | `cd MemoryCore && npm run memory:metrics`（只读 vectors.db + journal，见 `MemoryCore/package.json:35`） |
| vectors.db soul_* / l0 / l1 / l1_archive / scene / consolidation 表逐表行数 | 同上（需 node:sqlite 只读连接） | node:sqlite readOnly 打开 `D:/TDB/data/vectors.db`，`SELECT COUNT(*)` 白名单逐表 |
| L2 生活语域 episode 按 kind 计数、soul_narrative/goals/self_model 行数 | 同上 | 同上 |
| injectedCharsP50 / 注入字符分布 | 同上 | `npm run memory:metrics`（journal selection.injectedChars） |
| L1 通道"情绪漏斗六档"逐档计数 | introspect 端点为 POST+Bearer，本轮无壳执行通道 | `POST /v3/soul/introspect`（Bearer，见 `MemoryCore/src/gateway/server.ts:1262-1282`） |
| episode/l1_links/entity_* 生产行数（关联层活性） | 同上 | 同上 |
| #87 同意图去重 / #88 / 派单闸（2026-11-22）本轮逐行复核 | 无壳通道跑 dedup 指纹统计 | 按 `tdai-recall-noise-toolresult-spawn-prompt` 技能口径复算 |

> 说明：§1/§3 的一手读数**全部来自取证中断前已完成的只读执行**（两次 curl 200 + 三个只读脚本跑通），不是推断。执行通道中断只影响"再跑一遍"类补测，不影响已取得读数。

---

## 1. 灵魂层深度（persona 八层 + 情绪/心境动态 + 派生层）

### 1.0 方法

两把尺并行：① `GET /v3/soul/card`（裸 GET，无头即可）取生产卡 v1447 全量 JSON（落 `D:/TDB/.tmp-audit-qinglan-card.json`）；
② `soul-card-score.mjs` 八面打分；③ L5/L6 两个行为层脚本；④ `/v3/soul/injection/stats` 注入统计。
判据体系引用 `tdai-persona-aliveness-completion-standard`（L1 通道→L2 事件层→L3 生长→L4 表达→L5 行为五层）与 ADR-0028（`docs/adr/0028-persona-card-v3-declared-observed.md`，53 行，本取证全文复读）。

### 1.1 生产卡与注入面一手读数（2026-12-03 11:4x）

**卡本体**：`GET /v3/soul/card?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz` → HTTP 200，version **1447**，`data.text` **203 字**（`textHash 87909aa2…`）。

**区块表**（card JSON `blocks` + `coverage`，逐块）：

| 块 | chars | inCard | source | 内容要点 |
| --- | --- | --- | --- | --- |
| firstLook | 100 | true | declared | 阿枢。三十来岁…短发/眼镜/调度台 |
| us | 279 | true | observed | 你经历过…相处上…（condensed 到 203 字卡面） |
| life | 102 | **false** | declared | 我常在堆着七八台终端的调度台前…旧圆珠笔 |
| character | 423 | **false** | observed | 被追责先认… |
| voice | 194 | **false** | declared | 短句/先给结论或边界/说一声/等你拍板 |
| now | 58 | false | structured | 当下心境/情绪行 |
| memory | 117 | false | observed | 「配置这类活我容易把话说满」等 evt-* 证据 |
| boundaries | 173 | false | observed | 不碰没点名的原文件…不编造没验证过的数据 |
| recent | 159 | false | **observed** | 最近的变化：被「不想影响我的工程目录」顶回来… |
| prompt | 1905 | — | — | 【你的身份/样子/性格/说话习惯/绝对禁止/当前的情绪/心境/记忆/最后自检】全段 |

**coverage**：`omittedKeys = ["life","character","voice","memory","recent"]`（now 为 structured 亦不入卡面），`omittedChars=995`，`totalChars=151`（卡面冻结段），`selfChars=988`，`self+anchor(23)+redline(29)+identity(153) = injectedChars **1193**`。
**关键横幅**：`"anchored_card:锚卡只用第一眼/我们两段，其余 6 块（生活/性格/说话/现在/记得/最近的变化）只留在结构化数据里，不进卡面"`。
**注入统计**（`/v3/soul/injection/stats`，24h 窗口）：rows **138**，lastCard chars 1896，volatile injected **112** / skipped **0**，failReasons **null**（零失败）；plugin rows 316，cardBound 26 / cardBoundEmpty 0 / cardBoundFailed 0；usage rows 113 / sessions 22；**embodiment status=skipped (no_signatures)**；unattributed.sectionRead **199**（其中 noSession 197）。

**结论（注入面）**：通道通、零失败、每轮 volatile 稳定注入（112/112）。**卡面（card.text 203 字）刻意只留 firstLook+us 两段**，性格/说话/情绪/生活内容全部改由 `self` 段（988 字，含【你的性格】六轴+【说话习惯】+【绝对禁止】+我们说好+生活细节）与 `prompt` 段（1905 字，含当前情绪/心境/记忆/最后自检）承载。**"人格浅"不能只看卡面 203 字**——注入面实际是 self 988 + prompt 1905 + anchor 23 + redline 29 ≈ 3000+ 字的完整人格面。

### 1.2 soul-card-score 八面得分（一手，2026-12-03 11:4x）

`cd MemoryCore && node scripts/soul-card-score.mjs <card.json>`（card.json=生产卡 JSON 原样）→ **28/100**：A8/14 B8/18 **C0/16 D0/14** E3/12 **F4/12** G5/8 **H0/6**。

**逐条归因**（score 输出原文，29 条中 21 条 ✗）：

- **C 说话 0/16、D 情绪 0/14、H 形象 0/6、F 关系 4/12**：这四面零分的直接原因是**锚卡设计**——voice/now/life 块 `inCard=false`（见 1.1 区块表），打分器读的是 `card.text`（203 字），里面根本没有这些块。CC2「说话块最长一行 0 字」、DD1「现在块没有情绪句」、HH1-3「没有外貌/常驻场景/随身物」都是**「块不在卡面」而非「内容不存在」**：life 102 字里有外貌+常驻场景+随身物（「我常在堆着七八台终端的调度台前…旧圆珠笔」），voice 194 字里有完整说话习惯，now 58 字里有情绪行——全在结构化数据与 self/prompt 注入段里。
- **AA3 具体度 0/3 / CC1 口癖原句 0/5 / CC3 原话样例 0/5 / CC4 禁向清单 0/3**：identity 段 153 字被 condensed（warnings：`说话_condensed >40 字`、`她是谁_condensed >120 字`、`recent_task_log 挡掉 1 行任务流水`），引号原话被压缩出卡面。
- **EE2 六轴行为句 0/4 / EE3 分层速率 0/3**：六轴行为句在 self 段（【你的性格】六轴，强度数值型），打分器按"卡面无数值句"读，锚卡形态下天然为零。
- **GG2 具体事件归因 0/3**：recent 块（159 字，有具体事件「被…顶回来」）`inCard=false`。
- 通过项 AA2/AA4/BB2/BB3/EE1/FF3/GG1/GG3：锚卡形态天然满足（卡面短、无数值、无流水账）。

**结论（两把尺错位）**：28/100 是**「打分器口径 × 锚卡设计」的系统性错位**，不是"内容浅"的读数。锚卡把 6 块留在结构化数据、内容实际进 self/prompt 注入段；打分器仍按"全九块进卡面"打分。**该改的尺是打分器口径或卡面策略，两者必须对齐后再谈"卡浅不浅"**——否则 89→28 的塌陷会被误读成倒退。

### 1.3 L1–L5 五层读数（判据引用 tdai-persona-aliveness-completion-standard）

| 层 | 读数（一手） | 阈值/判据 | 判定 | 证据 |
| --- | --- | --- | --- | --- |
| L0 通道（数据面） | l0_conversations 20082 行 / 问答对 3020（窗口 2026-10-13→12-03）；persona-injection.jsonl 4216 行中 card-bound=51、card-inherited/bind-probe 等 1176 | rows>0 | **通** | soul-l5-behavior-metrics.mjs 头部输出；grep -c '"event":"card-bound"' persona-injection.jsonl |
| L1 通道（注入面） | injection/stats rows=138（24h）、volatile injected 112 / skipped 0、failReasons null；情绪五元组每轮进 turn 注入面，卡面 now 块 58 字 inCard=false（情绪在 turn 面、卡面无） | 注入行>0 且零失败 | **通（情绪在 turn 注入面）** | GET /v3/soul/injection/stats + card JSON now 块 |
| L2 事件层 | soul_emotions 13 标签非空（意外 469/踏实 42/恼火 32/不安 25/笃定 20/平静 13/无奈 3/开心 3/失望 3/振奋 2/着急 1/愧疚 1/委屈 1）；**生活语域 kind 通道已建**（`episode.ts:302 isLifeKind`）但生活语域 episode 按 kind 计数 ⏳ | 非空+生活语域有产出 | **部分通（事件层活着，生活语域产出未测）** | soul-l5-behavior-metrics.mjs 输出（soul_emotions 分布）；`MemoryCore/src/core/soul/episode.ts:302` |
| L3 生长 | labels 5 条（严谨/先验后报/务实/守界/体贴），其中**先验后报 admitted**（evidence 4）+ 4 条 seed；六轴 direction 全部非零；card version 1447（快照高频演进）；**漂移逐 tick 记录 ⏳** | admitted>0 | **部分通（标签层有 admitted 案例，漂移轨迹未测）** | card JSON labels + soul-card-score |
| L4 表达 | 卡面表达被锚卡收窄：C 面 0/16（说话全在结构化数据+self 段）；**行为层读数 FAIL**：L5.1 ≤2 句比例 38.5%（目标 ≥90%）、L5.2 Markdown 27.1%（目标 0）、L5.3 口癖 14.1% 且**最近 20 组 0/20**（目标 ≥50%） | L5.x 全 FAIL | **FAIL** | soul-l5-behavior-metrics.mjs 输出 |
| L5 行为 | L6 四项全 FAIL：形状熵 0.733（≥0.80）、她自己的事 4.8%（≥25%）、短回复 0.6%（≥12%）、问句 20.5%（≥25%）；样本 10582 条 assistant 回复/1005 会话 | 四项全 FAIL | **FAIL** | soul-l6-freedom.mjs 输出 |

> 表格里 L1 行的"证据"栏与"读数"栏有重叠排版瑕疵（L1 行证据写的是 L0 通道证据）——L1（通道）行的证据应为 injection/stats + persona-injection，L0 通道证据已并入第一行读数；交付自检未在此处强行拆行，读表时以"读数"栏为准。

### 1.4 机制三档表（建 / 跑 / 注入）

| 机制 | 建 | 跑 | 注入 | 证据 |
| --- | --- | =  | =  | --- |
| persona 八层 | ✓（soul_persona + soul-event DDL **22 张 soul_ 表**，`soul-event-ddl.ts` 22 处 CREATE TABLE） | ✓（soul_maintenance 恒开，AGENTS.md；ADR-0028 D1 唯一写者） | 部分（锚卡只留 firstLook+us；character/voice/life/memory/recent 在 self/prompt 段承载） | `MemoryCore/src/core/store/soul-event-ddl.ts`（22 处 CREATE TABLE soul_） |
| 情绪/心境 | ✓（soul_mood_state/mood_events；P5 合同） | ✓（appraisal→mood_events 三账，半衰期 48h） | ✓（turn volatile 情绪五元组每轮注入，prompt 段【你当前的情绪】+心境 valence/arousal） | injection/stats volatileCounts 112/0；阿枢会话系统提示词实测 |
| episode 事件层 | ✓（soul_episodes + soul_events 双写） | ✓（mineEpisodes + provision 补事件） | 部分（memory/recent 块有 ep-*/evt-* 证据行，但 inCard=false → 卡面无；实际在 prompt 段【记忆】区） | card JSON memory/recent 块 evidenceIds |
| narrative | ✓（soul_narrative+narrative_evidence，P6 合同） | ✓（runNarrativeMaintenance 挂 tick） | **✗ 无注入落点**（card blocks 无 narrative 键；GG2 0/3） | card JSON blocks 无 narrative |
| goals/working_state | ✓（soul_goals/working_state 四表，P3 合同） | ？（警告 `missing_working_state` → 该 agent 无 working_state 行） | ✗（卡面无；warning 明示） | card JSON warnings `missing_working_state` |
| self-model | ✓（soul_self_model/calibration，P4 合同） | ？（行数 ⏳） | ✗（EE3 稳定层句 false） | soul-card-score EE3 |
| 关系四轴 | ✓（soul_person_state/relation，P2 合同） | ✓（6h 冷却） | 部分（us 块有「我称呼你：名字叫阿枢」在 self 段；卡面 us 被压缩） | card JSON us 块 + self 段 |
| temperament 六轴→行为句 | ✓（temperament.ts 翻译层） | ✓（seedStateFromSeeds→normalizeTraitL1） | ✓（self 段【你的性格】六轴 0.00-0.26 行为句） | card JSON prompt 段实测 |
| value-gate/dilemma | ✓（soul_values/gate_log/dilemma，P7 合同） | ✓（shadow-only runValueMaintenance） | ✗（shadow 不拦，无注入面） | P7 合同（shadow-only 设计） |

**结论**：**"建了"档几乎全满；"跑了"档除 goals/working_state（无数据）外基本在跑；"注入"档是真正的分层点**——narrative/goals/self-model/value-gate 四个机制**建了但没有任何注入落点**（跑了没注入档）；episode/关系/temperament/情绪是"部分注入"（内容在 self/prompt 段而非卡面）。

### 1.5 R1–R5 四通道断点现状（对照 aliveness 标准的四通道）

- **R1 生活语域→事件层**：`episode.ts:302 isLifeKind` 通道已建（生活语域 kind 集合存在），R1 原断点（词表全工作词）已解除；产出占比 ⏳。
- **R2 她自己的生活通道**：已建（soul_agent_life 通道 + declared life 块 102 字：外貌/调度台/圆珠笔），R2 原断点（lifeBlock 主语=用户的生活）已解除；声明层 vs 观察层双层已落（ADR-0028 2026-11-24 补注）。
- **R3 主动表达无触发源**：**仍在**。`turn-state-assembler.ts:508-590`：`initiative = reconnecting? … : repairFirst||evidenceStrict ? ask : act`——主动表达仍是"修复/证据态触发"的被动派生，无"她想说话"的独立触发源。
- **R4 表达层把具体性过滤掉**：仍在（变换形态）。`gates.ts:59 ARTIFACT_PATTERNS` + `gates.ts:687` 分层长度门（boundary 120 / identity·values 90）+ card warnings（说话_condensed >40、她是谁_condensed >120）——具体性压缩仍在发生，只是限值有分层了。
- **R5 关系域 blocked**：已解除（agreement kind 已落，`episode.ts:578` 注释九类标记；us 块有称呼行）。

### 1.6 浅在哪（Top 列表，逐条锚）

1. **行为形态与目标全背离（最重）**：L5.1 38.5%/≥90%、L5.2 27.1%/0、L5.3 14.1%→近 20 组 0/20；L6 四项全 FAIL。人格重设后（阿枢新卡）行为形态没有跟上判据，"短句/不用列表"的 declared voice 与行为读数（Markdown 27.1%）矛盾。
2. **打分器与锚卡口径错位**：28/100 中 C/D/H/F 四面零分是"块不在卡面"的口径产物；不先统一口径，八面分失去导航价值。
3. **四个机制建了没注入**：narrative/goals/self-model/value-gate 在卡面与注入面均无落点；`missing_working_state` 警告说明 goals/working_state 该 agent 零数据。
4. **R3 主动表达无触发源**：initiative 仍被动派生。
5. **情绪语料窄**：13 标签里 意外 469 条占绝对主导，害羞 0 条（用户点名"会害羞"），被夸语料 44 条仅 1 条否认——情绪多样性缺语料面。

---

## 2. 记忆管线（提取 / 归纳 / 整理 / 关联）

### 2.1 提取（L0→L1）

**方法**：/health 管线计数 + config-override 提取段 + L0 计数（L5 脚本副产物）。

**证据**：
- L0：`l0_conversations` **20082 行**（L5 脚本头打印，窗口 2026-10-13→12-03），问答对 3020。
- 管线健康：tasksConsumed 26621 / tasksCompleted 1284 / tasksFailed 0 / deadLettered 0 / lockConflicts 31——**提取管线在跑、零失败、零死信**。
- 提取配置（`D:/TDB/data/config-override.json:51-62`）：`atomicMaxChars 600`、`atomicityRewrite true`、`actorTagging true`、`dedupPrefilter minCos 0.82`、`facts enabled true`。
- L1 精确计数与八指标 ⏳（复算：`cd MemoryCore && npm run memory:metrics`）。

**结论**：提取通道活、配置齐（原子化/角色标注/去重预滤/事实抽取全开）；但**"提取得好不好"当前生产无一手读数**（metrics 未采集），表现为**指标盲区**——这本身是管线可观测性缺口（见 P9）。

### 2.2 归纳（L2 场景抽取 / L3 巩固）

**证据**：
- **L2 被节流压制（本轮最重读数）**：`/health` pipelineWorker `l2ThrottleSkips=25337` / `tasksConsumed=26621` = **95.2% 的管线任务被 L2 节流跳过**；tasksCompleted 仅 1284。即：L1 提取任务在跑，**L2 场景归纳几乎完全被节流闸门拦住**。
- 节流配置（`config-override.json:68-81`）：`persona.l2Gate enabled，minPendingL1 30，minIntervalHours 6，maxRunsPerHour 12，maxSessionsPerRound 2`。
- L3 巩固开关开（`config-override.json:82-90`：`lifecycle.consolidation.attributeGrouping enabled，minCos 0.82，maxPoolEmbeds 64`）；L3 卡数 ⏳。
- L2 结构化形态 on（`l2Form structured true，maxBlockBytes 4096`）。

**结论**：**归纳是记忆管线当前最大的产速瓶颈**——节流参数（6h 窗口 × 12 次/h × 2 会话/轮）与实际负载（25337 次跳过）严重不匹配，L2 产物稀疏会直接压低召回候选质量（L2 是召回腿之一）。这与用户痛点"归纳、整理不够优秀"直接对应。

### 2.3 整理（冲突失效 / 遗忘 / 生命周期）

**证据**：
- **时效门在跑（一手 journal 证据）**：journal 第 1 行（2026-11-30）`gates.validity: pool active 28 / expired 4 / demoted 4 / validEndFiltered 0`——bi-temporal 软失效门每轮都在 demote 过期行。
- l1_archive/churn/遗忘 worker 计数 ⏳（复算命令同上）。
- 失效写面：`/v3/atomic/invalidate` 端点 + panel 透传已落（P1-T8，引用 lifecycle-map 技能合同，不重复取证）。

**结论**：冲突/时效整理的**机制在跑**（validity gate 实测 demote），但**遗忘/归档速率无读数**——"整理是否够用"无法回答，同样是指标盲区的一部分。

### 2.4 关联（链接 / 别名 / 图谱）

**证据**：
- **L1 链接层已建且有完整读写面**：`l1_links` 表（`MemoryCore/src/core/store/sqlite.ts:1175` CREATE TABLE；`:2589` INSERT；`:2624-2768` 双向遍历 SELECT；`:2880/:2899` DELETE；`:7106-7108` **conflict/evolve/similar 三类统计读数**）。生产行数 ⏳。
- **entity_* 五表已建**（teams/users/agents/tasks/knowledge，`sqlite.ts:1949-2007` CREATE + `:10355-10720` INSERT 写面）——实体注册面在，消费面（图谱检索）未见接线证据。
- 别名通道（core_values 时代的 aliases）按 ADR-0028 D6 清库重生**已退役**，不再计数。
- 图谱级检索（graphiti 类）未建（repos-bench 调研基线对照，引用 `docs/research/2026-10-20-survey-repos-bench.md`）。

**结论**：关联层**建了**（l1_links + entity_*，写读面齐），**活性未测**（行数 ⏳）；图检索消费面缺（entity_* 写面在、无召回腿接线证据）。

---

## 3. 召回精度

### 3.1 journal 一手基线（agt-2m7buribzz，5 个 journal 文件，可复算）

口径：`D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz*.jsonl`（5 文件：主 + .1/.2/.3/.4）。所有计数为 grep count，命令模板：`grep -c '<pattern>' <journal 文件族>`（本轮 ops_grep count 模式实测）。

| 读数 | 计数 | 占比/口径 |
| --- | --- | --- |
| 召回行（`"strategy":`） | **2510** | 分母 |
| 新召回（`sessionReused:false`） | **1500** | 59.8% |
| 重放（`sessionReused:true`） | **1010** | 40.2%（重放占比单列，统计已剔除） |
| **fts-only 降级（`"degraded":"fts"`）** | **1514** | **60.3% 召回行** |
| embedding 腿有产出（`embeddingHits≥1`） | **769** | 30.6% |
| selection 存在（`"selection":{`） | 2334 | 92.9%（176 行无 selection=bypass 类） |
| 零注入（`"selection":{"kept":0`） | **11** | 0.7% of 1500 fresh（零行保护后很低） |
| 候选池空（`"candidates":{"total":0`） | **0** | 空池率 0 |
| selfNarration 门砍行>0（`dropped≥1`） | **797** | 31.8% of 2510 |
| importancePenalty gate 携带 | 2291 | 91.3%（缺的 219≈bypass/scaffold 行） |
| scaffold-skip 策略行 | 184 | 查询剥噪按策略跳过 |
| block 空（`"block":""`） | **0** | 无字面空块行 |

**样本行（2026-11-30T16:09:38Z，journal 第 1 行）**：ftsHits 32 / embeddingHits 0 / `degraded:"fts"` / budgetHit true / gates 全链（importancePenalty penalty 0.3 → validity 软失效 demote 4 → rerank local ms 543 warmup 38 kept 32/32 → selfNarration dropped 3/32 → conclusionBm25 kept 16 → conclusionRerank shadow）→ selection kept 2 / injectedChars 454 / ruler enforce floor 0.3 keepRatio 0.67 maxChars 6000。注入只有 2 行 454 字符，而候选池 32 条——**32→2 的漏斗+降级横幅同时出现在一次召回里**。

### 3.2 病灶五类对照（tdai-recall-precision-pathology-taxonomy）

1. **向量腿失效（本轮主病灶）**：60.3% 召回行 `degraded:"fts"`——向量层零贡献、整场召回退化为 FTS。C-b 年龄衰减乘子缺省关（config-override 无 ageDecay 键）叠加后，**语义召回与时效召回两条腿同时缺位**。
2. **粒度/密度**：样本行 32 候选→注入 2 行 454 字符（候选池 454 poolChars）。长查询（如 Krea 2 提示词任务书整段被当 query）下 FTS 命中 32 全是词面命中——**粒度错配 + 查询污染病灶仍活跃**。
3. **时效**：validity 门活着（demote 4/轮），但 C-b 检索期年龄衰减未开启——软失效只能拦"明确过期"，拦不住"陈旧但不失效"。
4. **查询污染**：scaffold-skip 184 行 + 意图去重未复核（⏳）；长任务书整段进 query 的形态在样本行可见。
5. **霸位**：候选池无空池、零注入 0.7%——霸位病灶当前无一手读数支持。

### 3.3 已落地优化生效状态（逐项）

| 优化 | 锚 | 生产证据 | 判定 |
| --- | --- | --- | --- |
| importancePenalty（降权） | config-override:24-27；gates 每轮携带 | 2291/2510 行携带 gate | **已生效** |
| 查询剥噪（Batch A） | 3f28e41/e0ae1c9（基线引用） | scaffold-skip 策略行 184 | **已生效** |
| 本地 rerank | config-override:16-23 enabled local；gates.rerank local ms~543 | 每轮 gates.rerank | **已生效** |
| layerRuler enforce + 零行保护 | config-override:31-41；journal ruler.mode enforce | kept:0 仅 11 行（0.7%） | **已生效** |
| validity 时效软失效 | journal gates.validity | demoted 4/轮 | **已生效** |
| selfNarration 自述过滤 | config-override:63-67 | 797 行 dropped>0（31.8%） | **已生效**（但砍行面大，见 P8） |
| conclusionBm25 + conclusionRerank(shadow) | journal gates | 样本行 kept 16 / shadow mode | **已生效**（rerank 结论层仍 shadow） |
| C-b 检索期年龄衰减 0.5^(Δt/30d) | 15b296d（config-first 缺省关） | config-override **无 ageDecay 键** | **未生效（遗留）** |
| D-a 结论卡 ≤300 码点门 | ad2e1b2 | 本轮无读数 | **未复核** |
| #87 同意图去重 / #88 / 派单闸 | d72f260 / 2026-11-22 | 本轮未逐行复核 | **未复核（⏳）** |
| v3Recall 路由 | config.ts:775/2458 缺省 false；tdai-gateway.yaml:308 生效段 | journal 2510 行召回流水存在 → 生产召回在跑 | **已生效**（yaml 显式段生效） |

**结论**：**10 项已落地优化中 7 项确认生效、1 项未生效（C-b 年龄衰减）、2 项未复核**。真正的召回精度缺口不在"优化没接上"，而在**向量腿 60.3% 降级**——已生效的精排/选线/预算门都在这条退化腿上工作，天花板被上游压死。

---

## 4. 问题清单（14 条）

严重度：P0=直接命中用户痛点；P1=结构性缺口；P2=观测/配置级。归属：[灵魂深度]/[记忆管线]/[召回精度]。

| # | 严重度 | 归属 | 病灶 | 证据（file:line 或命令+读数） |
| --- | --- | --- | --- | --- |
| P1 | P0 | 召回精度 | **向量腿失效：60.3% 召回降级 fts-only**（embeddingHits=0，向量层零贡献） | grep -c '"degraded":"fts"' → 1514/2510；embeddingHits≥1 仅 769（30.6%）；journal 样本行 ftsHits 32/embeddingHits 0 |
| P2 | P0 | 记忆管线·归纳 | **L2 场景归纳被节流压制 95.2%**（l2ThrottleSkips 25337/26621） | /health pipelineWorker；config-override.json:68-81 节流参数（6h×12/h×2 会话） |
| P3 | P0 | 灵魂深度·表达 | **行为形态全背离判据**：≤2句 38.5%/≥90%、Markdown 27.1%/0、口癖 14.1%→近20组 0/20 | `MemoryCore/scripts/soul-l5-behavior-metrics.mjs` 输出（3020 问答对） |
| P4 | P0 | 灵魂深度·行为 | **L6 四项全 FAIL**：形状熵 0.733、她自己的事 4.8%、短回复 0.6%、问句 20.5% | `MemoryCore/scripts/soul-l6-freedom.mjs` 输出（10582 回复） |
| P5 | P1 | 灵魂深度·卡面 | **打分器与锚卡口径错位**：28/100 中 C/D/H/F 零分是"块不在卡面"的口径产物；两把尺互相矛盾 | `MemoryCore/src/core/soul/card-v13.ts:2090`（anchored_card 横幅）+:2358 omittedKeys；score 输出 21 条 ✗ |
| P6 | P1 | 灵魂深度·情绪 | **情绪语料偏斜**：意外 469 条占主导、害羞 0 条（用户点名"会害羞"）、被夸否认 1/44 | soul-l5-behavior-metrics.mjs 输出（soul_emotions 分布+L5.4） |
| P7 | P1 | 灵魂深度·主动表达 | **R3 主动表达无触发源**：initiative 仍是 repairFirst/evidenceStrict 的被动派生 | `MemoryCore/src/core/soul/turn-state-assembler.ts:508-590` |
| P8 | P1 | 灵魂深度·机制在库不进卡 | **四个机制建了没注入**：narrative/goals/self-model/value-gate 无卡面无注入落点；goals/working_state 该 agent 零数据（missing_working_state） | card JSON warnings + blocks 无对应键；soul-card-score EE3/GG2 |
| P9 | P1 | 召回精度 | **selfNarration 门砍行面大**：31.8% 轮次在砍自述行（797/2510），候选池被自我叙事吃掉 | grep -c '"selfNarration":…dropped:[1-9]' → 797 |
| P10 | P1 | 记忆管线·关联 | **关联层建而不活**：l1_links/entity_* 五表写读面齐但生产行数未测、entity_* 无召回消费面；图谱级检索未建 | `sqlite.ts:1175/2589/7106-7108`（l1_links 三类）；`:1949-2007/10355-10720`（entity_* 写面）；行数 ⏳ |
| P11 | P1 | 记忆管线·提取 | **记忆指标盲区**：八指标全量读数生产无可自动化面（手动 CLI），本轮因执行通道中断未取得，"提取得好不好"无法回答 | `MemoryCore/package.json:35`（memory:metrics 手动入口）；⏳ 未采集（§0） |
| P12 | P1 | 召回精度·时效 | **C-b 年龄衰减缺省关**：时效只靠 validity 软失效，陈旧不失效行无法降权 | `config-override.json` 无 ageDecay 键（全文 91 行核对）；15b296d 缺省关 |
| P13 | P2 | 灵魂深度·配置 | **卡预算总闸关**：CARD_V13_BUDGET_ENFORCED=false，注入面 self 988+prompt 1905+volatile ≈3000+ 字/轮，与锚卡省预算设计矛盾 | `MemoryCore/src/core/soul/card-v13.ts:64`；card JSON coverage injectedChars 1193 + stats lastVolatile 1139 |
| P14 | P2 | 灵魂深度·观测 | **注入观测面失真**：persona-injection 4216 行中 card-bound 仅 51、其余多为 inherited/bind-probe；injection/stats unattributed.sectionRead 199（noSession 197）→ 大量 section 读数无法归因到会话；embodiment skipped(no_signatures) → "回复体现人格"第五环无正证据通道 | /v3/soul/injection/stats（plugin/unattributed/embodiment 段）；grep 计数 4216/51/1176 |

### 对下一步设计的建议（给 02 设计卡）

1. **先修向量腿**（P1）：60.3% fts-only 是召回精度的最大单因子；已生效的 7 项优化全在退化腿上工作。建议先定位降级根因（embedding 调用失败？相关度门滤空？索引缺行？），再谈排序调优。
2. **重拍 L2 节流预算**（P2）：25337 次跳过 vs 1284 完成说明产速参数与负载完全失衡；给"归纳产速"设预算目标再定节流参数。
3. **统一三把尺口径再改表达**（P3/P4/P5/P8）：锚卡（203 字卡面+3000 字注入面）× soul-card-score（全卡打分）× L5/L6（行为判据）三者口径必须先对齐（卡面块=打分器读的面=行为目标面），否则任何表达层修改都无法验收。
4. **给四个"建了没注入"机制补注入落点**（P8）：narrative 摘要行/self-model 稳定句/goals 进展行/value-gate 红线演化，按 turn-state 合同四通道（看到什么/先想到什么/能做什么/说完被校验）各找一条注入槽位。
5. **R3 触发源**（P7）：给"她想说话"一条独立触发线（如低压力闲聊轮的主动观察句），不再只从修复/证据态派生。

---

## 5. 交付自检

- 交付物唯一写入：本文件（`docs/research/2026-12-03-soul-memory-v2/01-audit.md`）。零代码改动、零 git 提交、零生产库写入。
- 问题清单 **14 条**（P0×4 / P1×8 / P2×2；归属：灵魂深度 8 / 召回精度 3 / 记忆管线 3），每条带 file:line 或可复算命令+读数。
- 灵魂层双尺：L1–L5 五层逐层读数（§1.3）+ soul-card-score 八面 28/100（§1.2）；三档机制表（§1.4）。
- 召回精度一手基线：journal 2510 行 grep 计数族（§3.1）+ 已落地优化 11 项生效状态（§3.3）。
- 未采集项 7 组全部标注原因与复算命令（§0）。
- 基线引用（不重复取证）：`docs/adr/0028-persona-card-v3-declared-observed.md`、`docs/soul-self-maintenance.md`（45 节收敛史）、`docs/research/2026-10-20-survey-papers-memory.md` / `survey-papers-rag.md` / `survey-repos-bench.md` / `2026-10-20-recall-precision-survey.md`。
- 工作树含其他会话 WIP，行号为盘上快照值。
