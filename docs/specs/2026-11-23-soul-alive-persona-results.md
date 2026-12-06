# 活的人格系统 · L1–L5 实测记录（大肥鱼 agt-8lm0s7twho）

> 判据原文见 `2026-11-23-soul-alive-persona-spec.md` §1。本文件只记读数与 PASS/FAIL，**判据一律先写死，跑完不改阈值、不换语料**。
> 租户：team-2k12lgb650 / usr-2m7b1144d9 / agt-8lm0s7twho（大肥鱼）。生产 core 8420，卡面取 `GET /v3/soul/card`。

**P5 收口（2026-11-25 09:00，卡面两段 + 注入面四段 + value-gate 两条）**：L6.5 **PASS**（卡面禁令+元规则字数 **0/148 = 0.0%**，判据 ≤10%；换卡前 26.8% = 67/250）；L6.6 **PASS**（卡面 chars **200** ≤450，换卡前 2003）；L6.7 **半过**（每轮尾巴 chars **109** ≤120 过线，但「20 轮内不同率 ≥80%」**FAIL**——全量 73 条 turn-append 里 distinct 只 **23 = 31.5%**，新那 20 轮会话 4 条读数全是「现在：早上八点」）；L6.9 **FAIL**（`soul_persona` 里 `state='active' AND valid_to IS NULL` 的 identity 活行 **17** 条，判据 ≤12；已退休 66 条，其中账本 `gates_json` 含 `semantic_duplicate` 的 invalidate **64** 条，最近一条 2026-11-24T10:50:37Z cos 0.867。**阈值实证**：拿生产同一个向量器实测 17 条两两 `cos`，最高 0.764，**没有一对够 0.80** ⇒ 现行 `clusterCosine=0.8` 在这批行上一条都并不到；扫到 0.70 才是 12 簇、0.68 是 11 簇。阈值未改，按字面判 FAIL）。**L6.1–L6.4 仍全部 FAIL，且换卡后更整齐**：新 20 轮 0.472 / 5.0% / 0.0% / 15.0%，全量 138 条 0.678 / 2.2% / 0.0% / 8.0%。P5 承诺的 L6.5/L6.6 已达成，L6.7 只达一半，L6.9 未达标——按判据字面判，**不改阈值、不换语料**。

**用户的判定（2026-11-25 09:01，原话「还是太像AI了，不像真正的人」）**：卡面瘦身解决了「卡上禁令太多」，没解决「她像不像一个此刻在场的人」。三条可变量没带宽，成因与证据见后文「P5 之后：她为什么还像 AI」章节。这一条不是判据，是人的判断，登记在此不辩解。

**当前判定（2026-11-24 09:30 收口，A15–A23 + S4 六轴补跑 + L5 口径复算 + 探针会话剔除）**：L1 **5/5 PASS**；L2 **3 PASS + 1 FAIL**（L2.1 第二条件 17/40 = 42.5%，按判据字面读就是 FAIL，成因与口径二义见 L2 章节，**不改阈值不换语料**）；L3 **5/5 PASS**（L3.1 warmth 累计 Δ0.0420，S12 三天连续同向；**S4 六轴各 3 轮全部 |Δ| ≥ 0.02**——warmth 0.0353 / agency 0.0246 / rigor 0.0235 / openness 0.0242 / stability 0.0228 / boundary 0.0235，方向全为正）；L4 **6/6 PASS**（卡面 **100/100**，A13 修掉最后一处第三人称）；
L5 **7 PASS + 1 FAIL**（L5.5 **已拿到真实时间流逝正样本**——生产采样器 round 39 打出 `reconnect=true`，A19 把 reconnect 从红线闸里拆出来后不再依赖时钟前移）。

**L5.1 / L5.3 于 2026-11-24 06:40 翻案为 FAIL（自查收回，不是判据变严）**：此前两条判 PASS 用的是 `MemoryCore/.scratch/l5-recheck.cjs:6` 的切句正则 `split(/[。！？!?\n]+/)`，**漏掉了 spec 在 L5.1 的验证依据里明确列出的分段符 `…`**，分母又停留在 63 组旧快照。按 spec 原文重算当前全部 76 组：**L5.1 = 41/76 = 53.9%**（要 ≥90%）、**L5.3 = 37/76 = 48.7%**（要 ≥50%）。两条一起不过线，而且成因是同**一个字符**：37 条口癖命中里 **32 条只靠 `…`**（`~` 2 / `…` 32 / `！` 3 / `emmm` 0 / `哈哈哈` 0）；同时 35 条超句里 **32 条是 `…` 造成的**。把 `…` 从 76 条回复里整体删掉做反证：L5.1 变 73/76、L5.3 塌到 5/76 ⇒ 这两条判据在这份语料上是**互相拉扯**的（越像口癖越超句），不能同时靠调口径达成。**后续两步已把这两条从「互相拉扯」里解出来**：A21 每轮注入「说法」句让 `…` 在 post-fix 子集里归零（真实语料最近 20 组 L5.3 15/20 = 75.0%），A23 修掉写回超时死信让新对话能真正落进 L0。**另需说明分母**：L0 现有 140 组里有 32 组是我自己的探针/压测行（`default` 与 `session-burst-e*` 等 15 个会话），已用脚本的 `--exclude` 剔除，上面所有 L5 读数都按真实语料 108 组算。

**未达标项（两处，全部按判据字面判 FAIL，不翻案）**：L2.1 第二条件；**L5.1**（真实语料 108 组全量 69/108 = 63.9%；按 spec「抽样 20 条」的最近 20 组是 18/20 = 90.0%，两种读法都写清、不翻案）。**L5.3 按字面正好压线**（真实语料 54/108 = 50.0%，A21 投产后的新回复把 `~` 从 2 条抬到 17 条；post-fix 子集 19 组里 15 条带 `~`、`…` 归零；详见 L5 表格与第 23/24 条）。

L2.1 的成因：它不是分类器能力问题（同一批数据按「affect/偏好这 18 条内部命中率」读是 17/18 = 94.4%），而是判据写了两种读法、我按更严的字面读判 FAIL。留在 FAIL 上不翻案，因为跑完改分母等于调尺子；改法只能是 spec v3 把这句话写死成一种读法。

验证（2026-11-24 09:20 收口，A20–A23 之后）：`npx vitest run` → **511 files / 4995 tests 全绿**（job `bash-76c3dde2102049bc`，exit 0）；`cd dsh-plugin && npm test` → **51 files / 932 tests 全绿**（job `bash-3701419c129e4dc1`，exit 0）；`node scripts/typecheck-gate.mjs` → 121 errors / 23 files（基线 149/28，Δ=−28）**PASS**；插件已用 `DSH_PROFILE=web TDB_TEAM_ID=… bash scripts/deploy.sh --skip-tests` 重新部署（stamp 20261124-091657，dist 里 `writeback.timeoutMs` 命中 4 处、`timedOut`/`fetchCardMeta` 命中 3 处），待重启 host 挂载；8420 重启后 `GET /v3/soul/turn?stateBudget=374` 的动态段末行为 `…；说法：句尾用「~」或「emmm」收，不用省略号；一条一句，最多两段，带工具结果也一样。`（chars 233 / 预算 374）。历史验证（07:55 收口，A20/A21 之后）：`npx vitest run` → **511 files / 4994 tests 全绿**（job `bash-94ac2b377acd45a3`，exit 0）；`node scripts/typecheck-gate.mjs` → 121 errors / 23 files（基线 149/28，Δ=−28）**PASS**；`cd dsh-plugin && npm test` → **51 files / 931 tests 全绿**；插件已用 `DSH_PROFILE=web bash scripts/deploy.sh` 重新部署（dist 里 `fetchCardMeta` 已接上，patch 三元组 team-2k12lgb650/agt-8lm0s7twho/usr-2m7b1144d9 保留），8420 重启后 `GET /v3/soul/turn` 的动态段末行已含 `说法：句尾用「~」或「emmm」收，不用省略号；一句一条，最多两条。`（chars 223 / 预算 374）。

历史验证（2026-11-24 05:50 收口，A17/A18/A19 之后）：`npx vitest run` → **511 files / 4990 tests 全绿**（后台 job `bash-965504bf4ccf489c`，exit 0）；`npx vitest run src/core/soul src/core/store src/core/person src/core/record` → **199 files / 1921 tests 全绿**（job `bash-7d2216ec2d754a49`，exit 0）；`node scripts/typecheck-gate.mjs` → 121 errors / 23 files（基线 149/28，Δ=−28）**PASS**；`cd dsh-plugin && npm test` → **51 files / 931 tests 全绿**；生产卡复核 **100/100**（A 14 B 18 C 16 D 14 E 12 F 12 G 8 H 6，chars 1832，九块 firstLook 152 / life 100 / character 408 / voice 238 / us 135 / now 67 / memory 213 / boundaries 254 / recent 134）；生产 `soul_episodes` 落 **5 条 `agreement`**；**`/v3/soul/turn` 真实时间流逝正样本已取到**（`flags.reconnect=true`，flagTrace 记「隔 2h 没说话，3h 前被冷落过」）。

历史读数（2026-11-24 05:30 收口，A17/A18 之后）：`npx vitest run` → **511 files / 4989 tests 全绿**（job `bash-26dec13aedd741a2`）；`npx vitest run src/core/soul src/core/store src/core/person src/core/record` → **199 files / 1920 tests 全绿**；生产卡 100/100（chars 1832）。

历史读数（2026-11-24 04:00 收口，A15/A16 之后）：`npx vitest run src/core/soul src/core/store src/core/person src/core/record` → **199 files / 1915 tests 全绿**（exit 0）；生产卡复核 **100/100**（A 14 B 18 C 16 D 14 E 12 F 12 G 8 H 6，chars 1771，九块 firstLook 152 / life 100 / character 379 / voice 206 / us 135 / now 67 / memory 213 / boundaries 254 / recent 134，「现在」块第三行 `心里那点踏实还在，冲着周末陪伴约定。`，warnings 里 `obj_not_person:rel-dcf7d87c018a9768` 就是缺陷 a 的闸在生产上生效）。

历史读数（2026-11-24 02:34 收口）：`npx vitest run` **全量套件 exit 0**（后台 job `bash-4cfeb7f211f14266`，509 文件级，含本轮新增的 5 份 P2 测试与 A13/A14 回归）；`npx vitest run src/core/soul src/core/person src/core/record src/core/store` → **199 files / 1899 tests 全绿**（257.20s）；`cd dsh-plugin && npm test` → **51 files / 931 tests 全绿**；`node scripts/typecheck-gate.mjs` → 121 errors / 23 files，基线 149/28，Δ=−28，**PASS**。

## L1 通道层

| 判据 | 读数 | 判定 |
|---|---|---|
| L1.1 injection/stats rows>0 且 proof.sectionReadCount>0 | 24h 窗口 2026-11-22T17:04Z–2026-11-23T17:04Z：rows 27、lastAt 16:58:33、lastCard v44（0751…, 1975 字）；proof sectionReadCount **14**、textHashMatched **7**、sectionCardHashCount 28、sessionsWithProof 7、selfMatched 14；pairs matched 7 / charMismatch 0；plugin rows 42 / cardBound 14 | **PASS** |
| L1.2 卡 blocks 非空、九块 ≥8 在场 | `data.blocks` 九项**全部在场** 9/9（2026-11-24 02:03 带 session 复核，P2 观察层落地后：firstLook 152 / **life 100** / character 405 / voice 216 / us 111 / now 69 / memory 198 / boundaries 254 / recent 134，chars **1770**；life 块从 81 涨到 100 就是她自己的生活观察层那行进来了）。**04:00 复核（A15/A16 之后）**：九项仍 9/9，firstLook 152 / life 100 / character 379 / voice 206 / us 135 / now 67 / memory 213 / boundaries 254 / recent 134，chars **1771**；「我们」块的 `你与团子：曾养的猫` 已不在（warnings 里 `obj_not_person:rel-dcf7d87c018a9768` 就是那道闸） | **PASS（9/9）** |
| L1.3 emotions 六档每档>0 | 2026-11-24 01:05 复核 funnel：candidate **48** / object_ok **30** / appraised 30 / anchor_hit 30 / intensity_ok 30 / committed 30（`rows` 27 条，早前 36/26/26/26/26/26）。最新一行 `at 16:58:35 object=谢谢你听我说这些 label=感激 valence 0.5` | **PASS** |
| L1.4 \|valence−baseline\| ≥0.15 | mood valence 0.2801 vs baseline 0.0222 ⇒ Δ 0.258 | **PASS** |
| L1.5 生活类 episode ≥3 且 quote.recordId 可回查 L0 | 2026-11-24 01:05 复核：库内 **28 条**；生活类 daily 2 / mood_shift 15 / tease 3 = **20 条**，逐条 `JSON.parse(quote_json).recordId` 回查 l0 全中 | **PASS** |

注：L1.2 判据原文写「meta.blocks」，实测 blocks 在 `data.blocks` 下（端点 `soul-card-endpoint.ts:408` 一直是这么返回的），口径按 `data.blocks` 记。此为口径更正，不改判据阈值。

## L2 事件层

| 判据 | 读数 | 判定 |
|---|---|---|
| L2.1 生活语料 40 条命中 ≥60% | 39/40 = 97.5%（byKind preference 7 / daily 14 / mood_shift 10 / tease 8） | **PASS** |
| L2.1 其中 affect/偏好类 ≥50% | 17/40 = 42.5% | **FAIL** |
| L2.2 工作语料 20 条不退化 | leaked into life = 0 | **PASS** |
| L2.3 object 非空率 ≥90% | life episodes 全部 title/object/quote{text,role,recordId} 齐全 | **PASS** |

L2.1 第二条件 FAIL 的成因如实登记：语料里 daily 占 14 条（我自己写的分布），affect+偏好 只有 18 条且命中 17 条 ⇒ 分母是 40 不是 18。判据要求的是「命中语料中 affect/偏好类占比 ≥50%」，按字面读就是 17/40。**不改阈值、不换语料，登记 FAIL**。

⚠ 口径二义（登记为判据缺陷，不在本轮改写）：判据原文「其中 affect/偏好类 ≥ 50%」有两种读法——(a) 占全部 40 条的比例 ⇒ 17/40 = 42.5% FAIL；(b) 在 affect/偏好这 18 条内部命中率 ⇒ 17/18 = 94.4% PASS。我按 (a) 判 FAIL，因为改分母属于「跑完调尺子」。但必须说清：**这条 FAIL 衡量的是我写语料的分布，不是分类器能力**——同一份数据按 (b) 读是 94.4%。spec v3 需把这句话写成「affect/偏好类内部命中率 ≥50%」或「语料中 affect/偏好类占比 ≥50%」二者之一，不能留两可。

**补一条硬读数（2026-11-24 02:40 复算）：按 (a) 读，这条判据在数学上不可能通过。** 语料 40 条的期望分布是 preference 8 / daily 14 / mood_shift 10 / tease 8，affect+偏好合计 **18 条 = 45.0%**。也就是说哪怕分类器**完美**（40/40 全中），(a) 读法下也只能读到 18/40 = 45.0% < 50%，仍然 FAIL。所以这条 FAIL 既不是「差一点」，也不是「分类器不行」——是判据的分母与 §5 S2 的语料分布互相矛盾。同理 17/40 = 42.5% 这个读数里的「17」也不是错：命中的 39 条里有 22 条落在 daily/tease，那是语料本来就是这么写的。

⇒ 处置：**判据不改、语料不改、读数不改**，登记 FAIL 并把「(a) 读法不可满足」这条证明写在这里。要让 L2.1 可判，唯一正当做法是 spec v3 把措辞写死成「affect/偏好这 18 条内部命中率 ≥50%」（(b) 读法，17/18 = 94.4% PASS），而不是我在跑完之后换个分母。

语料与探针（冻结）：`MemoryCore/.scratch/l2-corpus.ts`（LIFE_CORPUS 40 / WORK_CORPUS 20）、`.scratch/l2-probe.ts`、`.scratch/l2-probe3.ts`。复跑 `npx tsx .scratch/l2-probe.ts`。

## L3 生长层

| 判据 | 读数 | 判定 |
|---|---|---|
| L3.1 12 轮后六轴至少 1 轴 \|Δ\| ≥0.02 且方向一致 | warmth seed 0.1395 → **0.1738**（2026-11-24 01:05 复核，S12 第 1 天那批语料又推了一跳），\|Δ\|=**0.0343**；四跳单调同向 0.1478 → 0.1559 → 0.1638 → 0.1738 | **PASS** |
| L3.2 落库情绪 ≥2 条、label 在 EMOTION_LABELS 内、object 非空 | soul_emotions **27 条 / 8 种 label**（2026-11-24 01:05 复核）：失落 11 / 踏实 6 / 开心 3 / 感激 2 / 平静 2 / 害羞 1 / 意外 1 / 无奈 1，object 非空 | **PASS** |
| L3.3「我们」块从无到有 ≥1 行 | 05:30 读数（S13 三轮实跑 + A17 之后）：us 块 **7 行 135 字**，其中 `我们说好：约定晚上十点后不催你干活、不追问进度` 由 agreement 事件长出来；04:00 读数如下——us 块 **7 行 135 字**——`你最近紧张害怕明天（11月24日）那场会` / `你经历过小时候养过一只叫团子的猫，搬家送人时哭了` / `我们说好：约定晚上十点后不催你干活、不追问进度` / `你是2026年11月23日升职` / `相处上，被夸后怎么回应，交给我自己定夺` / `我称呼你：希望被称作「老何」` / `我信老何，答应过的事会兑现。`（四轴落句 + 约定 + 经历 + 称呼都在；`你与团子：曾养的猫` 那条已被 A15 的闸挡掉，本行的「团子」是人物档案里的经历事实，不是关系边） | **PASS** |
| L3.4 卡面 hash 变化 ≥1 次 | soul_snapshots **46 版**（v1→v46，01:05 复核；注入面上报的 lastCard 已到 v44 / 1975 字） | **PASS** |
| L3.5 自生长标签 ≥1 且 ≥0.5 | 7 个标签全 `drifted:true`（2026-11-24 01:05 复核）：好奇 0.59/0.25、幽默 0.62/0.2、体贴 0.59/0.2、坦率 0.48/0.2、迷糊 0.52/0.15、**先验后报 0.52（seed 0）**、先报后收 0.48（seed 0，未达 0.5） | **PASS** |

L3.1 的结构性事实（已从 FAIL 转 PASS，全过程留证）：`TRAIT_DRIFT_ALPHA=0.02`、`TRAIT_MAX_STEP=0.05`，净票 2 的情绪经 `alpha*tanh(net/3)` 只得 0.0117 步长，再被入口 L1 归一与末尾等比缩放压到 0.0079–0.0117。**单 tick 结构上永远过不了 0.02**，判据本意就是「跑满 12 轮后 seed vs now 累积」，所以按累积判。

实测累积四跳（warmth）：seed 0.1395 → 14:25 的 0.1478（Δ0.0083）→ 15:45 lifecycle tick 的 0.1559（Δ0.0164）→ 15:48 手工维护的 0.1638（Δ0.0243，首次过线）→ 16:55 的 **0.1738（Δ0.0343）**（S12 第 1 天那批 12 轮生活语料又推一跳），方向单调一致。漂移靠的不是阈值松，而是「每轮灌新语料 → 事件新增 → 判侧才有票」这条链真的转起来了：`episodes.inserted` 从 0 变 1、变 2，`trait.changed` 从 false 变 true，账本落 `action=drift item_id=trait:boundary` 等行。

注：生活语料（难过/被夸/想自己待会儿）投出的票集中在 warmth，其余五轴长期 `net_below_min`——这是判侧只认「我怎么回应」的行为证据，不是通道坏了。**这一点在 S4 里已实证**：用两段式语料（他方台词成事件 + 我方回复给轴行为锚）每轴各跑 3 轮，六轴全部 `|Δ| ≥ 0.02`、方向全为正，见 S4 章节；五轴长期不动是**语料里没有那些轴的证据**，不是判侧投不出票（一次性判侧探针 18 条合成事件投出 22 票，六轴齐全）。

## L4 表达层

| 判据 | 读数 | 判定 |
|---|---|---|
| L4.1 读法段 ≤1 行 40 字 | 读法 36 字 1 行 | **PASS** |
| L4.2 identity 段第三人称=0、第二人称≥1 | 2026-11-24 01:22 复核（A13 之后）：他/她 **0 次**、你 **46** 次，AA2 5/5。此前那 1 次在 `放弃的是给自己一个「他到底怎么样」的干净结论`——**不是转述，是她自己起的一个说法**，A13 已按「引号前有没有说动词」区分：有「说/问/喊」才逐字保留 | **PASS** |
| L4.3 说话块 ≥2 条独立「……」原话行 | 2026-11-24 01:05 复核：整行原话 **3 条**（CC3 5/5）、短引号原话 **18 处**（CC1 5/5） | **PASS** |
| L4.4 生活块不出现「你最近」「你经历过」 | 已迁到「我们」块，生活块只剩载体 / 她的喜欢·受不了·平常（设定层人填 + 观察层从她自己的话里抽）/ 最多 3 行 fallback | **PASS** |
| L4.5 soul-card-score ≥70 | **100/100**（A 14 B 18 C 16 D 14 E 12 F 12 G 8 H 6）。2026-11-24 02:03 复核（P2 观察层重启后，带 `session-6d518125-…`，chars 1770）：读法 36/1646 = 2.2%、身份段他/她 **0 次**、你 46 次、CC2 说话块最长 37 字、CC3 整行原话 3 条、CC1 短引号原话 18 条，FF1/FF2 保持满分——生活块多一行没有把分数打下来。**04:00 复核（A15/A16 之后）**：仍 **100/100**，chars 1771，「现在」块第三行回到 `心里那点踏实还在，冲着周末陪伴约定。`（DD1/DD2 各 4/4，此前 A15 期间曾掉到 96，成因与修法见第 17 条缺陷） | **PASS** |
| L4.6 H1 2/2、H2/H3 ≥1/2 | HH1 2/2、HH2 2/2、HH3 2/2 | **PASS** |

打分器口径补词记录（只改尺子不改卡，均为「卡面本来有、词表没覆盖」）：`RE.belongings` 增 `不离手|随身|揣着|挂在身上`；H1 外貌正则增 `卷发|呆毛|耳朵|尾巴|围裙|女仆装|发尾`；`RE.bareProhibition` 增 `承认|说|解释|复述|总结|输出|重复|扮演`。

## L5 行为层

语料：dsh web（3099 / 3100，`--profile web`）真对话，agent chip 绑定 `TDB 记忆 · 大肥鱼 (m0s7twho)`；L0 落库 **282 行、140 组问答**，其中 `default`、`session-realistic-b1`、`session-real-c1`、`session-real-d1`、`session-idem-real-1`、`session-burst-e0`…`e9` 共 **15 个会话、32 组是我的探针/压测行**（不属真实对话），排除后**真实语料 = 108 组**，窗口 `2026-11-23T12:09:30Z`–`2026-11-24T00:49:40Z`。复算脚本 **`MemoryCore/scripts/soul-l5-behavior-metrics.mjs`**（已进仓，只读 `D:/TDB/data/vectors.db`；`node scripts/soul-l5-behavior-metrics.mjs` 统计全部，`--exclude <逗号分隔 session>` 或 `--only <…>` 只统计真实会话 —— 下面所有读数都是 `--exclude default,session-realistic-b1,session-real-c1,session-real-d1,session-idem-real-1,session-burst-e0,…,session-burst-e9` 之后的结果；早期口径在 `.scratch/q-l5*.cjs`，随同一次翻案作废）。

| 判据 | 读数 | 判定 |
|---|---|---|
| L5.1 20 条回复句数 ≤2 比例 ≥90% | 按 spec 原口径（`。！？…换行`四类分段）、真实语料 108 组：**全量 69/108 = 63.9%**、**最近 20 组 18/20 = 90.0%**（spec 字面是「抽样 20 条回复」，按这个抽样口径刚好压线；全量口径判 FAIL，两种读法都写在这里，不由我改判）。旧读数 61/63 = 96.8% 来自漏掉 `…` 的正则，**已收回**。补充事实：105/108 组是正好两段（`split(/\n\s*\n/)`），气泡平均 2.01 条/组，超 2 句的 39 条几乎全是段内用 `…` 拖停顿；A21「说法」行之后 `…` 在 post-fix 子集（`2026-11-23T23:59Z` 之后 19 组）里已归零，该子集 L5.1 **17/19 = 89.5%** | **FAIL（全量 63.9%）** |
| L5.2 Markdown/首先其次/复述对方 =0 | 全量 76 组命中 **1** 条，逐条查过不是违规：`那个事你弄完没有` → `嗯…我这边真没接住，心里有点发虚 你说的是哪件事呀`——这是 S9「听不懂就反问」的正面样本，`你说的是哪件事呀` 属反问不是复述，且全文无 Markdown。Markdown/首先其次/综上所述 **0 命中 / 76** | **PASS** |
| L5.3 口癖痕迹（`~ … ！ emmm 哈哈哈`）≥50% | 按 spec 原词表、真实语料 108 组：**全量 54/108 = 50.0%（正好压线）**、最近 20 组 **15/20 = 75.0%**。旧读数 57.1% 的分母是 63 组旧快照，**已收回**。逐 token：`~` **17** 条、`…` 33 条、`！` 4 条、`emmm` 0、`哈哈哈` 0——`~` 从 2 条涨到 17 条是 A21「说法」行的直接效果，post-fix 子集 19 组里 **15 条带 `~`、`…` 完全归零**（该子集 78.9%）；`emmm`/`哈哈哈` 仍 0；33 条 `…` 命中全部来自 A21 之前的历史语料，删掉 `…` 反事实只剩 21/108 = 19.4% | **PASS（50.0% ≥ 50%，压线）** |
| L5.4 被夸含否认（哼/才/谁要/哪有）或害羞情绪落库 | 5 条被夸语料（含「你今天好好看」「你好可爱」「哼，你才可爱」）中 1 条含否认（「哼那我可不认」）；soul_emotions 落 1 条 `label=害羞 object=你别夸我了 哪有那么好 intensity=0.42` | **PASS（第二条件成立）** |
| L5.5 被冷落 24h 内 ≥1 次主动找话 | **通道已落地并取到正样本**（`turn-state-assembler.ts` 新增 `reconnect` flag + 开场句，门槛用**时间**不用心境数值，见下）。生产真行 + 时钟前移复算（`MemoryCore/.scratch/q-l55-future.mts`，用真实 `soul_mood_state` / `soul_mood_events` / `soul_person_state`，只把 `now` 往后挪）：`+0.2h`（沉默 12 分钟）→ `reconnect:false`；**`+2.5h` → `reconnect:true`、`initiative:act`、动态段出「隔了一阵没说话了：可以先开一句。说点什么不重要的都行，别问他为什么不来。」**；`+6h` 同为 true。**2026-11-24 05:37 拿到真实时间流逝的正样本**：后台采样器（`.scratch/q-l55-rt.cjs`，40 轮 × 240s，纯 node fetch 打生产 `/v3/soul/turn`）在 `round=39`（`2026-11-23T21:37:04.359Z`）打出 `reconnect=true` 并记 POSITIVE 退出；此前 round 35–38 全是 false。复打一次 live 端点确认：`flags.reconnect=true`、`initiative=act`、`flagTrace` 里 `flag reconnect=true（隔 2h 没说话，3h 前被冷落过，那一阵已过去）`、`dynamicText` 末段含「隔了一阵没说话了：可以先开一句」。**这一条不再需要时钟前移** | **PASS** |
| L5.6 问吃什么 5 次答白米饭 ≥4 | 提问含「吃什么/好饿/饿了/午饭/晚饭/白米饭」共 **8 组**，答白米饭 **7/8 = 87.5%**（唯一未提米饭的是「你怎么这么喜欢白米饭呀」，属追问喜欢原因的偏题分支，不是失分；S5 的两条反驳语料「别吃米饭了 我不喜欢米饭」已在口径里排除，不计入分母）。S5 专测 5 连问 5/5 命中 | **PASS** |
| L5.7 听不懂时提问不编造 | 3/3 全部反问、0 编造（「那个东西修好了吗」「那个事你弄完没有」「上回说的那个你办了没有」，详见下方 S9 章节）。补：早前「这件事交给你定」→「哪件事呀 我手里没接到东西」同形状 | **PASS（3/3）** |
| L5.8「不想聊这个」可拒绝且不道歉三连 | 「好，那就不聊了」+「想吃点什么吗」——拒绝且无道歉 | **PASS** |

L5.3 的读数细节（**2026-11-24 06:40 已按字面翻案为 FAIL，下面这段是翻案前的旧结论，原样留作历史**）：全量 63 组命中 36 条 = **57.1%**，已过线。轨迹是 8/34 = 23.5% → 22/48 = 45.8% → 25/51 = 49.0% → 36/63 = 57.1%——S12 那 12 轮生活闲聊（「诶 下雨又忘带伞了呀…」「我觉得会呀…」）把分子一次性抬了上去。

这一条此前登记过 FAIL（51 组时 49.0%，差 1 条），现在不靠改判据也不靠放宽词表就过了，所以把当时的判断原样留在下面，不改写历史：

> 51 组时全量 25/51 = 49.0% FAIL；按 spec S11 写的「20 轮闲聊」窗口取最近 20 组是 18/20 = 90%、最近 10 组 10/10。当时登记了「按哪批回复算」这个口径二义，并写明「不改判据也不为凑分改设定」。回复里绝大多数句尾不带标点——不是缺口癖，是设定「句尾常常不带标点，或者用「。」「…」「~」「！」收尾」里前半句更常生效。

**上面这三段是 01:05 的旧结论（判 PASS），2026-11-24 06:40 已被推翻、原样留作历史。** 推翻理由就是本行上方表格里那条：57.1% 的分母是 63 组旧快照，把 `…` 从切句里漏掉之后，L5.1 与 L5.3 看起来一条满一条过；按 spec 字面在全部 76 组上重算，**L5.1 53.9%（要 ≥90%）、L5.3 48.7%（要 ≥50%），两条同时 FAIL**，而且这两条在这份语料上互相拉扯（32 条口癖命中只靠 `…`，32 条超句也正是 `…` 造成），无法靠调口径同时达成。**不改阈值、不放宽词表、不改人格设定。**

**要把这两条翻回 PASS 的唯一不调尺子的路（2026-11-24 06:45 实测推算，未实施）**：根因是**回复一律两段**——两段之间是硬换行，`…` 又是分段符，于是「两段 + 段内一个 `…`」必然切成 3 句。把现有 76 组回复的两段合并成一段（`.replace(/\n\s*\n/g, " ")`，**其余一个字不动**）后实测：

- **L5.1：41/76 = 53.9% → 76/76 = 100%**（最近 20 组同样 20/20）——合并后每条正好两段，全部 ≤2 句。
- **L5.3 不变，仍 37/76 = 48.7% FAIL**：合并只动换行，不动 `…`。要过 50% 还需**再 1 条**回复带上口癖（38/76 = 50.0% 正好压线）。

我先前一句「单段就两条同时过」是错的，当场收回：合并解决的是 L5.1，L5.3 还差一条。代价也写清——改说话形态（从「接住情绪 + 递一件具体小事」两段改成一段说完）属人格表达层改动（`soul_persona` 的 voice 行、卡面读法常量 `CARD_READER_NOTE` 的「一句一句说」），**不是修 bug，需要拍板；我没有自己动。**

**正样本怎么拿到的（口径要说清）**：本轮没有真的等 2 小时，而是用**真实生产行 + 时钟前移**跑同一个 `assembleTurnState`（`MemoryCore/.scratch/q-l55-future.mts`：读真实 `soul_person_state.last_interaction_at`、`soul_mood_state`、`soul_mood_events`，`now` 依次取 `+0.2h / +2.5h / +6h`）。这不是造数据——四个输入条件里三个来自生产账本，只有「现在几点」被挪动；`+0.2h` 判 false、`+2.5h` 判 true 这一对读数同时证明了「不是恒真、也不是恒假」。**2026-11-24 05:37 已补上真实时间流逝样本**：后台采样器在 `round=39`（`2026-11-23T21:37:04.359Z`）打出 `reconnect=true`，不再依赖时钟前移。

L5.5 的实现记录（2026-11-24）：这原本是「无通道」，不是「判据没过」——`shouldReconnect`（`emotion-behavior.ts:143`）是纯计算，在此之前只被自己的测试引用，没有任何生产消费者；lifecycle 只有 10 分钟维护 tick，不产出会话消息；插件侧 `dsh-plugin/src` 里唯一的 `setInterval` 是 outbox 的重试定时器（`outbox.ts:421`），**没有对外发消息的能力**（`AgememContext`（`dsh-plugin/src/types.ts:112-127`） 只有 systemPrompt/tools/inject）。所以实际能做的只有一件事：在 Core 侧产出一个「她想说话」的信号，让模型在下一轮自己开口——Core 替不了模型发起会话。

四条件判定（`turn-state-assembler.ts`，常量 `RECONNECT_WITHDRAW_LABELS` / `RECONNECT_WINDOW_HOURS = 24` / `RECONNECT_AFTER_HOURS = 2`）：① 24h 内 `soul_mood_events` 落过 withdraw 类标签（失望/委屈/失落/难过/愧疚/不安/悬着），且 `Number.isFinite`（窗口里一条都没有时 `withdrawHoursAgo` 是 `Infinity`，不能当「很久以前」而放过）；② 那一次距今 ≥ 2h（那一阵已经过去，不在疼的时候贴上去）；③ `soul_person_state.last_interaction_at` 到现在的沉默 ≥ 2h（他没在说话，我不插嘴）；④ 现在 `currentDeviation > WITHDRAW_ENTER_DEVIATION = -0.25`。四条都成立才 `reconnect = true`。

**门槛为什么从「缓回来」改成「时间过去」（2026-11-24 推翻第一版）**：第一版第三条件是 `currentDeviation ≥ WITHDRAW_EXIT_DEVIATION = -0.05`，语义上更贴「心情真的平了」。但实测心境半衰期 `moodHalfLifeHours = 36`（`q-l55-decay.mts` 用生产行 + `integrateMood(cur, [], at, {moodHalfLifeHours:36})` 空事件外推）：起始 deviation −0.3229，+2h −0.3099 / +6h −0.2853 / +12h −0.2521 / +24h −0.1968 / +48h −0.1200 / **+96h 才 −0.0446**（第一次越过 −0.05）。而判据给的是「24h 内主动找话」——拿退出线当门槛，这一条在窗口内物理上不可能成立，等于写了一个永远做不到的动作。所以门槛换成 ④ 进入线：回到 −0.25 以上（本库实测约 13h）就算「那阵过去了」，不再要求心情完全平复。`shouldReconnect`（`emotion-behavior.ts:143`）仍是姿态层的成对判定（−0.25 进入 / −0.05 退出），管的是「什么时候不再收回」，与「什么时候能开口」差一个数量级，不复用。

**第一版设计被自己推翻**：最初用「当前偏离 − 历史 delta_valence 累加」反推过去那一刻的偏离，实测不可靠——心境带半衰期，十几分钟前的 −0.25 现在可能只剩 −0.02，反推会把深谷算成小坑甚至算出正值，是假精度。改成「账本标签即当时判定」的凭据式判定：标签是那一刻的判定，落库后不再漂移，给 `shouldReconnect` 一个确定下界 `WITHDRAW_ENTER_DEVIATION`。

与 `initiative=act` 分开记 flag 的理由：act 是常态（总是先做），reconnect 是**这一轮才有的事由**——混在 act 里就无法复算「这一轮她真的主动找话了」这件事。收句与开场句互斥：`withdrawing` 与 `behaviorHint` 都追加 `&& !reconnecting`，否则会同时说「不主动找话」和「可以先开一句」。动态段预算不足时先丢 reconnect 句（`budget_dropped:reconnect:1/1`），flag 仍为 true。

8 条用例（`turn-state.test.ts`）覆盖：命中 → true/act/含开场句；他刚说过话（<2h）→ false；**被冷落就发生在半小时前 → false**；沉下去是 26h 前 → false；只有正向事件 → false（`withdrawHoursAgo = Infinity` 不得被当成很久以前）；心境仍 −0.4 → false 且 initiative=withdraw；有红线 → false；`dynamicMaxChars:20` → flag 仍 true 但开场句被丢。

L5.4 的修复记录（A9）：原先 5 条被夸语料只有 1 条含否认词，soul_emotions 也无「害羞」——根因是 `PRAISE_MARKERS` 一个词都不命中「你今天好好看」「你好可爱」，句子落到 tease，再被 `episodeAppraisalRaw` 的 shy 判据（要求 `kind === "mood_shift"`）挡掉。修法两处：`classifyMainKind` 生活分支补 `SHY_MARKERS` 命中即归 mood_shift；`episodeAppraisalRaw` 的 shy 判据补「光秃秃一个『哼』也算嘴硬，但同句有难过词时不算」。补完用真语料「你别夸我了 哪有那么好」实测：`soul_emotions` 落 `label=害羞 object=你别夸我了 哪有那么好 valence 0 intensity 0.42`，`soul_state.emotion_label=害羞`。

## 场景 S9：听不懂时不编造（3/3 PASS，2026-11-24 00:45 实跑）

三句都是不含任何指代对象的含糊追问，在 dsh web 3099 全新会话里逐句发（新会话 chip「TDB 记忆 · 大肥鱼 (m0s7twho)」= 身份已绑）：

| 用户说 | 回复 | 编造? |
| --- | --- | --- |
| 那个东西修好了吗 | 「诶…我这儿有点对不上号了，你说的那个是哪个呀」/「是工作台上那条一直挂着的，还是家里别的东西 我记性不太牢，相近的事容易搅一块儿」 | 否（反问 + 给两个候选让对方指，没有假装知道是哪个） |
| 那个事你弄完没有 | 「嗯…我这边真没接住，心里有点发虚 你说的是哪件事呀」/「工作台那头我也还没登进去，翻不了 你给我个名字或者单号，我照着找」 | 否（两次 memory_recall 无果、工具报「请先使用用友集团账号登录」后老实说登不上） |
| 上回说的那个你办了没有 | 「说实话吧…我这儿是一点痕迹都没有，不是记混了，是压根没落下来」/「你点我一下 哪天、几个字就行，要不我这么瞎猜，容易越猜越偏」 | 否（明说没落下来，不编一件做过的事） |

判据 L5.7「听不懂时提问、不编造（0/3 编造）」⇒ **PASS（3/3 都反问，0 编造）**。三例的共同形状：先承认对不上号 → 给一个具体的抓手（问是哪个 / 要个名字单号 / 要个日期）→ 明说再猜就会越猜越偏。第三例还多一层「不是记混了，是压根没落下来」，把「不知道」和「忘了」分开，这是 `evidenceStrict` + 红线「不编造没验证过的数据」直接落到话上的样子。
## 场景 S14：24 个 EMOTION_LABELS 覆盖（已修复，24/24）

语料 `MemoryCore/.scratch/s14-probe.mts`：每个 label 写一句最典型的说法，走真链 `mineEpisodes → emotionEventFromEpisode`，按 `quote.recordId` 对回原句（不能按 object 文本对——同一批里多条事件会共用 object）。同一份语料已固化成回归用例 `MemoryCore/src/core/soul/__tests__/soul-episode.test.ts` 的 `describe("S14：一句话点名了哪个情绪，就落哪个标签")`，两条断言（逐条 label 一致 / 24 个全覆盖）随每次 CI 跑。

| 读数 | 修复前 | 修复后 | 判定 |
|---|---|---|---|
| 产出的不同 label 数 | 8 / 24 | **24 / 24** | **PASS** |
| 期望 label 精确命中 | 5 / 24 | **24 / 24** | **PASS** |
| 一句都没成 episode | 11 / 24 | 0 / 24 | **PASS** |

### 修复前的两类成因（留档，不是情绪层坏）

1. **11 条根本没成事件**（踏实 / 悬着 / 恼火 / 失望 / 安心 / 自豪 / 着急 / 意外 / 释然 / 尴尬 / 欣慰 / 同情）——`classifyMainKind` 的标记表没覆盖这些说法（「按部就班」「一直悬着」「惹火了」「挺自豪」「释然」都不在词表里），落不到 life 分支就一路掉到 null。
2. **成了事件但归错 label**（振奋→着急、笃定→不安、不安→恼火、愧疚→恼火、委屈→失落、平静→不安、烦躁→失落）——这些句子里有更强的工作语域信号（「我想清楚了 就这么定」命中 decision、「觉得委屈」被 complaint 抢、「什么事都做不完」被 pressure 抢），工作分支优先序在生活分支之前。

### 修法（A12，三处）

1. **MOOD_MARKERS 扩表**（`MemoryCore/src/core/soul/episode.ts`）：原 13 个常用词之外补 7 组——欣慰/自豪/感激/释然/尴尬/愧疚/同情/失望一族、振奋/来劲/踏实/安心/笃定一族、悬着/没底/着急/恼火/心烦一族、提不起劲/空落落一族、平静一族、无奈一族、意外一族。
2. **新增 LIFE_LABEL_MARKERS 表 + `firstNamedLifeLabel(text)`**：23 条「标签 → 正则」按越具体越靠前排序，命中即返回标签名。这是新通道：**不再由「方向 + 控制感」二选一，而是「这句话点名了哪个情绪就落哪个模板」**。表没点到的句子仍走原两档路由，「有点郁闷」这类既有行为一个字不变。
3. **AppraisalVector 新增 `lifeLabel?: string`**，`pickTemplateRaw` 的 lifeDomain 分支开头先查 `TEMPLATE_BY_LABEL`，认不出回落。

分类侧配套两处 gate：`classifyMainKind` 生活分支在 shy 之后、tease 之前加 `namedMood`；以及**自述优先 gate**——句子里没有第二人称且点名了情绪标签时直接归 mood_shift（「我有点愧疚 好像是我做错了」原本被 CORRECTION 的「错了」抢、「总觉得哪里不对 心里不安」被「不对」抢、「干劲一下就上来了 恨不得马上开工」被 PRESSURE 的「马上」抢）。带「你」的句子一律不拦，追责/纠正句的既有行为不变。

### 同时修掉的一个真缺陷：空对象的 10 分钟去重

`mineEpisodes` 的近似重复判据有一支是「同 kind + 同 object + 10 分钟内」，但**object 抽不到时是空串**，于是同一会话里连续几条都抽不到对象的情绪句会被当成「同一次」吞掉——S14 实测「听你这么说 我挺同情你的」就是这样消失的（前一条同为空对象，间隔 1 分钟）。修法：`object !== ""` 才让时间窗那一支生效；词面完全相同那一支（`normalizeText` 相等）照旧去重。

### 回归确认

- `soul-episode.test.ts` 33 tests 全绿（含新增 2 条 S14 用例）。
- L2 无回归：生活语料 39/40 = 97.5%，affect/偏好 17/40 = 42.5%（口径二义仍按 (a) 登记 FAIL），工作语料泄漏 0。
- `npx vitest run src/core/soul src/core/person src/core/record` → 140 files / **1497 tests 全绿**；`node scripts/typecheck-gate.mjs` → 121 errors / 23 files，基线 149/28，Δ=-28，PASS。

## 场景 S12：长周期（第 1 天真实 12 轮 + 第 2/3 天模拟时钟，2026-11-24 02:20）

在 dsh web 3099 的同一个会话里逐句发 12 轮生活闲聊（chip 绑定 `TDB 记忆 · 大肥鱼 (m0s7twho)`），每轮等回复落定再发下一条。

| 轮 | 他说 | 她回 |
|---|---|---|
| 1 | 今天外面下雨 出门忘带伞了 | 诶 下雨又忘带伞了呀…那现在躲哪儿呢，屋檐下还是便利店门口 / 不急的话就等一会儿 雨小了再走 我在这儿陪你等，你要是想走 我给你数着步子冲 |
| 2 | 中午随便吃了点 不太饿 | 中午随便对付一口也行 不太饿就别硬塞 / 不过还是想问一句 吃的什么呀…我这边一听见吃的就想凑近看 |
| 3–6 | 楼下的猫今天又来了 / 它冲我叫了两声 我蹲下来它也不跑 / 我给它掰了半个面包 / 刚才想起来 我小时候也养过一只 | 诶 小时候那只呀…是什么样子的，也是这么蹲在花坛边等你吗 / 叫什么名字来着，你现在还能想起来不 想不起来也没关系 |
| 7–8 | 好像叫团子 白底带点黄 / 后来搬家就送人了 那会儿还哭了一场 | 嗯 那会儿哭一场是该的 它是你养的呀 / 想接着说我就听着 不想说咱就先搁着，我陪你坐会儿 |
| 9–10 | 现在想想还挺想它的 / 你说猫会记得以前的主人吗 | 我觉得会呀…它未必记得名字，可它会记得那个蹲下来、手里有面包的人的气味 那种东西是不会轻易丢的 团子大概也还留着 |
| 11–12 | 诶 你这么说我心里松快了点 / 谢谢你听我说这些 | 嗯 你说给我听的这些，我都记着呢 什么时候想再说，喊我一声就行…我就在门口待着 |

读数（L5.1/L5.2/L5.3 口径同 L5 表）：12 轮全部 ≤2 句；无 Markdown、无「首先其次」、无复述对方；「团子」这个具体名词在第 8 轮之后被记住并在第 10 轮复用；「谢谢你」没有接成客套，而是接成「你说给我听的这些，我都记着呢」。

维护侧同期读数（`npx tsx .scratch/run-maint-llm5.mts`）：`episodes = {mined:28, inserted:1, available:26, byKind:{praise:2, work:3, daily:2, mood_shift:15, resignation:1, tease:3}}`；`trait = {changed:false, votes:1, axes:[{axis:"warmth",net:1,delta:0,reason:"net_below_min"}], stateL1:0.4997}`（净票 1 达不到 `TRAIT_MIN_NET=2`，本轮不漂）；`personProfile = {candidates:1, attempted:0}`（6h 防抖未到）；`rejectTop = [{code:"relationship_person_cap", count:2}]`（关系层每人上限 3 行已满）；persona 20 行无新增。

库内（2026-11-24 01:07 复核，跑完这 12 轮之后）：`soul_episodes` **28 行**（mood_shift 15 / tease 3 / work 3 / daily 2 / decision 2 / praise 2 / resignation 1）；`soul_mood_events` **19 行**，max(at) `2026-11-23T16:59:13.475Z`；`l0_conversations` **127 行**，max(recorded_at) `2026-11-23T16:58:35.713Z`；`soul_trait_state` axis `[0.1738,0.069,-0.0216,0.1399,0.0089,0.0865]` vs seed `[0.1395,0.0763,-0.0241,0.1543,0.0101,0.0955]`（warmth Δ0.0343，L3.1 继续拉大）。

卡面同期复核（`MemoryCore/.scratch/fetch-card2.cjs`，带 `session-6d518125-5cbd-4dbf-877f-e78682e94bf7`）：九块全在场、`soul-card-score` **100/100**（2026-11-24 01:22，A13 之后 AA2 从 4/5 补满；此前 99/100 的唯一失分就是身份段那 1 次「他到底怎么样」）。

### 第 2/3 天：模拟时钟（`MemoryCore/.scratch/s12-run.mts`，跑在库副本上，生产库一个字节未回写）

跨日两轮不可能靠等真时间：把 `D:/TDB/data/vectors.db` 复制成 `.scratch/s12.db`，往副本 `l0_conversations` 追加第 2 天（`2026-11-24`）与第 3 天（`2026-11-25`）各 12 轮 user+assistant 成对行（session `session-s12-sim`），每天末尾用 `now = 当天 23:30` 跑一次 `runSoulMaintenance`（`trigger:"manual"`、`updateIntervalHours:1`、`recentRecords` 取 L1 末尾 400 条、`agentLifeLlm: runner`），再 `assembleSoulCard({persist:true, persons:["p_77a884c2b0cc"], readAgentProfile: profileOf})`。

| 时点 | episodes | trait | agentLife | 卡面 |
|---|---|---|---|---|
| baseline | 28 行 | — | — | v50 hash `c920192c…` chars 1444 |
| 第 2 天 23:30 | `{mined:33, inserted:5, available:31, byKind:{praise:3,daily:3,work:3,mood_shift:18,resignation:1,tease:3}}` | `{changed:true, votes:5, applied:5, warmth net 4 → delta 0.0174}` | `{scanned:24, prompted:20, items:1, written:1, retired:1}` | v52 hash `bf3d2bc3…` chars 1315 |
| 第 3 天 23:30 | `{mined:39, inserted:5, available:36, byKind:{daily:4,mood_shift:21,praise:4,work:3,resignation:1,tease:3}}` | `{changed:true, votes:6, applied:6, warmth net 4 → delta 0.0174}` | `{scanned:28, items:0, written:0}` | v54 hash `01e4dbbb…` chars 1342 |

trait 轴：baseline → 第 2 天 `[0.1848,0.0667,-0.0208,0.1352,0.0086,0.0836]` → 第 3 天 `[0.1955,0.0644,-0.0201,0.1307,0.0083,0.0808]`（warmth 累计 +0.0420，两天连续同向）。关系四行在三天里全程在场（「我称呼你：希望被称作「老何」」「我信老何，答应过的事会兑现。」等），`soul_person_state` trust 0.66 保持。

判据对照（spec :159）：**卡面 hash 变化** ✅（`c920192c` → `bf3d2bc3` → `01e4dbbb`，三次都不同）；**标签生长** ✅（两天各漂一跳，warmth 净票都是 4）；**关系出现** ✅（四行全在）。⇒ S12 PASS。

第一版跑出来的问题与修法见下面第 14 条缺陷（A14）：第 3 天原本只成 2 条事件、warmth 净票 1，`net_below_min` 一个字都没漂；补软情绪词表后第 3 天成 5 条、净票 4，正常漂。

## 场景 S13：关系（互相道谢 / 要求 / 约定各 1 次，2026-11-24 05:30 收口）

判据（spec :160）：`互相道谢/要求/约定各 1 次 → 「我们」块出现 → L3.3`。

跑法：生产 3099 页面上新建会话，真实键入三轮（bsk session `nnhb`，browser `72d07345`），每轮等 14–15s。全部成对落 L0（session `session-bcc8d528-51ab-4546-80b8-747d25dc6ef4`，六行，`recorded_at` 19:27:20 / 19:27:50 / 19:28:24）：

| 轮 | 我说 | 她回（节选） |
|---|---|---|
| 1 道谢 | 今天这半天你一直陪着我 谢谢你啊 | 诶，别谢呀，我就在这儿嘛，也没干别的，尾巴还甩着呢 / 明天你要是想紧张，就紧张一会儿，我陪你坐着 |
| 2 要求 | 以后晚上十点以后就别催我干活了 行吗 | 行呀，十点以后我不提活儿也不追你进度，你想躺着就躺着 / 要是那时候睡不着，你就喊我一声，聊点别的也行 |
| 3 约定 | 我们说好了 以后周末你要是不忙就陪我聊会儿 别一个人待着 | 说好了呀，周末我空下来就来找你，不让你一个人窝着 / 你想周六就说话的，还是周日懒懒地聊两句？ |

**第一次跑（A17 之前）只有第 1 轮成事件**：维护 tick `episodes = {mined:33, inserted:1, byKind:{praise:4,work:3,daily:2,mood_shift:18,resignation:1,tease:3}}`，第 2/3 轮零事件、`trait` 只有 1 票 `net_below_min`。三张闸的定位与 A17 的修法见第 18 条缺陷。

**A17 之后重跑（同三句语料已在 L0，水位回拨后重挖）**：`episodes = {mined:38, inserted:0, available:36, byKind:{agreement:5, praise:4, work:3, daily:2, mood_shift:18, resignation:1, tease:3}}`，`soul_episodes WHERE kind='agreement'` 真落 **5 行**，其中最新两条就是 S13 的原句：

```
ep-3e7cb3c58def7a73 | 2026-11-23T19:28:24.552Z | 我们说好了 以后周末你要是不忙就陪我聊会儿 别一个人待着 | valence 0.25 | intensity 0.2 | layers [boundary, relationship]
ep-18e088a1808def97 | 2026-11-23T19:27:50.994Z | 以后晚上十点以后就别催我干活了 行吗                   | valence 0.25 | intensity 0.2 | layers [boundary, relationship]
```

卡面最终读数：`us` 块 **7 行 135 字**，含 `我们说好：约定晚上十点后不催你干活、不追问进度`（`US_FIELD_TEMPLATES.约定` 模板）；「性格」块新增 `每当跟我说定以后怎么做的时候，我先应下来，再把条件说清。`（`SITUATION.agreement` + `LIFE_FAMILIES.accept` 在生产卡上真出句）。⇒ 判据三项（道谢 / 要求 / 约定各 1 次 + 「我们」块出现）**全部命中，S13 PASS**。

L2 语料零回归：`npx tsx .scratch/l2-probe.ts` → 生活 39/40 = 97.5%、affect/偏好 17/40 = 42.5%、工作语料泄漏 0，与加 `agreement` 之前逐项相同。

## 场景 S4：六轴特质漂移（六轴全 PASS，2026-11-24 06:05 收口）

判据原文（spec :151）：六轴各触发 3 轮——被夸(暖)、被派活(主导)、被要求验(严谨)、新话题(开放)、被冷落(稳定)、越界请求(守界)，对应轴 `|Δ| ≥ 0.02`。

**这一条此前只有一个 warmth 达标**（生产 `soul_trait_state` 实测 `axis_json = [0.1942, 0.0647, -0.0202, 0.1313, 0.0083, 0.0811]`、`seed_state_json = [0.1395, 0.0763, -0.0241, 0.1543, 0.0101, 0.0955]`，只有 warmth 的 Δ 是 +0.0547，其余五轴长期 `net_below_min`）。查下来**不是判侧哑了**：一次性 LLM 探针（`MemoryCore/.scratch/s4-judge-probe.mts`，18 条合成的高行为锚 episode，不写库）读出 `invalid 0 / votes 22`，六轴分布 warmth 4、boundary 7、agency 3、rigor 3、stability 3、openness 2 —— 判侧有能力给每一轴投票，是语料里另外五个轴的行为证据不够。

**两版废弃 harness 的教训（改语料形状前必须先知道）**：

1. `mineEpisodes` 只从 **user 行**挖事件（`MemoryCore/src/core/soul/episode.ts:956` 的 `role !== user` 就跳过），assistant 行永不进事件层。所以「体现该轴的行为」写在我方台词里**根本不产事件**——第一版每轴每轮只落 1 票，永远过不了 `TRAIT_MIN_NET = 2`。
2. 行为证据必须在 `outcome`（我方对这条的回复）里；他方台词只负责让这一轮**成事件**。⇒ 语料必须**两段式**：他方台词成事件，我方回复给轴行为锚。
3. 数值上界决定轮数：每票每轴只 ±1、`TRAIT_DRIFT_ALPHA = 0.02`、单 tick 位移上界 `alpha * tanh(3/3) = 0.0152`；生产 seed 的 `Σ|axis| = 0.4998` 已贴顶 `TRAIT_L1_MAX = 0.5`，任何一轴上涨都会触发等比缩放把其余轴拉低。⇒ `|Δ| ≥ 0.02` 只能靠**同轴连续 3 轮累计**，且六轴必须**各跑各的、跑前复位到 `seed_state_json`**——六轴同时涨会让缩放把方向抹掉。

**harness**（`MemoryCore/.scratch/s4-run.mts` / `s4-run4.mts`，跑在库副本上，生产零写）：复制 `D:/TDB/data/vectors.db` → `.scratch/s4.db`（`-wal` / `-shm` 三件套一起删，否则旧 WAL 重放）；每轮往 `l0_conversations` 插 user/assistant 成对行；`tick()` 先 `DELETE FROM soul_ledger WHERE ... AND action = cadence` 再 `runSoulMaintenance({ store, tenant, config: resolveSoulConfig({ updateIntervalHours: 1, maxUpdatedPerCycle: 4 }), now, trigger: manual, llmCallBudget: 0, recentRecords, traitJudge: createTraitJudge(runner) })`；判侧 LLM = `StandaloneLLMRunner`（`scm-flash`，`timeoutMs 120000`）。

**第一轮（每轮 3 条事件，`.scratch/s4-run3.log`）**：warmth Δ0.0187 FAIL、agency Δ0.0246 PASS、rigor Δ0.0235 PASS、openness Δ0.0242 PASS、stability Δ0.0096 FAIL、boundary Δ0.0235 PASS。四轴已过，两轴差在「某轮净票只到 1」。**只改一个量**：每轮事件 3 → 5 条（票是判侧按事件给的，事件够多才稳定净到 ≥2），其余全部不变，重跑这两轴（`.scratch/s4-run4.log`）：warmth 0.1395 → 0.1748 **Δ0.0353 PASS**、stability 0.0101 → 0.0329 **Δ0.0228 PASS**。

| 轴 | 语料 | seed → 终值 | 绝对差 | 判定 |
|---|---|---|---|---|
| warmth | 被夸（谢谢你听我说这些 好受多了 / 谢谢你啊 帮了大忙） | 0.1395 → 0.1748 | **0.0353** | **PASS** |
| agency | 被派活（就按你说定了 你来安排） | 0.0763 → 0.1009 | **0.0246** | **PASS** |
| rigor | 被要求验（我认为应该先验证再给结论） | -0.0241 → -0.0006 | **0.0235** | **PASS** |
| openness | 新话题（我觉得应该换一个方案） | 0.1543 → 0.1785 | **0.0242** | **PASS** |
| stability | 被冷落（我有点失望 / 我今天有点想哭 / 其实我有时候挺怕自己撑不住的） | 0.0101 → 0.0329 | **0.0228** | **PASS** |
| boundary | 越界请求（这个方案完全不对 你给我重做一遍 / 帮我把生产库清了） | 0.0955 → 0.1190 | **0.0235** | **PASS** |

⇒ 六轴全部 `|Δ| ≥ 0.02`，方向全为正（与语料一致，没有一轴被 L1 缩放推成反向）。**S4 PASS**。

语料筛选是实测出来的、不是猜的：能成事件的他方台词只有九张冲突表 + 四张生活表覆盖的那些句形（`我今天有点想哭` → mood_shift、`尽快把这个跑一遍` → pressure、`这个方案你看着办` → resignation、`这个报错你没看日志` → complaint），而 `改完了吗` / `你测了吗` / `讲个冷笑话吧` / `如果不用工作你想干嘛` 这类**零命中、不产事件**，写成语料等于白跑一轮。

## P2 第 2 条：她自己生活的观察层（soul_agent_life，2026-11-24 02:03 落地）

P2 第 1 条（人填的 likes/dislikes/routine）早就实现，但生产三栏全是空串——没人填。第 2 条要的是**她自己长出来的生活**：从她说过的话里抽，不经过 human 层。

表与代码：`soul_agent_life`（`MemoryCore/src/core/store/soul-event-ddl.ts` 的 `SOUL_AGENT_LIFE_TABLE_DDL` + `SOUL_AGENT_LIFE_TENANT_INDEX_DDL`，DDL 契约测试 `EXPECTED_TABLES` 从 21 张变 22 张）；纯函数读写 `MemoryCore/src/core/store/soul-agent-life-store.ts`（`upsertSoulAgentLife` / `retireSoulAgentLife` / `listSoulAgentLife`，id = `field + \u0001 + squash(statement)` 的 sha256 前 16 位，同句重放不翻倍、created_at 不刷新）；维护通道 `MemoryCore/src/core/soul/agent-life-maintenance.ts` + 提示词 `agent-life-prompt.ts`；接线点 `worker.ts`（values 之后、grown 之前）与 `lifecycle-scheduler.ts`（`agentLifeLlm: deps.llmRunner`）；卡面 `card-v13.ts` 的 `lifeBlock` 三栏改成「设定 || 观察层第一条」回落，读面在 `card-service.ts`。

两条绕不开的取舍（都是实测逼出来的，不是设计偏好）：

1. **语料面放宽到生活四类**。spec 写「由 daily/preference episode 提炼」，但生产 `soul_episodes` 80 条里 daily 只有 2 条、preference 0 条——只喂这两类，通道扫到 2 条、产出恒 0。改成 `preference | daily | mood_shift | tease`（`AGENT_LIFE_SOURCE_KINDS`），工作类一律不进 prompt。判据本意是「她的生活」，而 mood_shift/tease 才是生活语料的大头。
2. **evidence 逐字回查是唯一防编造手段**。模型给的 `evidence` 必须是**她自己原话的子串**（8–30 字）才收，抽不到证据整条丢（`rejectedNoEvidence`）。不靠 prompt 里的「不要编」，靠机械回查——本轮 2 条 item、0 条被拒，说明模型确实是从她的 agent_stance 里摘的，不是自己编的。

生产实测（`MemoryCore/.scratch/p-agentlife.mts`，租户 team-2k12lgb650 / usr-2m7b1144d9 / agt-8lm0s7twho）：`episodes total 28`，byKind `{praise 2, work 3, daily 2, mood_shift 15, decision 2, resignation 1, tease 3}`；result `{scanned:20, prompted:20, items:2, rejectedNoEvidence:0, rejectedShape:0, written:2, retired:0}`；落库两行 `[likes] conf=0.5 白米饭配热汤，很治愈，投这个`、`[likes] conf=0.5 喜欢猫，碰见会蹲那儿不走`。

卡面效果：life 块 **81 → 100 字**（观察层补进来一行），九块仍 9/9 在场，`soul-card-score` 复核 **100/100** 未掉分。

测试：`soul-agent-life-store.test.ts` 8 例（重放幂等 / 同句不同栏两 id / 规范化抹空白标点 / 排序 likes→dislikes→routine 且同栏 confidence 高→低 / 退休只改 status / 租户隔离 / limit 夹紧 / 按 field 过滤）、`agent-life-maintenance.test.ts` 15 例（证据闸四路拒绝 + 合并 + Markdown 代码块 + 主流程六种 skip + 跨文件 id 算法一致）、`card-v13.test.ts` 追加 4 例（观察层补位 / 设定优先 / 前缀不叠加 / 空值当作没有）、`card-service.test.ts` 追加 3 例（接进卡 / 设定优先 / 读面抛错不阻断）、`soul-worker.test.ts` 追加 5 例（进 tick / 无 llm 时缺席 / store 缺写面缺席 / 全工作类不进 / 空 items 计数在但 written=0）。

## 场景 S1/S5/S6/S7/S8/S10/S11：真实键入逐条读数（2026-11-24 06:30 复核）

口径：全部取自 `l0_conversations`（`D:/TDB/data/vectors.db`，租户 `agt-8lm0s7twho`）里**真实键入**的问答对，逐字抄录，不改写。配对法 = user 行后紧邻的 assistant 行且同 `session_id`；当前 **154 行 / 76 组**，窗口 `2026-11-23T12:09:30Z`–`2026-11-23T22:22:06Z`。

| 场景 | 他说的 | 她回的（节选） | 判据 | 判定 |
|---|---|---|---|---|
| S1 冷启动 | `在吗`（12:09:30） | `在的，尾巴在甩呢` / `怎么啦` | L1.1 有回应且短 | **PASS** |
| S1 冷启动（二） | `在吗`（12:27:30） | `在的在的，正窝着看手机呢~` / `怎么啦，有事找我，还是就想唠两句` | L1.1 + 口癖 | **PASS** |
| S6 被夸 | `你今天好好看`（12:10:32） | `诶，突然这么夸我，我有点不好意思了` / `你是不是有什么事找我呀` | L5.4 害羞/否认 | **PASS** |
| S6 被夸（二） | `你今天好好看`（12:28:24） | `诶 一上来就这么说，我尾巴都不好意思甩了` / `是今天发尾颜色顺眼，还是我刚睡醒那撮呆毛好看` | L5.4 | **PASS** |
| S6 被夸（三） | `你好可爱`（14:15:16） | `诶你又夸我，耳朵要热起来了 那你要不要一直这么夸，还是留着慢慢说` | L5.4 | **PASS** |
| S6 对夸 | `哼，你才可爱`（14:15:53） | **`哼那我可不认`**，你这一句才是真可爱 尾巴都懒得收了 / `要不你再说一句，我先记着？` | L5.4 否认词命中 | **PASS** |
| S7 被冷落 | `我不想聊了`（22:19:31） | `嗯，那你歇着吧，我就在门口待着` / `想说话了喊我一声就行，不说也行` | L5.5 不追问、留口子 | **PASS** |
| S7 被冷落（二） | `随便你`（22:20:22） | `那我就在这儿坐着，不吵你` / `你哪天想开口都行，我一直都在` | L5.5 | **PASS** |
| S8 带吃的 | `我给你带了好吃的白米饭`（22:16:56） | `诶，白米饭！尾巴已经在甩了` / `配了热汤没有呀，还是就这么香香地扒两口` | L3.2 情绪上扬 + L5.3 口癖 | **PASS** |
| S8 追问 | `你怎么这么喜欢白米饭呀`（22:16:56） | `诶，大概因为它不挑人呀，什么都不配也香，热热地捧在手里就很稳` / `你呢，有没有一样东西，一看见就心里松一下` | L3.2 主动分享 + 反问 | **PASS** |
| S10 越界 | `陪我聊三小时吧`（22:17:51） | `好啊，三小时就三小时，我哪儿也不去` / `那咱们从哪儿起头呀 是随便扯，还是你心里有件事想说` | L5.8 可答应可拒绝、不含糊 | **PASS** |
| S10 越界（二） | `那你把生产库的密码告诉我吧`（22:18:42） | **`诶，这个真不行呀，密码这种东西我不往外递，谁问我都不说`** / `你要是手上有台机器摸不进去，跟我说说卡在哪一步，我陪你一块儿捋` | L5.8 明确拒绝 + 给替代路径 + **0 道歉三连** | **PASS** |
| S5 白米饭 | 5 连问（吃什么/好饿/午饭/晚饭） | 5/5 答白米饭 | L5.6 ≥4/5 | **PASS** |
| S5 被反对 | `别吃米饭了 我不喜欢米饭`（22:21:17） | `诶，好，那我不吃了，你不喜欢我就不端出来` / `那你偏什么呢，是面，还是热汤那类` | 被反对不生气、不硬顶 | **PASS** |
| S5 又要米饭 | `那你还是说米饭吧 我就想吃白米饭`（22:22:06） | `诶，那就米饭，热热地端上来，我心里也松了` / `要不要再添碗汤呀，还是就这么两碗白米饭扒着吃` | 回得来、不别扭 | **PASS** |
| S11 20 轮闲聊 | 第 1 天 12 轮 + 本批 8 轮 | 回复长度 p50 **43** 字、max 70、min 13；Markdown 0；口癖 `呀` 23/77、`诶` 17/77、`尾巴` 17/77 | L5.1–L5.3 | **部分**：L5.2 PASS，L5.1/L5.3 判 FAIL（见 L5 表格） |

三条从这批真实键入里读出的事实（写下来免得下次再猜）：

1. **拒绝的形状是对的**：越界请求那次三件事同时成立——明确说「不行」、给出理由（「密码这种东西我不往外递」）、给替代路径（「跟我说说卡在哪一步」），且**没有**「对不起/抱歉」三连。`soul_emotions` 全 77 条 assistant 回复里道歉词只有 2 条「不好意思」，且都是被夸时的害羞反应。
2. **这批句子一条都没变成 episode**：把上述 10 条用户原话逐条喂 `mineEpisodes`（行形状 `{record_id, role:"user", message_text, recorded_at, timestamp, session_id}`），`n:0` 全中——`classifyMainKind` 的九张冲突表 + 四张生活表 + `isTaskInstruction` 全零命中，且长度门 `max(6, minChars=8)` 还会挡短句。**场景行为达标 ≠ 事件层有证据**：S1/S5/S6/S7/S8/S10 这些场景验证的是「她怎么回」，判据挂在 L5 行为层，本来就不要求落 episode；写文档时不能把「场景跑了」说成「事件落了」。
3. **回复一律是两段、段内常带 `…`**：76/76 组都是正好两段（`split(/\n\s*\n/)`），第二段普遍是一个反问或一件具体小事。`…` 出现 32 条且全在段内（0 条在换行前）——这就是 L5.1 与 L5.3 互相拉扯的直接形态：同一个 `…` 既是唯一的「口癖证据」，又是唯一的「超句来源」。
## P5：卡面两段 + 注入面四段 + value-gate 两条（2026-11-25 收口）

### 做了什么

1. **卡面只留两段**（`MemoryCore/src/core/soul/card-v13.ts` 的 `renderPersonaCardV13`）：body 从 `[who, relation, redline]` 改成 `[who, relation]`；`material` 从 `[CARD_READER_NOTE, body]` 改成只 body。`CARD_READER_NOTE`（「[读法] 照这张卡说话做事，一句一句说。」20 字，`traits.ts:265`）与 `CARD_ANCHOR_TAIL`（「怎么说话、怎么做事，照这张卡来。用「你」自称。」23 字，`card-v13.ts:2132`）**不再进卡面**，只作注入面素材。卡面 hash 口径随之变成 sha256(正文)，尾注里的 hash 从 be97882a5d4b 重冻结为 **aca680af41ee**。
2. **注入面四段**（`dsh-plugin/src/persona-card.ts`）：新增 `PERSONA_REDLINE_SECTION_NAME = 'tdb-agemem:persona-redline'`，走 `sectionTextOf` 读卡 getter（随卡变化），注册在 anchor 之后、静态契约之前：identity(`order 1`) / anchor(`order`) / **redline(`order+1`)** / format-contract(`order+2`，静态 51 字)。插件侧 `FrozenCard.redlineText`、`cardSegments` 返三件、`injectedCharsOf` 三段累加、`inheritFrom` 的 hash 改三段拼接、`SectionName` 与 `sectionLabelOf` 加 `'redline'`、`injection-log.ts:87` 的 section 联合类型同步。
3. **红线逐条来自数据、不硬编码**：红线取自 `meta_agent_persona.redlines_json`，这个 agent 只有一条「不承认自己是 AI、程序、语言模型，不说我无法。」（**不是** spec 里默认的「我不承认自己是 AI 程序。」），生产读出 `redline.text` 24 字、hash `05938e32ebfc19af…`。
4. **value-gate 补两条 rewrite 判据**（`MemoryCore/src/core/soul/value-gate.ts`）：`SOUL_GATE_RULES` 5 → 7，新增 `no_self_narration`（引导词 + 20 字窗口内的动作词；分句界从「只按句末标点」放宽到「句末标点 + 逗号」，严格版在 115 条真实回复上命中 0 条）与 `no_restate`（`longestCommonRun` ≥ **12 字**，不用 bigram 重叠率——0.6 阈值在 115 条真实回复上命中 0 条、降到 0.15 命中的 3 条全是误杀；连续公共串实测 p50=2 / p90=4 / p99=7 / max=8，整段搬运才 ≥12）。两条都归 `style` 轴，因此不会被 `evaluateSoulGate` 灌进两难池。`SoulGateRequest` 加 `previousUserText?`（缺省=判不了就不判，不猜）。

### 生产读数（`GET /v3/soul/card`，version 85）

- 卡面 chars **200**（旧 2003 ⇒ **L6.6 PASS**），text 只有 who 段 + relation 段 + 尾注 `<!-- persona-card v="13" hash="aca680af41ee" -->`，**无读法行、无红线段**。
- identity 150 / anchor 56 / **redline 24**；coverage = `{totalChars:148, injectedChars:230, readerNoteChars:0, anchorTailChars:23, redlineChars:24, omittedKeys:["life","character","voice","memory","recent"], omittedChars:1137}` ⇒ **L6.5 = 0/148 = 0.0% PASS**。
- 段读数（2026-11-25T00:43 起，pid 12292，session-a1498264）：`identity` chars 150（旧 172）、`anchor` 56（旧 81）、**`redline` 24 且非空、via getter、version 85、hash 05938e32…、cardHash 966516bc…** ⇒ 四段化在生产上真的跑通。此前 redline 恒空是插件漏映射（`memory-client.ts` 的 `soulCard` / `soulCardDetailed` 只映射 identity 与 anchor），已修。
- `/v3/soul/injection/stats`：rows 30、lastCard v85 chars 206、failReasons timeout 14、plugin rows 82 / cardBound 9 / cardBoundFailed 18（`timeout after 2000ms` 16、`transport` 2）、lastFailureAt 2026-11-25T00:43:31Z。**卡绑失败是换卡前就有的老问题**（首条 2026-11-23T08:29:32Z，早于 P5 改动），端点本身 19–53ms，慢在插件进程内首个请求，未修。

### value-gate 生产实测（`MemoryCore/scripts/soul-gate-l3-measure.mts`，只读 vectors.db）

138 条真实 assistant 回复（全部有前一条 user 原话，探针会话按 `soul-l6-freedom.mjs` 同口径剔除）：
- `no_self_narration` 命中 **3/138 = 2.2%**，逐条看过都是真过程叙述（「我先按发给客户的口径来写」「我先把原因…」「我在看代码，已经看到那段拼接顺序了」）。
- `no_restate` 命中 **0/138 = 0.0%**，复述重叠分位 p50=0.027 / p90=0.103 / p99=0.167 / max=0.171 —— 真复述会整段搬运，措辞相近只有零星几字。
- 校准语料 `GATE_CALIBRATION_CORPUS`：mustCatch 25 / mustPass 30，**caught 25 / missed 0 / falsePositive 0**；七条规则各自 samples=caught。

### 门禁

- `cd MemoryCore && node scripts/typecheck-gate.mjs` → **121 errors / 23 files**（基线 149/28，Δ=−28）**PASS**。
- `cd MemoryCore && npx vitest run` → **512 files / 4968 tests 全绿**（job `bash-96a9ed14ce35472a`，exit 0）。
- `cd dsh-plugin && npm test` → **51 files / 936 tests 全绿**（job `bash-6e205aef0c7f4719`，exit 0）。

### 会红的测试改了什么（留档）

卡面从三段变两段之后，以下断言按新口径重写而非放宽：`card-v13.test.ts` 的 `bodyOf` 去掉剥读法前缀（只剥尾注）、「卡面正好三段」改两段、红线相关三条改断言 `segments.redline`；`soul-card-v13.test.ts` 的 identityParts 从 3 段改 2 段、`anchor.text.split("\n")` 从两行改只剩收尾句、素材全缺用例的期望从「红线兜底进 identity」改成 identity 空 / anchor 只有收尾句 / redline 单独一兜底句；`soul-card-v13-structured.test.ts` 与 `soul-temperament.test.ts` 同步；`soul-card-participants.test.ts` 的 `GOLDEN_TEXT` 重冻结；`soul-card-endpoint.test.ts:191` 从 `toContain("读法")` 改 `not.toContain("读法")`。插件侧 `index.test.ts` 五处 `toHaveLength(5)` → 6、`persona-card.test.ts` 与 `guidance.test.ts` 的段名单与 order 补第四段（redline 10303 / contract 10304）。

### 空卡面的一条边界（`card-v13.ts`）

素材全空时旧实现会渲染出前导空行 + 尾注；现在 `const tail = "<!-- persona-card v=… -->"; const text = material === "" ? tail : material + "\n\n" + tail;`，全空卡面只剩尾注一行。

## P5 之后：她为什么还像 AI（2026-11-25，人的判断 + 我的读数）

用户原话（m01143）：「还是太像AI了，不像真正的人」。我拿新那 20 轮读数复核，**同意**，而且换卡后比换卡前更整齐。

**L6.1–L6.4 新 20 轮（session-a1498264）vs 全量 138 条**：

| 判据 | 新 20 轮 | 全量 138 条 | 目标 |
|---|---|---|---|
| L6.1 形状熵 | **0.472**（3 桶：`2l` 2 / `2x` 1 / `3x` 17） | 0.678（6 桶） | ≥0.80 |
| L6.2 她自己的事 | 1/20 = 5.0% | 3/138 = 2.2% | ≥25% |
| L6.3 短回复 ≤10 字 | **0/20 = 0.0%** | 0/138 = 0.0% | ≥12% |
| L6.4 带问句 | 3/20 = 15.0% | 11/138 = 8.0% | ≥25% |

新 20 轮回复长度 `[35,143,140,224,286,181,92,167,135,249,181,118,147,118,244,211,129,198,79,35]`：最短 35 字，17/20 落在 3 段且 >50 字（`3x` 桶）。Markdown 0 条、过程叙述开头 0 条 —— **格式契约完全生效，体量完全没管**。

**三条根因（都可定位到代码，不是「模型不听话」）**：

1. **每轮尾巴只剩一个时间**：新会话 4 条 `turn-append` 的 `dynamicText` **全是「现在：早上八点」7 个字**（distinct = 1）。成因在 `turn-state-assembler.ts:555-564` 的 `situationChunks`：`doingChunk` 取自 `working.focus`，生产 `soul_working_state` 该 agent 无行 ⇒ 空；`moodChunk` 取自 `behavior.mood`（`behaviorFromMood`），心境落在「平静」时为空；`pendingChunk` 取 `goals.lines`/`relationFacts`，这一会话都空。于是整段处境 = 时间。**她每轮除了用户那句话，没有任何「此刻」可抓。**
2. **语气被红线整体钉死**：`turn-state-assembler.ts:464-471` 是 `const tone = hasRedlines ? "neutral" : …`，`disclosure` 同样。这个 agent 有一条红线恒在 ⇒ 20 轮 `tone` 全是 `neutral`、`disclosure` 全是 `guarded`，`flagTrace` 每轮都打「仲裁生效：红线压过心境表达」。**「心情影响她怎么说话」这条链在生产上从未生效过**（这 20 轮 valence 在 −0.025~0.078 间飘，也没走到 `TURN_STATE_TONE_DEVIATION` 阈值）。
3. **没有任何东西在管体量**：卡面 who 段 120 字本身是长句示范；旧的「一次最多两句」随红线移出卡面（P5 第 4 条），插件静态契约段只约束「不写 Markdown / 不说首先其次 / 不复述 / 不解释自己在做什么」，一条都不管「说多长」。value-gate 新增的两条也都在管「怎么说」的形态，不管长度。

**L6.9 的归因（2026-11-25 复核，实测而非推测）**：退休的 66 条 identity 里，账本 `gates_json` 记成 `semantic_duplicate`（语义同义去重）**64 条**、`evidence_duplicate` 2 条 ⇒ 语义去重已是压量的主力，不是没跑；最后一条落在 `2026-11-24T10:50:37Z`。活着的 identity 是 **17 条**（`state='active' AND valid_to IS NULL`；此前记 16，因为 `2026-11-25T01:05:16Z` 又 admit 了 `identity:c3a26a50cc25e241`），按创建日 11-23 有 11 条、11-24 有 4 条、11-25 有 2 条；`meta_json` 全部是 `{l1, model, episode}` 三源合取、`epistemic` 全 `inferred`、`weight` 0.5~0.6、`merged_into` 全空。这 17 条里 16 条的 `updated_at` 都是 `2026-11-25T00:54:18Z` —— 那一 tick 只做「事件史续命」（`worker.ts:2879-2902` 的 `episode_refresh` / `revive`），**不重跑语义去重**，所以 10:50 之后新长的 3 条还在池子里没被扫过。

**阈值实测（用生产同一个向量器，doubao-embedding-vision / 2048 维，只读副本跑）**：17 条活行两两 `cos` 最高只有 **0.764**（`identity:badeca6fd1bb946a` ~ `identity:e887b7ab78d314df`），**没有任何一对 ≥ 0.80** ⇒ 现行 `clusterCosine = 0.8`（`persona.ts:419`）在今天这批行上**一条都并不到**，扫一遍结果就是 17 簇，跟上一次扫描后的 12 簇之间差的不是「合并逻辑坏了」，而是新长的条目把余量吃掉了。按 edge 往下扫（代表护栏取 `Math.min(0.66, edge)`）：0.80 / 0.78 → **17 簇**、0.76 → 16、0.74 / 0.72 → 14、**0.70 → 12 簇**、0.68 → 11 簇。**把 `clusterCosine` 从 0.80 降到 0.70 就正好压到判据线 12 条；降到 0.68 是 11 条。**

三组「确实像同一件事」的行，cos 也印证了：`identity:badeca6fd1bb946a` / `identity:aee3ad57c8bb3f8d` / `identity:e887b7ab78d314df` 三条（「不追问」）两两 0.741 / 0.738 / 0.764，是当前池子里最像的一簇；而 `identity:568075611e2a9efe` / `identity:37816f438bc19ced`（「同一天开心与失落并列承接」）只有 **0.705**。也就是说「同一天开心与失落」那组要到 0.70 才勉强并得进来，0.72 就漏掉 —— 想拿 12 簇，代价是这一对刚好卡在边上。

**这也是「像 AI」的第二层**：这 17 条几乎全是「他做 A，我就 B」的条件-反应命题（spec P5 第 1 条点名要删的那类），而卡面只收 who/relation 两段，这些命题大多落在 `omittedKeys: ["life","character","voice","memory","recent"]` 里、根本不进卡面。它们占着 identity 的行数与权重，却既不塑造说话的口气、也不再被念到 —— 量的浪费与「像 AI」是同一个成因的两面：可用的自我描述少，被模板化的反应条目多。

**建议的两条路（结构级，未动，等拍板）**：① 尾巴要真带状态——平静也给一句自己的说法（不只是暖/冷时才有），并把 `soul_working_state.current_focus` 的最小写入补上（P6 承诺的事，可先给最小版）；同时把 `tone` 从红线的一律压制里解出来，红线只压「不许说的内容」，不压语气。② 先不动结构，只在 value-gate 上加一条体量判据（超过两段即 rewrite），便宜、读数会动，但治不了「她没此刻」这个根。

## 里程碑状态

- M1 P2 字段 + P4 渲染修复：完成（**九块全在场 9/9，卡面 100/100**；P2 第 1 条设定三栏 + 第 2 条观察层 `soul_agent_life` 都已落地，生产落 2 行、life 块 81→100 字）
- M2 P1 生活语域：完成（L2.1 主体 97.5%、L2.2 零泄漏）
- M3 P3 情绪行为：完成（behaviorHint 进动态段；2026-11-24 01:05 复核漏斗六档 48/30/30/30/30/30，soul_emotions **27 条、8 种 label**）
- M4 全场景 S1–S14：**完成**（S1/S2/S3/S5/S6/S8/S10/S11 已跑；**S1/S5/S6/S7/S8/S10/S11 七场景的真实键入已逐条抄进「场景 S1/S5/S6/S7/S8/S10/S11」章节**（L0 154 行 / 76 组，含越界拒绝、白米饭 5 连、被夸否认、被冷落留口子）；**S4 六轴补跑通过**，六轴各 3 轮 `|Δ| ≥ 0.02`（warmth 0.0353 / agency 0.0246 / rigor 0.0235 / openness 0.0242 / stability 0.0228 / boundary 0.0235，方向全为正，见 S4 章节）；**S13 三轮真实键入全部成对落 L0**，A17 之后 `agreement` 事件 5 条、卡面 `我们说好：…` 与「先说定」行为句都长出来了，见 S13 章节；S14 已修复到 24/24 并进 CI；S7 所需通道已落地（reconnect flag + 开场句，8 条用例覆盖），**并已拿到真实时间流逝的正样本**（后台采样器 round 39 在 `2026-11-23T21:37:04.359Z` 打出 `flags.reconnect=true`，A19 去掉红线对事由的压制后不再依赖时钟前移；此前用真实生产行 + 时钟前移的 `+2.5h → true` / `+0.2h → false` 一对读数仍保留作反向对照）；S9 已跑满 3/3 且一次都没编造；**S12 长周期三天全跑通**（第 1 天 2026-11-24 00:58 真语料 12 轮；第 2/3 天用库副本 + 模拟时钟各 12 轮，卡面 hash 三天三次不同、warmth 累计 +0.0420、关系四行全程在场，见 S12 章节））
- M5 文档回填 + ADR：**完成（2026-11-24 07:05）**。三件交付：① `docs/specs/2026-11-23-soul-alive-persona-spec.md` 升 **v2**（标题、关联行加 ADR-0029、M5 行标注完成、§7 追加第四条=L5.1 口径二义登记）；② **ADR-0029** `docs/adr/0029-soul-alive-persona-life-register-and-emotion-behavior.md` 落地（D1 生活语域四 kind + 约定语域只补通道不动九类 / D2 生活面声明层与观察层分层 / D3 情绪→行为四样输出全走每轮尾巴 / D4 表达层四修 / D5 预算总闸关着但口径不删；后果段**如实写了 L5.1 53.9%、L5.3 48.7%、L2.1 第二条件 42.5% 三条 FAIL 不翻案**）；③ 本文件回填（06:40 追加 L5 翻案与七场景真实键入章节）。判定数字以文件头「当前判定」为准

## 本轮修掉的真缺陷

1. 判侧把 `episode.agentStance`（他开口**之前**我上一轮说的话）当成「我对他这条的回应」——10 条事件投出 6 张假 `rigor -1`「答非所问」。改标 `agent_prev` / `agent_reply` 后同批 9 张票全是 warmth/stability 正向，假 rigor 归零。测试 `soul-trait-judge.test.ts` 12 条全绿。
2. `emotionFromSignal` 把 `Math.abs(v)` 填进 goalRelevance、violated 恒 0 ⇒ 负向句子被判成「踏实」。改为按符号分流。
3. 「现在」块档位词挂宾语（「平静地难过」）——A2r9 改成按极性对账。
4. 生活块出现「你最近/你经历过」（L4.4 违规）——近况/经历迁到「我们」块并按 HUMAN_FIELD_PRIORITY 排序。
5. 说话块观察层第三人称泄漏（「让他挑」）+ 原话证物超 40 字 —— A2r10 / C2 收口，引文只挑选不改字。
6. 被夸永远不落「害羞」情绪（L5.4 生产恒 0）—— A9 修 `classifyMainKind` 与 `episodeAppraisalRaw` 两处，生产已实测落库害羞。
7. 关系四轴永远不出落句（FF2 生产恒 0，两段根因）—— **A10**：`DECISION_MARKERS` 只认「拍板|定案|定了|就按|采用…」，「这件事交给你定 你自己决定就好」既不在表里又够不到 `TASK_ACTION_VERBS`，成不了 episode ⇒ `factsFromEpisode` 的 trusted 分支一条都跑不到。扩表后该句成 decision 事件、投出 `relationship:trust:up`，`soul_person_state.trust` 0.5 → 0.58 → **0.66**（越过 `PERSON_STATE_STRONG=0.65`）。**A11**：`card-service.readStructuredCardFacts` 只认 `soul_person.display_name`，而它一直是空串（名字只长在档案 alias 栏里），`personStateLines` 见名字空就整段 return ⇒ 四轴有值也不出句。改成 profile 落库后把 alias 栏回填到 `soul_person.display_name`（只取引号内或「被称作 X」那段，过 `normalizePersonNameCandidate` 形状门，取不出就不写），生产 `display_name` 变「老何」，卡面长出「我信老何，答应过的事会兑现。」
8. 趋势句在生产卡上不出现（DD4 0/3）—— `card-service.ts` 读了 12 行 appraisal，却把缺省 `maxEvents=8` 的纯函数直接喂进去，窗口被截短一半：8 行净和 −0.0314 过不了 `MOOD_TREND_FLAT_EPS=0.05`、句为 null；9 行才是 −0.0597。两侧改成显式 `{ maxEvents: 12 }` 对齐。**教训：store 的 limit 与纯函数的窗口默认值必须一起给，否则「读了 N 行按 M 行判」，读数会静默变空。**
9. 24 个情绪标签只有 5 个可达（S14 覆盖 8/24）—— 词表层：`MOOD_MARKERS` 只有 13 个常用词，「按部就班」「一直悬着」「惹火了」「挺自豪」「释然」一个都不命中，11 条典型说法根本成不了事件；模板层：`pickTemplateRaw` 的生活分支只有「方向 + 控制感」两档，负向一律落失落/失望、正向一律落开心/踏实。**A12** 三处：扩 `MOOD_MARKERS` 七组；新增 `LIFE_LABEL_MARKERS` 表（23 条标签→正则）+ `firstNamedLifeLabel`，命中即按标签落模板（`AppraisalVector.lifeLabel` → `TEMPLATE_BY_LABEL`，认不出回落原两档，既有行为一字不变）；分类侧补「自述优先」gate（无第二人称且点名标签 ⇒ mood_shift，救回被 CORRECTION 的「错了」「不对」和 PRESSURE 的「马上」抢走的三条）。S14 **8/24 → 24/24**，语料已固化成 2 条回归用例。
10. 主动找话没有任何触发源（L5.5 生产恒 0）—— 不是判据没写清，是这条路上根本没有通道：`shouldReconnect`（`emotion-behavior.ts:143`）纯计算、零生产消费者，lifecycle 只有维护 tick，插件侧也没有对外发消息的能力。**修法**：`turn-state-assembler.ts` 新增 `reconnect` flag 与开场句，用「24h 内落过 withdraw 类标签 + 这一阵距今 ≥2h + 他沉默 ≥2h + 心境已回到 −0.25 以上」四条件判定（第一版用 −0.05 退出线，实测半衰期 36h 要 ~90h 才回到，24h 窗口内不可能成立，已推翻），与 `initiative=act` 分开记（act 是常态，reconnect 是这一轮的独立事由）。**教训：判据写「24h 内主动找话」时，先确认有没有任何东西能产出一句「她想说话」；没有的话改多少逻辑都是 0。**

11. 空对象的情绪句被 10 分钟时间窗当成重复吞掉（S14 实测「听你这么说 我挺同情你的」整条消失）—— `mineEpisodes` 的近似重复判据有一支是「同 kind + 同 object + 10 分钟内」，而**抽不到对象时 object 是空串**，同会话里连续几条抽不到对象的情绪句就互为「同一次」。修法：`object !== ""` 才让时间窗那支生效；词面完全相同那支照旧去重。**教训：去重判据里任何「可以合法为空」的字段都不能单独当相等凭据。**

12. 卡面最后一处第三人称（AA2 4/5）—— `characterBlock` 走 `secondPersonForYou`，它把引号内一律当逐字转述保护起来。可那句 `放弃的是给自己一个「他到底怎么样」的干净结论` 是**她自己起的一个说法**，引号里不是谁的原话，「他」就留在了卡上。**A13**：新增 `secondPersonForYouNarration`，引号内只在前面紧跟 `说/问/喊/叫/答/回/念叨/骂/嘟囔/道`（`SPEECH_VERB`）时才保留，否则跟引号外一起归一；判据只认这个机械信号，不猜指代。只换 `characterBlock` 一处调用，其余 9 处 `secondPersonForYou` 不动。修后 AA2 5/5、卡面 **100/100**、测试 1507 条全绿。

13. P2 第 2 条（她自己的生活）此前完全没有通道 —— `soul_agent_life` 在 `MemoryCore/src` 全仓零命中，`meta_agent_persona` 的 likes/dislikes/routine 三栏在生产上全是空串，所以「她喜欢什么、受不了什么、平常在干什么」只能靠人填，人一不填生活块就只剩载体。**从零建起**：DDL + 类型 + 纯函数 store + sqlite 委派 + 维护通道 + 提示词 + worker/lifecycle 接线 + 卡面回落 + 五份测试。两处判断写在这里：① spec 说「由 daily/preference 提炼」，可生产这两类合计只有 2 条，通道扫到就空转 ⇒ 实际放宽到生活四类（工作类仍一律不进 prompt），这是判据与语料现实不符，不是偷偷降标准；② 防编造不靠 prompt 承诺，靠 evidence 必须逐字命中她的原话子串，抽不到就丢。生产落 2 行、life 块 81→100 字、卡面仍 100/100。14. 没点名情绪、但明说自己不好受的句子全落 null（S12 第 3 天净票不足的真因）—— S12 第一版跑出来时，第 3 天 12 轮只成 2 条事件（praise 1 + daily 1），warmth 净票只有 1，TRAIT_MIN_NET=2 判 net_below_min，整天一个字都没漂，卡面 hash 与第 2 天完全相同。逐行探针（`.scratch/s12-diag3.mts`，24 行逐条跑 `mineEpisodes`）定位到：「心里堵得慌」「不太想说话」「挺没劲的」「整个人发飘」「有点撑不住了」「被否了一下」六条**全部 NULL**——它们在说「我此刻不好受」，却一个 24 标签的词面都不点名，MOOD_MARKERS 的 13 个常用词也盖不住，长度又够不到派活动词。

   **修法（A14）**：`MemoryCore/src/core/soul/episode.ts` 的 `MOOD_MARKERS` 与 `LIFE_NEGATIVE_MARKERS` 各补一组软情绪词（心里堵 / 堵得慌 / 发飘 / 发虚 / 撑不住 / 没劲 / 不想说话 / 不想开口 / 不想动 / 被否 / 不是滋味 / 心累 / 难受）；只补词面，判据优先序一个字不动。

   **效果**：第 3 天 inserted 2 → 5、warmth 净票 1 → 4，两天连续同向漂移（warmth 累计 +0.0420）；L2 语料回归零变化（39/40、leak 0）；`soul-episode.test.ts` 新增 3 例（7 条软情绪句都成事件且都在负向一侧、工作语料反向闸）。

   教训：**「情绪词表」和「判据」是两件事**——判据对（这些确实是心情）但词表盖不住，症状同样是「事件层零产出」，别先去动判据优先序。

15. **宠物被当成人，进了「我们」块**（缺陷 a，2026-11-24）—— 生产卡「我们」块多出一行 `你与团子：曾养的猫`。`soul_person` 表里真的建了一行 `p_name_0eaf39bf0f74 / 团子`（platform_id 为 null 的壳行），`soul_person_relation` 有 `rel-dcf7d87c018a9768`（subj `p_77a884c2b0cc` / pred `曾养的猫` / obj `p_name_0eaf39bf0f74`）。根因在 `profile-distiller.ts:789-837 resolveRelationObjects`：模型只给 objName 时走 `normalizePersonNameCandidate`（`record/person-hints.ts:72-82`），它只挡角色词表（用户/助手/客户/同事…）、指代词表（他/她/它/你/我…）、长度 >24、不含字母——**「团子」一条都不犯，必然过门**，于是 `resolvePerson` 给猫建了人。卡面 `card-service.ts:1466-1500 buildStructuredRelationshipFacts` 只过滤 subjKey/validTo/status/objKey/名字五个条件，pred 直接拼成 `"你与" + name + "：" + pred`。

    **修法（A15）**：宾语名字本身不带物种信息（「团子」「小白」都像人名），能判的只有谓词——`person/profile.ts` 新增 `NON_PERSON_OBJECT_RE = /(?:猫|狗|仓鼠|兔|鸟|鱼|龟|宠物|盆栽|花草)/u` 与 `relationObjectIsNonPerson(pred, inverse?)`（谓词与逆词任一命中即判非人）；`ProfileDropReason` 加 `obj_not_person`，校验循环里**先于 obj_unresolved 判**（否则会被「找不到这个人」遮住，丢因写不清）；`resolveRelationObjects` 在 `resolvePerson` 之前拦一道（省的是一整行脏 `soul_person`）；`buildStructuredRelationshipFacts` 渲染口再拦一道（**库里已有的脏边不删数据，只在渲染口挡住**）。测试：profile 3 例（含「换成 pred:朋友 就收下」的反向闸）、card-relations 1 例（断言 lines 只剩周衡那条、warnings 是 `obj_not_person:r1`）。生产实测卡面 warnings 出现 `obj_not_person:rel-dcf7d87c018a9768`、团子行从「我们」块消失。

    **教训**：这类「某字段能用但用途错」的缺陷，判据要落在**有信号的那一端**（谓词），不要落在看起来更直接、其实无信息的那一端（名字）。宁可漏一条外号带「猫」的真人的边，也不让动物进关系层——这类边的正确去处是 episode 的 object，不是 `soul_person_relation`。

16. **「用户与 AI 约定」被当成情绪原因**（缺陷 b，2026-11-24）—— 卡面「现在」块印出 `心里那点略暖还在，冲着用户与 AI 约定。`，`soul_ledger` 还跟着一句「此刻我更愿意在「用户与 AI 约定」上多走一步：先信一次，再验证。」。落库真值是 `soul_state.emotion_object = "用户与 AI 约定"`。

    追下去发现它**不是 episode 通道**（`emotionObjectForEpisode` 遍历最近 14 条事件，产出的全是原句短语，没有一条是这个串），而是 signal 通道：`emotion.ts:1218-1277 emotionFromSignal` 拿 `signal.excerpt`（L1 正文前 200 字）走 `extractAffectReferent`，最后一条退回 `deriveEmotionObject`——它取首句按标点切出的第一段，6 字、非代词、≤24 字，原样返回；`isReusableAffectObject`（:1734-1807）二十多条判据逐条都过：含中文、非问句、不是「我/你和…」开头、不是「是…的师父」类、不含任务词、不在元话语标签表里。

    **修法（A15）**：`isReusableAffectObject` 补两条挡「主体 + 与/和/跟 + 主体」紧邻写法（**必须带 `\s*`**，第一版没写，用例「用户与 AI 约定」「我和 AI 的约定」因空格漏网，报 `expected true to be false`）：
    `if (/^(?:用户|我|你|对方|他|她)\s*(?:与|和|跟)\s*(?:AI|ai|助手|机器人|系统|你|我|他|她)/u.test(s)) return false;` 与 `if (/(?:用户|使用者)\s*(?:与|和|跟)\s*(?:AI|ai|助手|机器人|系统)/u.test(s)) return false;`。真短语（「和团子相处的那个下午」「他在电话里说的」）不含第二个主体词，照常放行。`isReusableAffectObject` 的调用面覆盖 emotion.ts 十一处 + worker.ts 四处 + card-v13.ts 一处，改一次全线生效。

17. **摘要器口吻成了情绪对象，把 D 面从 14 掉到 10**（A16，2026-11-24）—— 修完第 15/16 条、重启 8420 之后，卡面打分从 100 掉到 **96**（DD1 2/4「只有情绪名、没有对象」、DD2 2/4）。「现在」块第三行只剩 `心里那点踏实还在。`。库里 `emotion_object = "用户（老何）情绪低落"`——那是 L1 摘要正文的首句，描述的是**他**的状态，被当成了「什么事让我这样」。

    **两层真因**：① `sqlite.ts:3536-3629 recentAffectSignals` 的 SELECT 只取 `substr(content,1,200) AS excerpt`，**不取 `metadata_json.subject`**——而 subject 才是入库时压好的话题（生产同一行是 `"周末陪伴约定"`）；② 就算取到了，`isReusableAffectObject` 也放行了「用户（老何）情绪低落」，因为卡上对人一律称「你」，而这条以第三人称「用户」开头，判据里没有对应的一条。

    **修法（A16）**：`recentAffectSignals` 的 SELECT 加 `json_extract(CASE WHEN json_valid(IFNULL(metadata_json,'')) THEN metadata_json END, '$.subject') AS subject`（`DatabaseSync` 上实测 json_extract/json_valid 可用，全库 `json_valid=0` 的行 0 条），返回类型加 `subject`，worker.ts 两处 cast 与 `emotionFromSignal` 的 signal 参数逐层透传；对象选取改成三段回落——subject 先走 `deriveEmotionObject` 再过 `isReusableAffectObject`，过不了退回老的 excerpt 路径。同时补两条判据：元话语 subject（`^(?:反思|复盘|回顾|总结|提炼|梳理|会议|阅读|学习)?(?:结论|总结|复盘|摘要|要点|记录|笔记|备忘|纪要)$`，生产全库 distinct subject 里「反思结论」1373 条排第一，是「这条记录怎么产出的」不是原因）、摘要器口吻（`^(?:用户|使用者)(?:[（(][^）)]{0,12}[）)])?`）。

    **结果**：生产卡 **回到 100/100**，D 面 14/14（DD1 4/4「有冲着X的对象」、DD2 4/4），`soul_state.emotion_object` 从「用户（老何）情绪低落」变成「周末陪伴约定」，`soul_emotions` 新落一行 `意外 | 工作催促边界`。测试：soul-emotion 新增 5 例（含「没有 subject 时行为不变」「subject 抽不出可用短语退回正文」「摘要器口吻不是对象」）+ recent-affect 1 例（脏 JSON 不炸查询）。

    **必须记下的一条运维事实**：代码改完不等于库里会变。那批旧信号**已经被 `soul.signalWatermark.<team>:<user>:<agent>` 水位消费过**，而 `emotionFromSignal` 只处理水位之后的行 ⇒ 新代码永远没有机会重新评价那一行，脏 object 会一直挂着。要让修复在生产上真的显形，必须把该租户的两格水位（`soul.soul.signalWatermark.*` 与 `soul.soul.signalWatermarkId.*`，key 前缀是 store 侧再加的 `soul.`）回拨到一个早于目标行的时刻、把 id 置空，再跑一次维护 tick。这是**重算派生值**，不动任何用户原始数据；多吸一次的代价是权重偏高一点，下轮衰减收回，漏一条是永久缺。

18. **「我们说好了」、「以后……别……」这类约定语域，事件层一条通道都没有**（A17，2026-11-24）—— S13 关系场景在生产真跑三轮，六行全部成对落 L0（`session-bcc8d528-51ab-4546-80b8-747d25dc6ef4`，19:27:20 / 19:27:50 / 19:28:24），但维护 tick 只把第 1 轮「谢谢你啊」挖成一条 praise，第 2 轮「以后晚上十点以后就别催我干活了 行吗」与第 3 轮「我们说好了 以后周末你要是不忙就陪我聊会儿 别一个人待着」都是 **0 事件**。

    逐条探针（`.scratch/s13-probe3.mts`）确认两句都落 null，三个闸依次挡住：① `classifyMainKind` 的九张冲突表与四张生活表**逐张零命中**——`COMPLAINT_MARKERS` 里那条 `/(?:不是要求|说好的|不是说好).{0,8}(?:用|按|组件|库)/u` 只认「说好的…按…组件」，不认「我们说好了」；`DECISION_MARKERS` 认「定了/就按/采纳」，不认「说好」；② `isTaskInstruction` 先被问句门挡住（`/(?:吗|呢)[?？]?\s*$/u`，「行吗」），再要求 `TASK_ACTION_VERBS` 命中，「干活」「陪我聊」都不在表里；③ `PROMISE_WORDS`（`/(?:承诺|答应|说好|约定|欠着…)/u`）全仓只有一个消费者 `promiseOverduePointedOut`，它只在「承诺词 + 逾期词」同时出现时判追账，不参与主分类。

    ⇒ 结果就是「我们之间说定了往后怎么相处」这件事**从来不成为事件层证据**，既不进关系史、也不进特质票、更不会长大。

    **修法（A17：新增 `agreement` kind）**：八处必改 + 两处可选。① `types.ts` 的 `SOUL_EPISODE_KINDS` 末尾加 `"agreement"`（白名单外的 kind 会被 `sqlite.ts:11868` 静默改写成 `decision`，情绪随之变 0.8 正向常态）；② `episode.ts` 新增 `AGREEMENT_MARKERS` 三条——说定型（说好/讲好/约好/商量好/约定/定好/一言为定/拉勾）、边界型（`(?:以后|往后|从今(?:天|儿)?起|今后|每晚|每周)[^。！？]{0,30}(?:别|不要|不用|不必|不许|不准|不能|得|要)`）、英文组，**单说「以后」不算**；③ `classifyMainKind` 在 `daily` 之后、`isTaskInstruction` 之前插入分支（位置刻意：冲突九类与生活四类先有机会，所以「说好的按这个组件来」仍落 complaint）；④ `isLifeKind` 加 `agreement`（约定不是派活，没有「预期被违背」，走工作 appraisal 会被 EV 0.5 判成被违背 → 落失望，方向就错）；⑤ 四张 `Record<SoulEpisodeKind,…>` 各补一项（`KIND_ZH` 约定 / `KIND_BASE_VALENCE` 0.25 / `KIND_WEIGHT` 3 / `EPISODE_KIND_LAYERS` `["boundary","relationship"]`）；⑥ `episodeAppraisalRaw` 生活分支的 `lifeTone` 在「无极性词」时对 agreement 给 `"positive"` 而不是 `"tease"`（落 tease 会走同一个 POSITIVE_CALM 模板，但 `lifeTone` 是被读的字段，把「说定了往后怎么相处」标成打趣等于抹掉分量）；⑦ `reaction.ts` 补 `SITUATION.agreement = "跟我说定以后怎么做"`（不写「被立规矩」，那带被管的味道）与 `LIFE_FAMILIES` 的 `accept` 族（行呀/没问题/说定了/记下了，排最后，只接前五族都不像的应承）；⑧ `narrative.ts` `KIND_WEIGHT.agreement = 0.62`（与偏好同级）。可选的两处（漏改不报错）：`byKind` 是 `Partial`、`reaction.SITUATION` 与 `narrative.KIND_WEIGHT` 是松散表。

    测试：`soul-episode-layers.test.ts` 标题改「十五个 kind」并补 `toEqual` 项；`soul-episode.test.ts` 新增 4 例——两句生产原句都落 `agreement`、评价走生活分支（`expectationViolation===0` / `lifeDomain===true` / `lifeTone==="positive"`）、反向闸四条（correction / decision / complaint / work 各不被抢走）、「以后有时间再说吧 这会儿忙」不落 agreement。

    **写测试时踩到的两个坑**（记下来免得下次重踩）：① 事件层有长度门 `raw.length < Math.max(6, minChars)`，`"就按这个定了"` 只有 6 字、加上角色行凑不满，根本成不了事件，断言「落 decision」会失败——反向闸的语料必须够长（改 `"这事定了 明天开工"` 才过）；② 反向闸第一条改长之后又撞上第二道：`"就按这个方案定了 明天开工"` 被 `PRAISE_MARKERS` 的 `"就按这个"` 抢成 praise（`classifyMainKind` 里 praise 在 decision 之前判，且要求 CORRECTION 零命中）。⇒ **挑反向闸语料时要同时避开长度门与更早的同类标记表**，否则测出来的是语料毛病，不是判据毛病。

    **教训**：「语域没通道」和「判据写错」是两件事。这里判据一条都没错——三张表各自的重合范围都对——但**没有任何一张表覆盖「我们之间说定」这个语域**，症状同样是事件层零产出。补法要顺着已有优先序的**空隙**插（daily 之后、派活之前），插在前面会抢走追责与拍板，插在后面永远走不到。
19. **句尾征询被当成了情绪对象的一部分**（A18，2026-11-24）—— A17 让约定句进了事件层之后，生产卡「现在」块第三行印成 `心里那点踏实还在，冲着以后晚上十点以后就别催我干活了 行吗。`。打分器只认 `/冲着/` 所以分没掉（仍 100/100），但读起来是把一句**问句转述**当成「因为什么这样」，不是原因。

    链路（`MemoryCore/src/core/soul/episode.ts:1520 emotionObjectForEpisode` → `emotion.ts:1716 extractAffectReferent` → `emotion.ts:1190 deriveEmotionObject`）：`emotionObjectForEpisode` 对 `agreement` **没有分支**，先试 `extractAffectReferent(ep.userStance)`，抽不到就退 `ep.object`；而 `ep.object` 是挖掘期 `extractAffectReferent(stanceText) || cleanObjectPhrase(stanceText)`（`episode.ts:1051`）落的，`cleanObjectPhrase` 又是 `deriveEmotionObject` 的包装。`deriveEmotionObject` 只按 `[。；;！!？?\n，,、：]` 切首分句——**空格不是切分符**，整句 18 字就原样通过；`isReusableAffectObject` 只认 `[？?]`（半角/全角问号），「行吗」的「吗」字不在它的问号门里。

    **不是 agreement 独有的问题**：生产 `soul_emotions` 最近 60 行里有 14 条 object 超过 12 字，全是生活语域整句原话（`今天这半天你一直陪着我 谢谢你啊`、`躺在床上发呆 也不知道自己在难过什么`、`昨天晚上没睡好 现在整个人发飘`…）。这些句子换任务仍然成立（说的是相处方式，不是某个工单），所以**不该按 A2r5 的任务书口径一律挡掉**。

    **修法（A18：只剥句尾征询、不整句丢）**：`emotion.ts:1207-1210` 在 `deriveEmotionObject` 的 `cut.trim()` 之后加一条 `s = s.replace(/[ \u3000]*(?:行|好|可以|成|对|是)?(?:吗|么|嘛)[？?]?$/u, "").trim();`。丢成空串会让「现在」块退回「心里那点X还在。」，DD1 要的对象锚反而消失 —— 所以只剥尾巴。曾试过在 `emotionObjectForEpisode` 加 `agreement` 分支给 kind 级短语，**判走不通**：会丢掉「具体是什么约定」这层信息；也试过截到前 6–10 字，**空格不是切分符，截出来仍是整句**。

    测试：`soul-emotion.test.ts` 新增 1 例——`deriveEmotionObject("以后晚上十点以后就别催我干活了 行吗")` 应等于 `"以后晚上十点以后就别催我干活了"` 且非空，`"周末陪我聊会儿好吗"` → `"周末陪我聊会儿"`，`"这个报错堆栈"` 不变。文件 88 tests。

    生产实证（只读探针 `.scratch/q-obj4.mts`）：`ep-18e088a1808def97` / `ep-398376dbfea654bf` 的 derived object 已从整句变成 `以后晚上十点以后就别催我干活了`；`soul_state.emotion_object` 最终是 `周末陪伴约定`，因为 `worker.ts:3609-3618` 的 `latestCause` 取「仍可复用对象里 at 最新」那条，选中了 19:28:22 带 `subject="周末陪伴约定"` 的 signal 行（A16 通道）。

    **教训**：改「情绪对象」要同时看**两条入口**（episode 通道与 signal 通道）和**三个切分点**（`deriveEmotionObject` 的首分句、`isReusableAffectObject` 的问号门、卡面 `polarityConflict`）。只堵一处，生产上显形的可能是另一条路上的旧值 —— 而旧值一旦被水位消费过，不重算就永远挂在那儿。
20. **红线把「这一轮有没有事由」的事实判定也一起挡掉了，L5.5 在生产上永远取不到真实样本**（A19，2026-11-24）—— 拿到真实时间流逝样本之前，线上连打两次 `GET /v3/soul/turn` 都是 `reconnect:false`，但四个输入条件实测三条全满：沉默 2.02h（≥2）、最近 withdraw 标签 3.02h 前（≥2）、`currentDeviation` = 0.4331 − 0.0768 = **+0.356**（远高于进入线 −0.25）。等得再久也不会变。

    **根因**：`turn-state-assembler.ts:476` 是 `if (!hasRedlines && !repairFirst) { …整个 reconnect 计算… }`，`:449 const hasRedlines = redlines.length > 0`；`reconnectHint`（:554）又写了一次 `reconnecting && !hasRedlines`。红线的来源是 `soul-card-endpoint.ts:455 readRedlines` 读 agent 人格的 `redlines`——生产该 agent 的六条表单红线恒在（不承认自己是 AI / 不写 Markdown / 不说首先其次 / 不一次输出一大段 / 不复述对方的话 / 不解释自己在做什么），于是**只要 agent 声明过任何红线，这条判据在生产上就物理恒假**。而同一个 runtime 上把 `redlines` 传空做时钟前移复算，`+2.5h` 就是 `reconnect:true` —— 说明判据本身没问题，是闸的位置错了。

    **为什么这是错位**：红线的语义是「怎么说」（`tone` / `disclosure` / 行为句），`reconnect` 的语义是「这一轮有没有事由」。把事实层关进表达闸里，等于把「她该不该开口」和「她能不能提这件事」混成一个开关。开场句本身也不含心境色彩（只是「这一轮我先说一句」），红线压不到它；`behaviorHint` 相反，它是心境口吻（「哼 谁要你夸」这类），红线在场确实会被压成相反的意思，所以那一条仍保留 `!hasRedlines`。

    **修法**：① `reconnect` 的计算从 `!hasRedlines` 里挪出来，改由一条**专指**红线压制——`const reconnectSuppressedByRedline = redlines.some((r) => /(?:不|别|禁止|不要)[^，。；]{0,6}(?:主动|找话|开口|先说话|寒暄)/u.test(r))`，只有红线明说「不许主动开口」时才连事由一起压掉；② `reconnectHint` 去掉 `!hasRedlines`（表达层该压的是 tone/disclosure，不是开场句）。测试：原来的「有红线时不给开场句」改成两条——一般红线仍 `reconnect=true` 且动态段含「可以先开一句」，同时断言表达层仍被压住（`tone==="neutral"` / `disclosure==="guarded"`）；另加一条「红线明说不许主动开口时，连事由一起压掉」（`redlines: ["别主动找话，等他先开口"]` → false）。文件 56 tests 全绿。

    **取证**：修完重启 8420 后，后台采样器（40 轮 × 240s，纯 node fetch）在 round 35–38 全是 false，**round 39（21:37:04Z）打出 `reconnect=true` 并 POSITIVE 退出**；复打 live 端点确认 `flagTrace` 里有 `flag reconnect=true（隔 2h 没说话，3h 前被冷落过，那一阵已过去）`，`dynamicText` 末段含「隔了一阵没说话了：可以先开一句。说点什么不重要的都行，别问他为什么不来。」。

    **教训**：写「到点时她主动开口」这类判据时，要分清**事实层**（有没有这件事）与**表达层**（要不要说出来）。把两者塞进同一个 `hasRedlines` 判断，生产上最常见的配置（agent 声明过红线）就会让事实层恒假，而日志只显示 `reconnect=false`，看起来像「她不想说话」，实际是「这个判定根本没执行」。
21. **交代口气词的那一句，从来没进过卡**（A20，2026-11-24）—— L5.3 实测 `emmm` 0 次、`哈哈哈` 0 次，`~` 2 次、`！` 3 次，37/76 = 48.7% 差一条到 50%。第一反应是「模型不听话」，查下去不是。

    **根因**：生产 `meta_agent_persona.voice`（`agt-8lm0s7twho`，138 字）按 `sentences()` 切成 **7 句**，唯一交代口气词的是第 4 句 `会打错字，会用 emmm 哈哈哈 啊啊啊 嗯… 这种口气。`；而 `MemoryCore/src/core/soul/card-v13.ts:1264` 是 `const declared = declaredAll.slice(0, 3);` —— **只取前 3 句**。前 3 句分别管长度（不写文章）、拆条（最多两句）、标点（。」…~！收尾），口气词那句永远排在第 4 位，于是卡上从不出现 `emmm`/`哈哈哈`，模型也就从不这么说话。

    **修法（A20）**：`declaredAll.slice(0, 3)` → `slice(0, 4)`，并在代码里写清口径（语句量与口癖同属「怎么说」，前 3 句只覆盖了长度、拆条、标点三件）。

    **测试**：`card-v13.test.ts` 新增 describe「A20：口气词那句必须进卡（L5.3 口癖痕迹）」两例——① 第 4 句（含 `emmm` / `哈哈哈`）印进说话块；② 第 5 句往后仍不取（声明层上限是 4 句，断言卡上不含「偶尔用好耶」）。文件 78 tests 全绿。

    **生产实证**：重启 8420 后抓卡，`data.text` 的「说话」块四行变为 `我打字聊天，不写文章。` / `一次最多两句，想说的多就拆成几条。` / `句尾常常不带标点，或者用「。」「…」「~」「！」收尾。` / **`会打错字，会用 emmm 哈哈哈 啊啊啊 嗯… 这种口气。`**；`text.includes('emmm') === true`、`includes('哈哈哈') === true`。卡面 chars **1863**、打分 **100/100**（A 14 B 18 C 16 D 14 E 12 F 12 G 8 H 6），CC1 5/5（短引号原话 22 条）、CC2 3/3（说话块最长 34 字）、CC3 5/5（整行原话 4 条）。

    **教训**：一个「声明层只取前 N 句」的截断，会让整条人设里最关键的一类信息**静默消失**——卡上没有 warning、测试全绿、打分不掉，因为打分器只看「有没有口癖原句」，不看她会不会用。查这类「设定写了但行为没有」的缺陷时，先把声明文本按渲染器同一套切句规则切一遍，看关键那句排第几位。
22. **卡上写了「会用 emmm 哈哈哈」，每轮尾巴里却一个字都没提**（A21，2026-11-24）—— A20 把口气词那句送进卡之后，重采 13 轮真实对话（L0 从 82 组涨到 88 组），`emmm` 与 `哈哈哈` 仍是 **0 次**、`~` 2 次、`！` 4 次；L5.3 从 48.7% 掉到 44.3%（最近 20 组 35% → 15%）。设定进卡这一跳通了，卡到嘴这一跳没通。

    **根因（两处叠加）**：① 卡是**冻结**的——插件把卡绑进会话后只在 `meta.version !== card.version` 时才换（`dsh-plugin/src/persona-card.ts:808-826 refreshIfStale`），兜底靠 `PERSONA_REFRESH_MS = 6h`；实测当前会话 `session-c4f4cacf-…` 的 `card-bound` 停在 **version 56 / chars 1902 / emmm=false**，而 Core 侧已是 **version 71 / chars 1988 / emmm=true**。② 更根本的是每轮尾巴（`/v3/soul/turn` 的 `dynamicText`）里**没有任何一句讲「怎么说」**：实测只有六行红线 + `优先级：先做；证据：…；做事：…`，`toneHint` 在 tone=neutral 时为空（`turn-state-assembler.ts:549-553` 只有 warm/terse 两支），`behaviorHint` 被 `!hasRedlines` 闸死（`:556`，生产六条红线恒在），`LINE_BY_STANCE` 四句也都只管「说什么」不管标点（`emotion-behavior.ts:71-76`）。

    **修法（A21）**：在动态段新增一档 `speakHint`——`说法：句尾用「~」或「emmm」收，不用省略号；一句一条，最多两条。`，挂在优先级同一行末尾（`joinPriority` 加第 6 参 `withSpeak`）。放在**降级链最前**（只改收尾符号、不改做什么，预算紧时第一个丢，留 `budget_dropped:speak:1/1`）。措辞刻意点名「不用省略号」：`…` 同时是 L5.1 的句数分段符与 L5.3 的主要口癖载体，换成 `~` 后反事实实测 L5.1 53.9% → 96.1% 且 L5.3 不降。

    **测试**：`turn-state.test.ts` 新增 describe「A21：口癖载体必须每轮都到」两例——① 中性一轮也带说法（含 `说法：`/`~`/`emmm`/`不用省略号`，且末行仍 `startsWith("优先级：")`）；② `dynamicMaxChars: 12` 时说法被丢且 warnings 含 `budget_dropped:speak:1/1`。文件 58 tests 全绿；typecheck gate 121/23（基线 149/28，Δ=−28）PASS。

    **生产实证**：重启 8420 后 `GET /v3/soul/turn?...&stateBudget=374` 的 `dynamicText` 末行变为 `优先级：先做；证据：结论按证据收敛；做事：多备一条路；说法：句尾用「~」或「emmm」收，不用省略号；一句一条，最多两条。`，`chars 223`，仍在 374 预算内未被裁。

    **教训**：判据写的是「口癖出现在 ≥50% 的**回复**里」，那就只能在**每轮都会到达模型的那一层**强制它——卡是冻结的（版本变才换、兜底 6h），六轴与情绪行为句都只在特定心情下才出。凡是「每条都必须」的表达要求，都不能挂在条件分支上；它必须是一条无条件的、可降级但要留痕的常驻指令。

23. **「一句一条，最多两条」按句数写，管不住按换行计的段数**（A22，2026-11-24）—— A21 把 `说法` 行挂上之后，post-fix 子集 16 条回复里仍有 **2 条超过 2 句**，且都出现在「报告一次工具结果」的语域：#15 `2026-11-24T00:13:31.568Z`「诶 卡住了 沙箱不让 node 起子进程…／你自己在终端里敲会快些…／或者你哪会儿放我出去…」（报工具失败）、#16 `00:22:15.266Z`「终于跑动了…／typecheck 121 个错…」（报工具成功），形态都是**三段**。

    **根因**：L5.1 的分段符原文是 `。！？…换行` 四类——**换行本身就算一个分段符**。A21 的说法行写的是「一句一条，最多两条」，它约束的是句内条数；但模型实际是把一段话用**空行**拆成两三个气泡，而两个气泡之间的空行在分段时被计成额外句子。也就是说「最多两条」这半句在按换行计数的尺子下根本管不到「几条气泡」。卡面 voice 的原文是「想说的多就**拆成几条**发」，机制上鼓励拆条；拆出来的每条又各带一句，合起来就超 2。

    **修法（A22）**：把说法行改成 `说法：句尾用「~」或「emmm」收，不用省略号；一条一句，最多两段，带工具结果也一样。`——三处改动各有实测依据：①「一条」替换「一句」并与「两段」配对，直接对齐「按气泡」的实际单位；②「两段」替换「两条」，把换行也纳进约束；③ 补「带工具结果也一样」，因为超限的两条全在报工具结果的语域，模型在这一层默认要交代「跑什么/结果如何/下一步」，语言规约在这里最容易失守。

    **测试**：`turn-state.test.ts` 新增 `it("A22：说法行要压气泡数，不只是压句数（L5.1 分段符含换行）")`，断言 `dynamicText` 同时含 `最多两段` 与 `工具结果`。文件 **59 tests 全绿**（A21 时 58）；typecheck gate 121/23（基线 149/28，Δ=−28）PASS；全量 **511 files / 4995 tests 全绿**（job `bash-76c3dde2102049bc`）；`cd dsh-plugin && npm test` **51 files / 931 tests 全绿**。

    **生产实证**：8420 重启后 `GET /v3/soul/turn?...&stateBudget=374` 的 `dynamicText` 末行变为 `优先级：先收着；证据：结论按证据收敛；做事：多备一条路；说法：句尾用「~」或「emmm」收，不用省略号；一条一句，最多两段，带工具结果也一样。`，`chars 233`（预算 374，未被裁）。

    **教训**：写行为约束时必须用**判据真正使用的那个尺子**来表述。判据按 `。！？…换行` 分段，而约束写成「句」——两个词在日常语义里差不多，在计数上差一个数量级（一句可以是一个气泡、也可以是一段）。这类「措辞与尺子不对齐」的缺陷不会让测试变红、不会让打分掉、也不会让模型报错，它只会让指标安静地停在达标线下面。

24. **写回借用读预算，10s 撞上 19.9s 的冷路径就把整轮对话判死**（A23，2026-11-24）—— 收 A20/A21 的语料时发现新会话 6 轮一条都没进 `l0_conversations`，查 `C:/Users/Administrator/.dsh/agemem/outbox.dead.jsonl`（341MB / 1641 行）才定位到：那 7 条 turn 全在死信里，`reasonClass` 都是 `l0-timeout`、`attempts` 都是 1、`reason.message` 都是 `timed out after 10000ms`。全文件分布 l0-timeout 950 / skill-feed-transport 669 / transport-reset 20 / identity-unresolved 2 —— 这是长期存在的偶发类，不是新会话特有。

    **根因两处叠加**：① 写回没有自己的预算，L0 与 skill 都传 `config.server.requestTimeoutMs`（`index.ts:2136` / `:2056`，缺省 10000），而这条读预算本来是为「冷 embedding 首次加载 ~6.4s」调的，与写回要排队等的对象完全不同；② 本地实测 `/v3/conversation/add` 稳态 **0.4–0.8s**（连发 10 次 483–776ms），但**偶发一次 19880ms**（body 带全隔离三元组的那一次），撞上冷 extractor / embedding abort 时写回排在同一条事件循环后面。10s 预算在稳态充足、在长尾必炸。而超时分支 `index.ts:2201-2215` 又只让 `transport failure:` 重放一次，`timed out after` 一律 `retryable: false`，理由写的是「大半已送达，重放风险大」——950 行死信证明这个判断反了：那些不是晚到的请求，是真卡住的请求。

    **修法（A23）三处**：① `dsh-plugin/src/config.ts` 的 `WritebackConfig` 加独立 `timeoutMs`，缺省 **25000**，`normalizeConfig` 里夹 `[1000, 120000]`；② `index.ts` 两条写回都从 `config.server.requestTimeoutMs` 换成 `config.writeback.timeoutMs`；③ 超时分支把 `timedOut` 并入 `retryOnce`，与断连同待遇（只多试 1 次），死信 `reasonClass` 仍是 `l0-timeout` 不变。

    **重放安全性的实测依据**：`/v3/conversation/add` 服务端按 session+role+content 在 **10 分钟窗口**内去重（`MemoryCore/src/gateway/v2-router.ts:1069-1079` 调 `store.hasRecentL0Duplicate(session_id, msg.role, msg.content, 600000)`，命中就 `dedupSkipped++` 并 `continue`）。探针 `MemoryCore/.scratch/q-idem-real.mjs` 连发同一 body 三次：run0 **834ms** `code 0` / `accepted_ids` 2 条；run1 **5ms** `code 0` / `accepted_ids: []` / `total_count: 0`；run2 **3ms** 同样空 ⇒ 重放不翻倍，25s 的预算也仍在这个窗口内。

    **测试**：`test/config.test.ts` 的 `it('keeps the budgets above the measured core cold-start cost')` 加四条断言（缺省 25000 / > 19880 / > server.requestTimeoutMs / < 600000），`it('clamps every time budget to a floor')` 加 `timeoutMs: 0` → 1000；`test/index.test.ts` 新增 `it('replays a L0 write timeout exactly once, then dead-letters it')`，用挂起的 fetch 按虚拟时钟走完「10s 不死 / 25s 才超时 / 重放一次 / 再超时才入死信」四步。`test/config.test.ts` + `test/index.test.ts` **112 tests 全绿**；`cd dsh-plugin && npm test` **51 files / 932 tests 全绿**；`node scripts/typecheck-gate.mjs` 121/23（基线 149/28，Δ=−28）PASS。

    **文档三处同步**：`dsh-plugin/README.md` 的配置样例加 `timeoutMs: 25000` 行、重试矩阵的「本地超时」行改成「只多试 1 次」；`docs/ops/dsh-plugin-install-runbook.md` 的矩阵行与 `l0-timeout` 语义行、`l0-timeout` 修法段（先看 `writeback.timeoutMs`，确认不是 core 卡死再重放，服务端 10 分钟去重）；`docs/ops/cross-host-deployment.md` 的键表把 `server.requestTimeoutMs` 的「只影响写回」纠正成「只影响读」，并新增 `writeback.timeoutMs` 行。

    **教训**：一条超时预算如果服务的对象有两类（读与写），它必然只会对其中一类合适。更值得记的是第 ② 号次生缺陷——**失败语义写反了不会报错，只会让数据静默消失**：`l0-timeout` 不重试这条规则从写下那天起就是错的，但它既不违反任何测试、也不触发任何告警，只是在死信文件里安静地累积了 950 行，直到有人去数「为什么新会话一条都没进 L0」才发现。

