# TDB 记忆栈五层数据结构与查询接口存档

> 生成日期：2026-11-21 | 仓库：`D:\TDB\td-agemem`（TDB 自进化记忆系统）
> 取证方式：直接读源码（`MemoryCore/src`、`MemoryKnowledge/src`、`dsh-plugin/src`、`docs/`），行号均为仓库根相对路径。
> 标注约定：**未找到** = 全仓检索零命中；**已删除** = 历史上存在、当前代码不再创建。

---

## 0. 五层与物理落盘

| 层 | 语义 | 主要实现 | 物理载体 | 服务 / 端口 |
|---|---|---|---|---|
| ① 记忆层 | L0 原始对话 → L1 抽取记忆 → L2 场景块 → L3 人格文件 | `MemoryCore/src/core/{store,record,recall,scene,conversation}` | SQLite 主库（`l0_*/l1_*` + vec0 + fts5）+ 文件（`conversations/*.jsonl`、`scene_blocks/*.md`、`persona.md`） | MemoryCore gateway :8420（前缀 `/v3`） |
| ② Wiki 层 | LLM 生成的 wiki 页 + FTS/向量/图索引 | `MemoryKnowledge/src/engines/wiki` | 元数据 `knowledge.db`（`knowledge_wiki` 等 5 表）+ 每 wiki 一个 `index.db` + 正文 `.md` | MemoryKnowledge :8421（前缀 `/v3`） |
| ③ CodeGraph 层 | 仓库代码符号图 | `MemoryKnowledge/src/engines/code` + 外部包 `@colbymchenry/codegraph` | `knowledge_code_graph` 表 + 每图一个外部索引目录 | 同上 |
| ④ Skill 层 | 可复用技能（SKILL.md + 附件） | `MemoryCore/src/core/skill` | `skills` 表（多版本）+ `skill_fts` + `skill_vec` + 对象存储 `skills/<id>/v<n>/files/` | MemoryCore :8420（`/v3/skill/*`） |
| ⑤ 灵魂人格层 | 八层 persona + 6 轴状态 + 事件底座 + 情绪/关系/目标 | `MemoryCore/src/core/soul`、`core/person` | 30+ 张 `soul_*` 表 + `meta_agent_persona`（表单声明） | MemoryCore :8420（`/v3/soul/*`） |

**分层载体一句话结论**：L0/L1 是 SQLite 表（含 vec0 向量与 fts5 索引），L2/L3 是**文件**（md）+ profile 同步记录，**L4 不存在**；soul 层是与 L0–L3 并列的第二套 SQLite 表族；Wiki/CodeGraph 在独立服务与独立库。

**服务间关系**：

```
MemoryCore（metadata 权威 + 资产注册 + 薄转发）
  entity_knowledge(knowledge_id, type='wiki'|'code-graph', service_url, team_id)
        │
        ▼
MemoryKnowledge :8421 —— knowledge.db（knowledge_wiki / knowledge_code_graph / 2 张 audit / llm_binding）
        │                   每 wiki index.db（wiki_fts/page_meta/graph_edge/source/wiki_vec）
        │                   每 code_graph 外部 codegraph 项目目录
        ▼  /v3/tools/list + /v3/tools/call（按 knowledge_id 路由到资源自己的 service_url）
dsh-plugin：<knowledge_tools> / <team-wiki> / <available_skills> / <persona-card> / <soul-feeling> 注入段 + 工具
```

---

## 1. ① 记忆层（MemoryCore）

### 1.1 表 / 实体清单

来源：`core/store/sqlite.ts`（主 DDL）、`core/store/soul-event-ddl.ts`、`core/store/soul-person-ddl.ts`、`core/skill/skill-store-ddl.ts`、`metadata/store/sqlite-adapter.ts`。

| # | 表名 | 类别 | 载体 | 主键 / 唯一性 | 证据 |
|---|---|---|---|---|---|
| 1 | `embedding_meta` | 向量元数据 | 表 | `key` PK | sqlite.ts:910 |
| 2 | `l1_records` | L1 记忆行 | 表 | `record_id` PK | sqlite.ts:982 |
| 3 | `l1_links` | L1 图边 | 表 | `(source_id,target_id,type)` PK | sqlite.ts:1164 |
| 4 | `l1_archive` | L1 归档 | 表 | `record_id` PK | sqlite.ts:1179 |
| 5 | `core_memory` | 身份槽 | 表 | 唯一索引 `(slot,team,user,agent)` | sqlite.ts:1197 |
| 6 | `l1_vec` | L1 原文向量 | vec0 | `record_id` PK | sqlite.ts:1633 |
| 7 | `l1_fact_vec` | 事实短语向量通道 | vec0 | `record_id` PK | sqlite.ts:1642 |
| 8 | `l0_conversations` | L0 原始消息 | 表 | `record_id` PK | sqlite.ts:1756 |
| 9 | `l0_vec` | L0 向量 | vec0 | `record_id` PK | sqlite.ts:1850 |
| 10 | `l0_fts` | L0 全文 | fts5 | — | sqlite.ts:2172 |
| 11 | `l1_fts` | L1 全文（25 列） | fts5 | — | sqlite.ts:2161 |
| 12 | `entity_teams` / `entity_users` / `entity_agents` / `entity_tasks` / `entity_knowledge` | 实体元数据 | 表 | 各自 id PK | sqlite.ts:1936/1949/1962/1976/1994 |
| 13 | `memory_audit` | 变更审计（L1/L2/L3） | 表 | `audit_id` PK | sqlite.ts:2047 |
| 14 | `memory_prompts` / `memory_prompt_settings` / `memory_prompt_setting_logs` / `memory_generation_refs` | 提示词与生成溯源 | 表 | 各自 id PK | sqlite.ts:2074/2091/2106/2126 |
| 15 | `meta_*` 一套（`meta_users` … `meta_config_params`，含 `meta_agent_persona`） | 管理面板元数据 | 表 | 各自 PK | metadata/store/sqlite-adapter.ts:131-308 |
| 16 | `skills` / `skill_fts` / `skill_vec` | Skill 域 | 表/fts5/vec0 | `row_id` PK；`UNIQUE(skill_id,version)` | skill-store-ddl.ts:22/72/93 |
| 17 | `soul_*` 30 余表 | 灵魂人格域 | 表 | 见 §4 | sqlite.ts:1216-1601、soul-event-ddl.ts、soul-person-ddl.ts |

**已删除的表**：`core_pending`（提案/人工采纳通道，2026-11-07 下线）、`core_values`（S8 删除，价值改落 `soul_values`）。证据：sqlite.ts:1613-1615、:6955、types.ts:1181-1183。
**不存在的表**：`l2_*` / `l3_*` / `l4_*`（全仓 `CREATE TABLE ... l[234]_` 零命中）。

### 1.2 字段明细

#### 1.2.1 `l1_records`（L1 主表 · 召回主单位）

DDL：sqlite.ts:982-1003；幂等 ALTER：:1009-1098；索引：:1133-1156、:1624-1626。

| 字段 | 类型 | 约束 / 默认 | 作用 |
|---|---|---|---|
| `record_id` | TEXT | PK | 记忆 id；普通行=内容派生 id，事实行=父 id 或 `父id#f<n>` |
| `content` | TEXT | NOT NULL | 正文（事实行存父 turn 原文，事实短语在 `metadata.fact_phrase`） |
| `type` | TEXT | DEFAULT `''` | `persona`/`episodic`/`instruction`/`work_fact`/`work_task`/`work_method`/`work_artifact` |
| `priority` | INTEGER | DEFAULT 50 | 0–100；`-1` = 严格全局指令 |
| `scene_name` | TEXT | DEFAULT `''` | 场景名（出参映射为 `background`） |
| `session_key` / `session_id` | TEXT | DEFAULT `''` / `'default'` | 会话聚合键 / 会话 id |
| `team_id` / `user_id` / `agent_id` / `task_id` | TEXT | `'default'`（task 为 `''`） | 四轴隔离 |
| `version` | INTEGER | DEFAULT 0 | 每写一次 +1（降敏不 bump） |
| `timestamp_str` / `timestamp_end` | TEXT | DEFAULT `''` | 事件区间锚 / 右端 |
| `created_time` / `updated_time` | TEXT | DEFAULT `''` | 落库时刻 / 内容最后改写（L2 增量游标） |
| `metadata_json` | TEXT | DEFAULT `'{}'` | 见 §1.2.2 |
| `occurred_at` | TEXT | DEFAULT `''` | 事件发生时刻 |
| `valid_start` / `valid_end` | TEXT | DEFAULT `''` | 双时态效期；`valid_end` 非空 = 已软失效（**不硬删**） |
| `certainty` | TEXT | DEFAULT `'observed'` | `observed` / `inferred` |
| `valence` / `arousal` / `significance` | REAL | NULL | 情感效价 −1..1 / 唤醒 0..1 / 显著度 0..1 |
| `sensitivity` | TEXT | DEFAULT `'none'` | `none`/`health`/`finance`/`relationship`，**注入门**（不参与排序） |
| `importance` | TINYINT | **无 DEFAULT** | 1–10；NULL=未评分（NULL 时降权门永不命中） |
| `source_message_ids` | TEXT | DEFAULT `'[]'` | 行级溯源：L0 `record_id` 数组 |

**已删除列**：`timestamp_start`（ADR-0025 C3）、`source`（ADR-0025 C2）。死索引 `idx_l1_ts_start/end` 已 DROP。

#### 1.2.2 `l1_records.metadata_json` 关键子字段

| 子字段 | 语义 | 证据 |
|---|---|---|
| `fact_of` / `fact_index` | 事实行的父记忆 id / 组内序号 | fact-row.ts:31,33 |
| `fact_key` | `factKeyOf(subject,predicate,attribute?)`，同属性旧行定位键 | fact-row.ts:38；supersession.ts:117 |
| `fact_value` / `fact_phrase` | 本行事实值 / 自足短语（注入用） | fact-row.ts:43,49 |
| `subject` / `predicate` / `cardinality` | 三元组三要素；`single`/`multi`（multi 永不失效） | fact-row.ts:34-36 |
| `attribute_key` | （entity,attribute）归一幂等键（B1/P6） | consolidation/attribute-key.ts:2 |
| `recall_count` / `last_recalled_at` | 召回统计（抗遗忘 boost 输入） | sqlite.ts:8055-8108 |
| `importance_source` / `importance_manual_reason` | 人工重要度标记与理由（追加，不覆盖 LLM 理由） | v2-router.ts:1569-1570 |
| `coreRefs` | 价值锚引用（召回加成） | memory-search.ts:107-116 |

#### 1.2.3 `l0_conversations`

sqlite.ts:1756-1768。字段：`record_id` PK、`session_key`、`session_id`、`team_id`、`task_id`、`user_id`、`agent_id`、`role`(user/assistant)、`message_text`、`recorded_at`(ISO)、`timestamp`(epoch ms)、`classification`（`'unclassified'` 默认；#83 入口单点定源：real/artifact/echo/scaffold/dup/unknown）。

#### 1.2.4 向量与全文索引

| 表 | 形态 | 维度 | 距离 | 附列 | 证据 |
|---|---|---|---|---|---|
| `l1_vec` | `vec0(record_id PK, embedding float[dim], updated_time)` | 运行时 `dimensions` | cosine | updated_time | sqlite.ts:1633 |
| `l1_fact_vec` | 同形（#137 W1 事实通道） | 同上 | cosine | updated_time | :1642 |
| `l0_vec` | `vec0(record_id PK, embedding float[dim], recorded_at)` | 同上 | cosine | recorded_at | :1850 |
| `skill_vec` | `vec0(skill_id PK, embedding float[__DIM__])` | 模板替换 | cosine | — | skill-store-ddl.ts:92 |

- 三张记忆向量表**仅 `dimensions>0` 时创建**（`provider='none'` → dim=0 → 不建表）：sqlite.ts:1631-1648、config.ts:1505-1509。
- 生产维度 **2048**（`doubao-embedding-vision`，`tdai-gateway.yaml:417-429`）；`embedding_meta` 记录 provider/model/dimensions，任一变化 → drop 向量表 + 需重建索引（sqlite.ts:910-974）。
- KNN：`SELECT record_id, distance FROM l1_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance`（:1733-1747）；写入 = delete+insert（vec0 无 ON CONFLICT）。
- `l1_fts` 25 列：仅 `content` 索引（jieba 分词），其余 24 列 `UNINDEXED`（含 soul 9 列 occurred_at/valid_start/valid_end/certainty/valence/arousal/significance/sensitivity/importance，见 soul-columns.ts:3-23）。`l0_fts` 仅 `message_text` 索引。

#### 1.2.5 图 / 归档 / 身份槽

| 表 | 字段 | 约束 |
|---|---|---|
| `l1_links` | `source_id`, `target_id`, `type` DEFAULT `'similar'`, `strength` REAL DEFAULT 1.0, `created_at` | PK `(source_id,target_id,type)`；索引 source / target |
| `l1_archive` | `record_id` PK, `data`（整行 JSON）, `archived_at`, `reason`, `team_id`/`user_id`/`agent_id` DEFAULT `'default'` | 索引 `archived_at` |
| `core_memory` | `slot`, `content`, `source`, `version` DEFAULT 1, `updated_at`, 三租户列 | 无单列 PK；复合唯一索引 `idx_core_memory_tenant(slot,team,user,agent)` |

`l1_links.type` 受控词表**六值**：`derived_from` / `similar` / `part_of` / `conflict` / `evolve` / `evolved_from`（CONTEXT.md:38，`causal` 已剔除）。
`core_memory.slot` 取值：`identity` / `self_identity` / `strict_rule`（`core_value` 已退役）。

#### 1.2.6 文件形态实体（L2 / L3 / L0 JSONL）

`ProfileRecord`（L2/L3 同步实体，core/store/types.ts:479-495）：`id`（`profile:v1:<sha256(scope+type+filename)>`）、`type`(`l2`|`l3`)、`filename`、`content`/`contentMd5`、`teamId`/`agentId`、`userId`/`sessionId`（新写入留空）、`version`/`createdAtMs`/`updatedAtMs`。

| 实体 | 位置 | 结构 |
|---|---|---|
| L2 场景块 | `scene_blocks/*.md` + 索引 `.metadata/scene_index.json` | `SceneBlockMeta{created,updated,summary,heat,keywords?}` + 正文，META 分隔符 `-----META-START-----`/`-----META-END-----`（scene-format.ts:7-26） |
| L3 人格 | `persona.md` + 备份 `.backup/persona/persona.<i>.md` | 自由文本；写前 `escapeXmlTags(stripSceneNavigation(content).trim())` |
| L0 流水 | `conversations/YYYY-MM-DD.jsonl` | `L0MessageRecord{sessionKey,sessionId,userId?,agentId?,taskId?,recordedAt,id,role,content,timestamp}`（l0-recorder.ts:46-60） |

路径常量（storage/types.ts:250-282）：`persona.md`、`scene_blocks/`、`conversations/`、`records/`、`.metadata/`、`.metadata/scene_index.json`、`.backup/`。

### 1.3 数据间关系

| 关系 | 实现 | 证据 |
|---|---|---|
| session → turn → fact row | 无外键；L0 `session_key/session_id` 聚合，L1 同键归属；事实行 `metadata.fact_of` 指父 turn，0 号行沿用父 id | sqlite.ts:1756；fact-row.ts:29-33,160 |
| L1 → L0 原话 | `source_message_ids`（JSON 数组）→ `/v3/conversation/by-ids` 回读 | sqlite.ts:1098；conversation-by-ids.ts:1-14 |
| 事实行 ⇄ 父 turn 折叠 | 读侧去 `#f<n>` 后缀；按 `fact_of` 折叠回 turn 计预算 | fact-row.ts:165；recall/fact-turn.ts |
| 图边 | `l1_links` 六值 type + strength；`getNeighbors`/`getPath` 做 BFS（maxHop ≤3） | sqlite.ts:2596,2791 |
| L1 ⇄ 向量 / FTS | 同 id；**改主表必须双写 FTS**（`setL1Sensitivity`/`invalidateL1` 均双写），删主行须三删向量 | sqlite.ts:8181-8211、:8261-8300 |
| 写时失效（supersession） | `computeSupersessions` 按 (subject,predicate) 单值键找旧值，`valid_end` = 新值 turn 时间戳；`mergeOpsEarliestValidEnd` 取最早 | supersession.ts:129,188 |
| 软失效三态 | `validityStateOf`：`future`/`expired`/`active`（解析失败一律 active）；策略 `off|hard|soft`，`SOFT_VALIDITY_PENALTY=0.5` | validity-policy.ts:57,92,135 |
| 身份槽 | `core_memory.slot∈{identity,self_identity,strict_rule}`，`version++` 单槽演进；`format='narrative'` 时折叠为虚拟槽 | v2-router.ts:2527-2576 |

### 1.4 HTTP 接口（全部 POST，前缀 `/v3`）

路由机制：`DATAPLANE_HANDLERS`（v2-router.ts:541-575）+ `routeTable`（:577-588）；`/v3` 严格隔离闸门 `collectV3Missing`（:181-201，缺 team/agent/user → 422）；白名单 `V3_ALLOWED_SUBPATHS`（:210-251，30 项）。handler 签名统一 `(body, auth, requestId, deps)`，**不按 HTTP method 分支**（soul 读面 GET 在 server.ts 另注册）。

#### 1.4.1 L0（原始会话）

| 路由 | 入参 | 返回 | 关键行为 |
|---|---|---|---|
| `/conversation/add` | `session_id` 必填、`messages` 1..100：`{id?,version?,role,content(1..8192),timestamp?,recorded_at?,classification?}`、四轴 | `{accepted_ids[],accepted_versions[]（同序，新建 v1）,total_count}` | D-8 注入块守卫（400 `INJECTED_BLOCK`）；配额 4291；F-DUP-1 窗口去重 |
| `/conversation/query` | `session_id?`、`limit?`(20,1..100)、`offset?`、`time_start/end?` | `{messages[],total}` | 优先 `queryL0Paginated`，回落全量+内存过滤（上限 1000） |
| `/conversation/count` | `session_id?`、时间窗 | `{total}` | `countL0`；其后死代码 |
| `/conversation/search` | `query` 必填 1..2048、`limit?`(5,≤100)、`session_id?`、时间窗 | `{messages[{...item,score}]}` | 搜索 filter **不含 sessionId**（全局搜索） |
| `/conversation/delete` | `message_ids?`(≤5000)/`session_ids?`(≤100)/`session_id`(deprecated) | `{deleted_count}` | 作用域 `(team,user,agent,task)` 不含 session |
| `/conversation/by-ids` | `ids` ≤100（去重保序） | `{items[{id,role,content,timestamp,session_key,session_id,team_id,user_id,agent_id,task_id}]}` | 老 store 无 `queryL0ByIds` → **503**（fail-loud） |

#### 1.4.2 L1（记忆原子）

| 路由 | 入参 | 返回 | 关键行为 / 错误码 |
|---|---|---|---|
| `/atomic/query` | `limit?`(20,1..100)、`offset?`、`type?`、`time_start/end?`、四轴 | `{items:AtomicDetail[],total}` | 不含 sessionId；时间过滤按 `occurred_at` |
| `/atomic/count` | `type?`、时间窗、四轴 | `{total}` | `countL1` |
| `/atomic/search` | `query` 1..2048、`limit?`(5,≤100)、`type?`、时间窗、`time_point?` | `{items[{...detail,score}]}` | 透传 fusion/validity/factChannel/rerankWeights；**HTTP 路与钩子路必须同配置源** |
| `/atomic/by-ids` | `ids` 1..100 | `{items[{...L1SearchResult, archived:boolean}]}` | 行级租户过滤（sessionId 不过滤） |
| `/atomic/update` | `id`、`content` ≤8192、`background?` | `{id,version,updated_at}` | 404/403；soul 8 列 + sensitivity + importance + source_message_ids 必须原样透传 |
| `/atomic/importance` | `id`、`importance` 1..10 整数、`reason?` | `{id,importance,version,...}` | 写 `metadata.importance_source='manual'`；content 未变则不重算 embedding |
| `/atomic/sensitivity` | `id`、`sensitivity`∈{none,health,finance,relationship}、`expect` **必填 CAS**、`reason?` | `{id,sensitivity,previous,version,sensitivity_source}` | 501/409(CAS 未命中)/503；**不 bump version**；主表+fts 双写 |
| `/atomic/invalidate` | `record_id`、`valid_end?`(默认 now)、`mode?`(invalidate|restore) | `{id,version,valid_end}` | **顺序硬约束：upsertL1 先、invalidateL1 后**；restore 写 `valid_end=''` |
| `/atomic/delete` | `ids` 1..5000（去重） | `{deleted_count}` | filter 不带 sessionId；逐条落 `memory_audit{action:'delete'}` |
| `/atomic/neighbors` | `id` 必填、`types?`、`maxHop?`(clamp 1..3)、`maxN?`(clamp 1..50) | `{neighbors[{id,type,strength,hop,content?,occurred_at?,valid_start?,valid_end?,certainty?,valence?,arousal?,significance?}]}` | store 无能力 → 200 空数组；scope 不含 session |
| `/atomic/path` | `startId`、`endId` 必填、`maxHop?`(默认 3,≤3)、`types?` | `{startId,endId,path:[...]|null}` | 无 `getPath` → `path:null`（不 500） |
| `/atomic/archive/list` | `limit?`(100,≤500)、`offset?` | `{items[{record_id,archived_at,reason,content,occurred_at?,team_id,user_id,agent_id}],total}` | `total` 是**本页长度** |
| `/atomic/archive/restore` | `id` | `{ok:true,id}` | 失败 → 404（不泄漏跨租户存在性） |

**`AtomicDetail` 出参**（单一源 `gateway/atomic-query-fields.ts:30-74`）：`id, type, content, background(=scene_name), version, team_id?, user_id?, agent_id?, task_id?, created_at(=created_time), updated_at(=updated_time ?? timestamp_end), occurred_at, valid_start, valid_end, certainty, valence, arousal, significance, metadata?(parse), scene_name, priority, session_key, session_id, timestamp_str, timestamp_end, timestamp_start(=timestamp_str), event_end_at, sensitivity, importance?(NULL→undefined 不伪造 0), source_message_ids[]`。
**`AtomicSearchHit` 差异**：多 `score`；**不含** session_key/session_id/timestamp_str/timestamp_end（搜索 SELECT 面没有这些列）。

#### 1.4.3 召回 / L2 / L3 / 核心记忆

| 路由 | 入参 | 返回 | 关键行为 |
|---|---|---|---|
| `/recall` | `query` **必填非空**、`maxResults?`(正整数)、`time_point?`(ISO) | `{block, meta{conclusionCount,experienceCount,sessionReused,layered,soulVersion?,mood?,perfMs,degraded:'fts'|null,l1Ms,ftsMs}}` | 开关 `memory.recall.v3Recall.enabled` 缺省 false → **404**；504 超时；`degraded` 非 null = 向量腿被截止 |
| `/scenario/ls` | `path_prefix?` | `{entries[{path,summary,version,team_id,agent_id,created_at,updated_at}],total}` | 无分页；目录条目 version=0、path 补尾斜杠 |
| `/scenario/read` | `path`（safePath） | `{path,content,version,team_id,agent_id,created_at,updated_at}` | 文件不存在 → **200 + content:null** |
| `/scenario/write` | `path`、`content`、`summary?` | `{path,updated_at,version,team_id,agent_id}` | **文件必须已存在**（否则 404，无 upsert）；写盘 → `syncProfileToVdb('l2')` → 重建索引 |
| `/scenario/rm` | `path` | — | 删除场景块 |
| `/scenario/count` | `path_prefix?` | `{total}` | 优先 `countProfiles({type:'l2'})` |
| `/core/read` | 无 | `{content,version,team_id,agent_id,created_at,updated_at}` | 读 `persona.md`，不存在 → 200 + `content:null` |
| `/core/write` | `content` | 同上 | 写前 escapeXmlTags；audit L3/update |
| `/core/count` | `{}` | `{total}` | 文件存在 1/0 或 `countProfiles` |
| `/core-memory/read` | `format?:'narrative'`、`include_retired?` | `{slots[{slot,content,source,version,updated_at}]}` | tenant 兜 `'default'`（不允许缺省=跨租户）；**写面已退役**（2026-11-07 墓碑） |

#### 1.4.4 `IMemoryStore` 关键内部方法（core/store/types.ts:988）

`init` / `isDegraded` / `getCapabilities` / `close` / `upsertL1` / `deleteL1` / `deleteL1Batch` / `deleteL1Expired` / `countL1` / `queryL1Records` / `getAllL1Texts` / `searchL1Vector` / `searchL1Fts` / `upsertL0` / `deleteL0` / `deleteL0Expired` / `countL0` / `queryL0ForL1` / `queryL0GroupedBySessionId` / `getAllL0Texts` / `searchL0Vector` / `searchL0Fts` / `reindexAll` / `isFtsAvailable`。

sqlite 后端补充：`searchL1Vector(q, topK=5, _text?, filter?)`（过取 `ZERO_VEC_BUFFER=10` 补偿零向量）、`searchL1FactVector`、`getNeighbors(id,types?,maxHop=1,filter?)`、`getPath(start,end,maxHop=3,types?,filter?)`、`readCore(tenant?)`、`setL1Sensitivity`（CAS+双写）、`invalidateL1`、`invalidateL1ByFactKey(filter,factKey,validEnd)`、`bumpRecallCount`、`deleteL1Expired`（>80% 比例保护）、`listArchived(limit,offset,tenant)`、`queryL0ByIds`。

#### 1.4.5 写入侧与召回核心（可直接 import）

| 导出 | 说明 | 证据 |
|---|---|---|
| `writeMemory(params)` | `{memory, decision, baseDir, sessionKey, sessionId?, taskId?, teamId?, userId?, agentId?, logger?, vectorStore?, embeddingService?, storage?, writePolicy?}` → `MemoryRecord|null`；action='skip' → null | l1-writer.ts:330-375 |
| `contentMemoryId(content,{teamId,userId,agentId})` | 内容派生幂等 id | l1-writer.ts:397 |
| `DEFAULT_WRITE_POLICY` | `factKey{enabled:true,mode:'channel',maxFactChars:240,maxFacts:5}`、`supersession{enabled:true}`、`factRows{enabled:true}` | write-policy.ts:101-113 |
| `planFactRows` / `factRowMetadata` / `parentTurnIdOf` / `factKeyOf` | 事实行规划与元数据 | fact-row.ts:109/173/165；supersession.ts:117 |
| `computeSupersessions` / `mergeOpsEarliestValidEnd` | 写时失效 | supersession.ts:129/188 |
| `executeMemorySearch(args)` | 全参：`query,limit,type?,scene?,filter?,scoreThreshold(默认0),nativeMinRRF(0),vectorStore,embeddingService,neighborExpand,excludeInvalidated('soft'),validityNow,emotionSalienceWeight,ageDecay,timeProxFallbackEnabled,timeWindow,coreRefBoost(0.05),timeBoost/recencyBoost/sigWeight/inferredPenalty/reinforcementWeight/moodBoost,importancePenalty,graphMinStrength(0.5)/graphDiscount(0.6)/pprDamping(0.85)/pprTopK(10)/pprIterations(30),sceneBoost(0.04),factChannel,fusion,validitySoftPenalty(0.5),queryEmbeddingCacheTtlMs(60000),queryExpansion,exploreSlot(true),rerankWeights` | memory-search.ts:943-1075 |
| `cachedQueryEmbedding` | key=`serviceId\0query\0JSON(opts)`；TTL 60s，容量 200，失败不缓存 | memory-search.ts:911-937 |
| `filterByValidity` / `gateSensitivityForInjection` / `formatSearchResponse` / `applyCompositeRerank` / `applyExploreSlot` | 过滤/门控/格式化/重排 | :1884/1908/1781/828/842 |

---

## 2. ②③ Wiki 层 & CodeGraph 层（MemoryKnowledge）

### 2.1 表 / 实体清单

| # | 实体 | 类型 | 主键 | 所属库 |
|---|---|---|---|---|
| 1 | `knowledge_wiki` | 表 | `wiki_id` | knowledge.db |
| 2 | `knowledge_code_graph` | 表 | `code_graph_id` | knowledge.db |
| 3 | `knowledge_wiki_audit` | append-only 审计 | `id` AUTOINCREMENT | knowledge.db |
| 4 | `knowledge_code_graph_audit` | 审计 | `id` AUTOINCREMENT | knowledge.db |
| 5 | `llm_binding` | per-service LLM 绑定 | `service_id` | knowledge.db |
| 6 | `wiki_fts` | fts5 | —（`page_id` UNINDEXED） | 每 wiki `index.db` |
| 7 | `page_meta` | 表 | `page_id` | 同上 |
| 8 | `graph_edge` | 表 | `(source_id,target_id)` | 同上 |
| 9 | `source` | 表 | `filename` | 同上 |
| 10 | `wiki_vec` | vec0（`D>0` 才建） | `page_id` | 同上 |
| 11 | `CodeGraphStructureNode/Edge` | 内存结构（外部包） | `id` | codegraph 索引目录 |
| 12 | `entity_knowledge` | core 侧资产注册 | `knowledge_id` | MemoryCore 主库 |

**没有 chunk 表**：分块只在摄取时内存里（chunker.ts:70-95），向量按 `page_id` 存。

### 2.2 字段明细

#### `knowledge_wiki`（db/schema.ts:55-95，DDL db/client.ts:83）

`wiki_id`(PK, `wiki-[0-9a-z]{8}`)、`service_id`、`team_id`、`name`、`source_type`（`'git'` 才支持 sync/refetch）、`source_url`、`branch`（默认 main）、`path_include`/`path_exclude`（正则）、`owner_user_id`、`user_id`、`agent_id`、`task_id`、`visibility`(默认 `'team'`，仅落库无查询分支)、`status`(默认 `'draft'`)、`internal_status`、`sync_error`、`page_count`、`service_url`、`summary`、`enabled`(1)、`stale`(0)、`version`(INT，对外 string)、`last_sync_at`、`created_at`/`updated_at`、`deleted_at`。

索引：唯一 `(service_id,team_id,name) WHERE deleted_at IS NULL`；`(service_id,team_id,status)`。

#### `knowledge_code_graph`（db/schema.ts:18-51）

`code_graph_id`(PK, `cg-[0-9a-z]{8}`)、`service_id`、`team_id`、`repo_name`、`repo_url`、`branch`、`commit_hash`、`owner_user_id`/`user_id`/`agent_id`/`task_id`、`visibility`、`status`(默认 `'pending'`，**无 draft**)、`internal_status`、`sync_error`、`stats_json`（`{files,nodes,edges}`）、`service_url`、`summary`、`version`、`last_sync_at`、时间列、`deleted_at`。

索引：唯一 `(service_id,team_id,repo_url,branch) WHERE deleted_at IS NULL`。

#### 审计表 / `llm_binding`

审计：`id`、资产 id、`service_id`、`version`、`action`、`user_id`/`agent_id`、`detail`、`created_at`；查询按 `version desc, id desc` + limit/offset。
`llm_binding`：`service_id` PK、`mode`(`'custom'` 默认；`'proxy'` 已退场，`'byo'` 是 custom 别名)、`api_key`、`model`、`base_url`、`enabled`、`updated_at`。

#### 每 wiki `index.db`（engines/wiki/index-db.ts）

| 表 | 字段 | 说明 |
|---|---|---|
| `wiki_fts` | `page_id` UNINDEXED, `title_tok`, `content_tok`, `tokenize='unicode61 remove_diacritics 0'` | 中文 bigram 在 JS 预分词 |
| `page_meta` | `page_id` PK, `title`, `type`, `rel_path`, `snippet` | 正文在磁盘 .md，不入库 |
| `graph_edge` | `source_id`, `target_id`（复合 PK） | wikilink 有向边，多跳 BFS |
| `source` | `filename` PK, `sha256`, `size`, `status`(uploaded|ingested|failed), `created_at`/`updated_at`, `last_modified_by`, `ingested_at`, `ingest_error` | 增量同步基线 |
| `wiki_vec` | `page_id` PK, `embedding float[N]` cosine, `updated_time`, `content_sha` | 维度不符/缺 content_sha → DROP 重建；失败降级纯 FTS |

连接池 `POOL_MAX=300`，WAL、`busy_timeout=5000`、`cache_size=-2000`、`synchronous=NORMAL`。

#### CodeGraph 节点 / 边（engines/code/bridge.ts）

`CodeGraphStructureNode{id,kind,name,qualifiedName,filePath,language,startLine,endLine,signature,isExported}`（多别名兼容，:86-97）；
`CodeGraphStructureEdge{source,target,kind,line}`（:99-104）；`ListGraphResult{nodes,edges,total,truncated}`（:106-118）。

### 2.3 枚举

| 枚举 | 取值 |
|---|---|
| `SyncStatus` | `pending` / `processing` / `ready` / `failed` |
| `WikiStatus` | SyncStatus + `draft`（code-graph 不用） |
| wiki `internal_status` | `ingesting` / `rebuilding-index` / `scanning` / `failed`（git 前置 fetching/cloning/filtering） |
| code_graph `internal_status` | `cloning` / `fetching` / `indexing` / `failed` |
| `AuditAction` | `ingest` / `ready` / `failed` / `delete` / `create` |
| wiki 页类型 | `source, entity, concept, comparison, query, synthesis, thesis, methodology, finding`；`HIDDEN_TYPES={query}`；`NON_EMBED_TYPES={index,schema,purpose,overview,log}` |
| codegraph 默认 node kind | `file`, `class`, `function`；search.kind 入参：`function,method,class,interface,type,variable,route,component` |
| codegraph 默认 edge kind | `calls`, `imports`, `contains` |
| `files.format` | `tree` / `flat` / `grouped` |
| `language` | **未找到枚举**（上游透传字符串） |

### 2.4 关系

| 关系 | 结论 |
|---|---|
| Wiki 与 CodeGraph 共享库 | **是**：同 `knowledge.db`，仅表不同 |
| 索引是否共用 | **否**：Wiki=每 wiki 一个 `index.db`；CodeGraph=每图一个外部 codegraph 项目目录 |
| 维度层级 | `service_id`（header）→ `team_id`（body）→ 资产；wiki 幂等键 `(service,team,name)`，cg 幂等键 `(service,team,repo_url,branch)` |
| 物理隔离 | `{dataRoot}/{service_id}/{team_id}/{asset_id}/` |
| 与记忆层关系 | core 只存指针与发现面（`entity_knowledge`）；core 做 team 归属校验与跨 wiki 合并 |
| 召回如何引用 | 注入面 `<knowledge_tools>` 列资源；检索面 `knowledge_search` → core `/v3/knowledge/list` → 直连 8421 `/tools/list`、`/tools/call` |
| 跨 wiki 分数可比性 | 8421 的 `score` 是**每 wiki 归一不可比**；core 用 `absScore`（向量 1/distance）作唯一合并刻度 |
| 读可用性 | `ready` 可读；`draft` 不可读；`pending/processing/failed` 且 `last_sync_at≠null` 可读旧索引 |

### 2.5 接口

#### Wiki（routes/wiki.ts，头 `x-tdai-service-id` 必填）

| 路径 | 入参 | 返回 |
|---|---|---|
| `/wiki/create` | `name` 必填、`team_id` 必填、`source_type?`、`source_url?`(git 必填)、`branch?`、`path_include?`、`path_exclude?` | `WikiDetail`；existed?200:201 |
| `/wiki/get` | `wiki_id` | `WikiDetail` |
| `/wiki/list` | `team_id`、`status?`、`limit?`=20、`offset?`=0 | `{items[],total}`（updated_at desc） |
| `/wiki/delete` | `wiki_ids[]` ≤100 | `{deleted_ids[],failed[{id,reason}]}` |
| `/wiki/ingest` | `wiki_id`、`team_id` | 202 `{wiki_id,status}`；busy→409；无源文件→400 |
| `/wiki/sync` | 同上 | 非 git 源 400；成功 202 |
| `/wiki/update-meta` | `name?`/`summary?` 至少一 | `WikiDetail` |
| `PATCH /wiki/:id/source` | `source_url/branch/path_include/path_exclude/enabled` | `WikiDetail`，实际变更置 stale |
| `/wiki/:id/test` | — | `{reachable,branches[],error?}` |
| `/wiki/:id/refetch` | — | 复用 sync |
| `DELETE /wiki/:id` | — | `{deleted}` |
| `/wiki/raw/ls` | `raw/read` | `raw/write` | `raw/rm` | `filenames[]`≤50 / `files[{filename,content}]`≤10、单文件≤512KB、总≤5MB | `{items}`；超限 413 |
| `/wiki/page/ls` | `page/read` | `page/write` | `page/rm` | `refs[]`≤20 / `pages[{ref,content}]`≤20、单页≤512KB | `{items}`；穿越 400 |
| `/wiki/graph` | `wiki_id`、`limit?`1..200、`offset?`、`community?` | `{nodes,edges,communities,total,truncated}`；≤200 节点且未传 limit 给全图 |
| `/wiki/search` | `query`、`wiki_id` 必填、`limit?`=20、`hop?`0..5、`decay?`0..1、`minScore?` | `{results,links,count}`；不可读→全空 |

#### CodeGraph（routes/code-graph.ts）

| 路径 | 入参 | 返回 |
|---|---|---|
| `/code-graph/create` | `repo_url` 必填、`branch?`=main、`repo_name?`、`team_id` | `CodeGraphDetail` |
| `/code-graph/list` | `status?`、`limit?`=20、`offset?`=0 | `{items[],total}` |
| `/code-graph/get` | `code_graph_id` | `CodeGraphDetail` |
| `/code-graph/update-meta` | `repo_name?`/`summary?` | `CodeGraphDetail` |
| `/code-graph/sync` | `code_graph_id` | 202；busy→409 |
| `/code-graph/delete` | `code_graph_ids[]`≤100 | `BatchDeleteResult` |
| `/code-graph/graph` | `code_graph_id`、`kinds?`、`edgeKinds?`(默认 calls/imports/contains)、`limit?`≤200 默认 80、`offset?` | `{nodes,edges,total,truncated}` |
| `/code-graph/{search,explore,callers,callees,impact,node,status,files}` | 见下表 | `{text,isError}`（非 ready → 空且 false；isError→HTTP 500） |

查询动作入参：`search{query*,kind?,limit?1..100=10}`、`explore{query*,maxFiles?1..200=12}`、`callers/callees{symbol*,limit?1..200=20}`、`impact{symbol*,depth?1..10=2}`、`node{symbol*,includeCode?=false,file?,line?}`、`status{}`、`files{path?,pattern?,format?=tree,includeMetadata?=true,maxDepth?}`。未声明字段一律拒绝 `unexpected field: <k>`。

#### 工具面（routes/tools.ts）

`/tools/list`：`{knowledge_id}` → `{knowledge_id,type,name,summary,status,tools[{name,description,params}]}`。
`/tools/call`：`{knowledge_id,tool_name,params}` → `data`；非白名单 403。
Wiki 8 工具：`get_info`、`search{query*,limit=20}`、`list_pages`、`read_page{refs*}`、`wiki_fetch{doc_path?,title?,section?}`、`get_graph`、`list_raw`、`read_raw{filenames*}`（`wiki_fetch` 单次 ≤4000 字符）。
CodeGraph 9 工具：`get_info`、`search`、`explore`、`callers`、`callees`、`impact`、`node`、`status`、`files`。

#### core 侧薄转发

| 路径 | 入参 | 返回 |
|---|---|---|
| `/v3/knowledge/list` | `team_id` 必填、`type?`、`knowledge_ids?`≤200、`pagination?{limit≤1000,offset}` | `{items,total}` |
| `/v3/knowledge/create` | `knowledge_id,type,service_url,url,name,summary(≤256),team_id,...` | 资产 |
| `/v3/knowledge/get` | `update` | `delete` | `knowledge_id`（team 不匹配 403） | 资产 |
| `/v3/wiki/list` | `team_id`、`user_id?`、`limit`1..16、`offset` | `{serviceId,teamId,total,wikis[],meta{source,tookMs,failed[],skipped[]}}` |
| `/v3/wiki/search` | `query`1..1024、`team_id`、`wiki_ids?`≤16、`top_k?`1..20、`per_wiki_limit?`、`min_score?`0..10 | 跨 wiki 聚合结果 + meta（注意：8421 同名路由是**单 wiki**） |

#### 运维面

`GET /v3/auto-sync/status` → `{running,activeSyncs,queueLength,scanning,config}`；`POST /v3/auto-sync/trigger` → `{triggered,...}`；`/v3/admin/settings/get|set|revectorize`；`/v3/llm-binding/set|status|list`；`GET /health`。
鉴权：`KNOWLEDGE_SERVICE_KEY` 为空则全放行；只读白名单免鉴权；其余要求 `Authorization: Bearer <key>`。

---

## 3. ④ Skill 层（MemoryCore `/core/skill`）

### 3.1 表 / 实体清单

| # | 实体 | 形态 | 主键 / 唯一性 | 证据 |
|---|---|---|---|---|
| S1 | `skills` | SQLite 表（一 skill 一版本一行） | `row_id` PK；`UNIQUE(skill_id,version)`；`is_head=1` 标记当前版 | skill-store-ddl.ts:21-65 |
| S2 | `skill_fts` | fts5 虚表 | —（`skill_id` UNINDEXED） | :71-83 |
| S3 | `skill_vec` | vec0 虚表（`dimensions>0` 才建） | `skill_id` PK | :92-97 |
| S4 | 附件对象 | 对象存储目录，非表 | 物理键 `skills/<skill_id>/v<version>/files/<相对路径>` | skill-resource-store.ts:5,15-18 |
| S5 | `skill_manifest`（逻辑） | `manifest_json` 列 | — | skill-store-ddl.ts:37；types.ts:234-240 |
| S6 | `meta_assets`（资产登记，跨层） | 元数据表 | `asset_id === skill_id` | skill-handlers.ts:295-325；skill-core-sink.ts:17-87 |

**明确不建的表**（skill-store-ddl.ts:11-14）：`skill_bindings` / `task_skill_drafts` / `task_floating_skills` / `task_fixed_skills` / `skill_resources` / `assets` / `task_asset_bindings`。

### 3.2 `skills` 字段明细

DDL：`MemoryCore/src/core/skill/skill-store-ddl.ts:21-65`。

| 字段 | 类型 | 约束 / 默认 | 作用 |
|---|---|---|---|
| `row_id` | TEXT | PRIMARY KEY | 行主键（TCVDB 时代遗留：唯一性靠 row_id，非 skill_id）skill-core.ts:259-267 |
| `skill_id` | TEXT | NOT NULL | 逻辑标识，`skl-` + 12 位 base62（skill-core.ts:232-235） |
| `version` | INTEGER | NOT NULL，`UNIQUE(skill_id,version)` | 版本号，1 起 |
| `is_head` | INTEGER | NOT NULL DEFAULT 1 | 当前版本标记；FTS 只索引 head |
| `user_id` | TEXT | NOT NULL | 租户维度 1/4 |
| `owner_agent_id` | TEXT | NOT NULL | 租户维度 2/4（归属 agent） |
| `team_id` | TEXT | NOT NULL | 租户维度 3/4（隔离主键） |
| `task_id` | TEXT | NOT NULL DEFAULT `''` | 租户维度 4/4，写工具落审计列（skill-tools.ts:56-61） |
| `name` | TEXT | NOT NULL，≤64，正则小写+连字符 | 名称；(team,agent,name,head) 唯一 |
| `description` | TEXT | NOT NULL DEFAULT `''`，≤1024 | 一行摘要，注入与检索用 |
| `content` | TEXT | NOT NULL，BODY ≤50000 | SKILL.md 全文（含 YAML frontmatter） |
| `content_hash` | TEXT | NOT NULL | md5（skill-versioning.ts:24-26），幂等判据 |
| `manifest_json` | TEXT | NOT NULL DEFAULT `'[]'` | 附件清单 JSON |
| `storage_dir` | TEXT | NOT NULL | 逻辑存储目录键（物理前缀 `skills/`） |
| `status` | TEXT | NOT NULL DEFAULT `'active'` | `active` / `archived`（types.ts:231） |
| `metadata_json` | TEXT | NOT NULL DEFAULT `'{}'` | 扩展元数据 |
| `created_at_ms` / `updated_at_ms` | INTEGER | NOT NULL | 毫秒时间戳 |

索引（:48-64）：`uniq_skills_team_agent_name_head(team_id,owner_agent_id,name) WHERE is_head=1 AND status='active'`、`idx_skills_team_head`、`idx_skills_owner_head`、`idx_skills_user`、`idx_skills_skill_version(skill_id,version DESC)`、`idx_skills_task_audit(task_id,created_at_ms DESC)`。

### 3.3 附件 manifest 元素与资源读写

| 字段 | 类型 | 约束 | 来源 |
|---|---|---|---|
| `path` | string | 相对 `files/` 的 UNIX 路径 | types.ts:234-240 |
| `size_bytes` | number | ≥0（整包 ≤50MB 断言） | 同上；skill-versioning.ts:126-129 |
| `mime_type` | string | 缺省 `guessMime(path)` | skill-resource-store.ts:117 |
| `is_executable` | boolean | 缺省 false；`allowExecutable` 默认关 | :119-120 |

`SkillResourceReadResult` = `{path,content,encoding,size_bytes,mime_type,is_executable,version}`（:37-45）；`DEFAULT_MAX_RESOURCE_SIZE_BYTES=5_000_000`、`DEFAULT_MAX_SKILL_TOTAL_BYTES=50_000_000`（:17-18），超限抛 `RESOURCE_TOO_LARGE`（:82-115）。

### 3.4 frontmatter 契约（skill-format.ts）

| 键 | 必填 | 约束 | 说明 |
|---|---|---|---|
| `name` | 是 | ≤64，`NAME_REGEX` | 与 `input.name` 不一致 → `INVALID_FRONTMATTER`（skill-core.ts:252-257） |
| `description` | 是 | ≤1024 | 一行摘要 |
| `category` | 否 | — | 分类 |
| `created_at` / `updated_at` | 否 | — | 时间戳 |
| `source` | 否 | 仅 `auto` \| `manual` | 来源 |
| `resources` | 否 | 元素类型 ∈ `{text,executable,binary}`（:31） | 资源声明 |

YAML 位于首个三横线围栏与下一个围栏之间（:11-22）；解析错误码 `"missing frontmatter"` / `"missing closing fence"` / `"YAML parse error"`（:44-130）；`validateSkillFile` 校验正则与长度（:136-150）。

### 3.5 数据关系

| 关系 | 端点 | 基数 | 机制 | 证据 |
|---|---|---|---|---|
| 版本链 | `skills` 行 ↔ 同 `skill_id` 其它行 | 1:N | `(skill_id,version)`；`is_head=1` 唯一 | skill-store-ddl.ts:45,48-49 |
| 索引同步 | head 行 → `skill_fts` / `skill_vec` | 1:1（仅 head） | FTS 回填 skill-store.ts:241-262；vec 写前校验维度 :713-714 | 同左 |
| 正文 vs 附件 | `skills.content` → `files/<path>` | 1:N | `manifest_json` 是唯一清单 | skill-resource-store.ts:5,15-16 |
| skill ↔ 资产 | `skills` → `meta_assets` / `meta_agent_fixed_assets` | 1:1 / 1:N | `asset_id === skill_id`，幂等 `ensureSkillAsset` | skill-handlers.ts:102-109,295-325 |
| skill ↔ memory | 无外键 | — | skill 不挂 L1 行；抽取来源经 `/skill/conversation/add` 入队，产物回写 `skills` | skill-handlers.ts |

### 3.6 HTTP 接口（全部 POST，`/v3/skill/*` 免 auth 分组）

zod schema：`MemoryCore/src/gateway/skill-schemas.ts`；转发：`skill-handlers.ts:1139-1155`。

| 路径 | 入参 | 返回 |
|---|---|---|
| `/v3/skill/create` | `{…idFields, name 1..64, content min1, resources? ≤100, metadata?}`；`agent_id` 必带 `team_id` | skill 行 + 自动登记资产 |
| `/v3/skill/update` | `{skill_id, expected_version ≥1 必填, content min1}` | 新版本 |
| `/v3/skill/patch` | `{skill_id, expected_version, old_string min1, new_string(可空), replace_all?}` | 新版本 |
| `/v3/skill/delete` | `{skill_id, expected_version}` | 归档 |
| `/v3/skill/get` | `{skill_id, version?, include_content?, include_manifest?}` | 单版本 |
| `/v3/skill/get-by-name` | `{team_id, agent_id, skill_name 1..64, user_id?, task_id?, version?, include_*}` | 单版本 |
| `/v3/skill/list` | `{…idFields, filters{owner_agent_id?, name_prefix? ≤64, status?[active,archived]}, pagination{limit 1..1000, offset ≥0}}` | 分页列表 |
| `/v3/skill/search` | `{query 1..2048, top_k 1..50?, mode[bm25,embedding,hybrid]?, scope:'team'?}` | 命中列表 |
| `/v3/skill/versions` | `{skill_id}` | 版本列表 |
| `/v3/skill/files/write` | `{…idFields, skill_id, expected_version, files 1..100}` | manifest 更新 |
| `/v3/skill/files/remove` | `{…idFields, skill_id, expected_version, paths 1..100}` | manifest 更新 |
| `/v3/skill/files/read` | `{…idFields, skill_id, version?, path min1, encoding?}` | `{path,content,encoding,size_bytes,mime_type,is_executable,version}` |
| `/v3/skill/export` | `{skill_id, version?, format:'zip'?}` | zip |
| `/v3/skill/listing` | `{…idFields, query? ≤2048, char_budget 0..64000}`（缺省 8000） | `{mode:"full"\|"search", listing, hits[{skill_id,version,name}]}` |
| `/v3/skill/extract` | `{space_id, user_id/team_id/agent_id（不含竖线）, session_id?, task_id? ≤128, messages 1..500, reason? ≤500, options{max_iterations 1..64?}}` | 抽取任务 |
| `/v3/skill/conversation/add` | `{session_id, space_id, user_id, team_id, agent_id, task_id? ≤128, messages 1..500}` | 入队 |
| `/v3/skill/conversation/force-archive` | `{space_id, user_id, team_id, agent_id, session_id 必填, reason? ≤2000, task_id?}` | 归档 |

错误码映射（skill-handlers.ts:6-21）：`40001`(frontmatter/path)、`40301`(not owner)、`40302`(team mismatch)、`40401`(not found)、`40901`(version stale)、`41301`(resource too large)、`42201`(duplicate name)、`42202`(patch not unique)、`42203`(frontmatter invalid)、`50301`(storage/queue)、`50302`(llm)、`50001`(other)。

### 3.7 工具面

| 工具 | 开关 | 入参 | 返回 |
|---|---|---|---|
| `skill_search` | 读工具恒发 | `query` 必填；`top_k` 默认 10，max 50 | `{i}. {name} [{skill_id} v{version}] score={x}` + ≤160 字摘要 |
| `skill_view` | 同上 | `skill_id?` / `name?`（至少一）、`version?` | 含 `content` + `manifest` |
| `skill_files_read` | 同上 | `skill_id*, path*, encoding('utf-8'\|'base64')?, version?` | 正文（超 20000 截断） |
| `skill_extract` | 同上 | `reason?` | `'skill extract: {status}'` + `task_id=` |
| `skill_create` | 写，需 `skill.allowLlmWrite` | `name≤64, content, description?, resources[]≤100` | `'created {name} [id v1] (version 1)'` |
| `skill_update` / `skill_patch` / `skill_delete` | 同上 | 见上表 HTTP 同形 | 新版本描述 / 归档结果 |
| `skill_files_write` / `skill_files_remove` | 同上 | `skill_id, files[]≤100` / `paths[]≤100` | manifest 结果 |
| 内部 Review Agent 工具 | `core/skill/skill-tools.ts`（**刻意不暴露 delete 与 files_remove**） | 见 :64-119 | 抽取流程用 |

### 3.8 关键常量

| 常量 | 值 | 含义 |
|---|---|---|
| `storeBackend` | `"sqlite"`（固定） | TCVDB 退役 |
| `routing.mode` | `'bm25'` 缺省 | `bm25`/`embedding`/`hybrid` |
| `hybridAlpha` | 0.3 | 混合检索权重 |
| `searchTopK` | 20（插件侧默认 10） | 检索条数 |
| `charBudgetPercent` | 0.01 | listing 字符预算占比 |
| `prefixSkillsLimit` | 20 | 抽取前缀最多铺几条 |
| `extraction.enabled` | `false` | 自动抽取默认关 |
| `maxIterations` | 16 | 抽取 agent 迭代上限 |
| `archiveBytes` | 40960 | 派生压缩各阈值 |
| `FTS_CONTENT_MAX` | 4000 | FTS 索引正文截断 |
| `NAME_MAX / DESCRIPTION_MAX / BODY_MAX` | 64 / 1024 / 50000 | frontmatter 长度 |
| `versionTtlDays` / `KEEP_RECENT` | 0（关闭）/ 3 | 版本清理 |
| `worker.concurrency` / `extractLockTtlMs` | 60（env）/ 600000 | 抽取 worker |
| 插件 `skill.headPackChars` | 8000（夹 0..64000） | `<available_skills>` 段预算 |
| 插件 `skill.maxResultChars` | 20000 | 工具返回截断 |
| 插件 `skill.allowLlmWrite` | `false` | 六个写工具默认不发 |

---

## 4. ⑤ 灵魂人格层（MemoryCore `/core/soul` + `/core/person`）

### 4.1 表 / 实体清单

| # | 实体 | 形态 | 定义位置 | 语义 |
|---|---|---|---|---|
| P1 | `soul_persona` | 表（条目层） | sqlite.ts:1300-1321 + soul-event-ddl.ts:613-618 | 八层条目 + `method` 沉淀池；state/weight/证据/效期 |
| P2 | `soul_trait_state` | 表（单行/租户） | sqlite.ts:1328-1336 | 6 轴状态向量 + 种子态 |
| P3 | `soul_trait_label` | 表 | sqlite.ts:1340-1357 | 中文标签视图 + 方向向量 + 状态机 |
| P4 | `soul_ledger` | 表（**append-only**） | sqlite.ts:1358-1384 | 每次结论变更一行 |
| P5 | `soul_gate_stats` | 表 | sqlite.ts:1388-1401 | 门拒计数 |
| P6 | `soul_snapshots` | 表 | sqlite.ts:1216-1229 | 渲染全文 + content_hash + parent_hash |
| P7 | `soul_state` | 表（单行/租户） | sqlite.ts:1260-1291 | 情绪/心境积分态 + 观测列双通道 |
| P8 | `soul_episodes` | 表 | sqlite.ts:1405-1476 | 事件底座（分歧/纠正/拍板/取舍） |
| P9 | `soul_emotions` | 表 | sqlite.ts:1484-1521 | PAD 情绪记录 |
| P10 | `soul_promises` / `soul_promise_events` | 两表 | sqlite.ts:1530-1542 / :1546-1557 | 承诺台账 + 流转流水 |
| P11 | `soul_person` | 表 | soul-person-ddl.ts:14-26 | 人物实体 |
| P12 | `soul_person_relation` | 表 | soul-person-ddl.ts:47-64 + soul-event-ddl.ts:594-601 | 三元组关系边 |
| P13 | `soul_person_state` | 表 | soul-event-ddl.ts:208-224 | 对某人的四维态度 |
| P14 | `soul_events` 及派生表 | 表族 | soul-event-ddl.ts:42-199 | 结构化事件底座 |
| P15 | `meta_agent_persona` | 元数据表（**非 soul 表**） | metadata/store/sqlite-adapter.ts:197-210 | 用户「声明」人格（表单） |
| P16 | `soul_self_model` / `soul_calibration` / `soul_mood_state` / `soul_narrative` / `soul_values` / `soul_gate_log` / `soul_dilemma` / `soul_working_state` / `soul_goals` | 表 | soul-event-ddl.ts:256-519 | 自我模型/校准/慢心境/叙事/价值/闸门日志/两难/工作态/目标 |

**已删除**：`core_values`（S8，2026-11-07）、`core_pending`（提案通道下线）。证据：sqlite.ts:782,1209,6906；forgetting-worker.ts:90,136,191；v2-router.ts:3261。

### 4.2 字段明细

#### 4.2.1 `soul_persona`

| 字段 | 类型 | 约束 / 默认 | 作用 |
|---|---|---|---|
| `item_id` | TEXT | PK 之一 | `layer + 内容哈希` 派生（types.ts:46-87） |
| `team_id` / `user_id` / `agent_id` | TEXT | PK 其余三段，DEFAULT `'default'` | 租户 |
| `layer` | TEXT | NOT NULL | 九层之一 |
| `text` | TEXT | NOT NULL | 条目正文（单句取舍） |
| `state` | TEXT | DEFAULT `'active'` | `active`/`degraded`/`frozen`/`merged` |
| `weight` | REAL | DEFAULT 0.5，0..1 | 注入权重 |
| `evidence_json` | TEXT | — | 证据 id 数组 |
| `days_json` | TEXT | — | 证据日 `YYYY-MM-DD[]` |
| `origins_json` | TEXT | — | `user`/`tool`/`l1`/`episode`/`soul`/`model` |
| `created_at` / `updated_at` / `last_evidence_at` | TEXT | — | 后者只前进到最新证据本身时间（worker.ts:1176-1185） |
| `merged_into` | TEXT | 可空 | 合并目标（墓碑） |
| `aliases_json` | TEXT | — | 别名 |
| `contradictions` | INTEGER | DEFAULT 0 | 矛盾计数（≥2 触发 freeze） |
| `drift_json` | TEXT | — | 漂移历史（`driftHistorySize=7`） |
| `meta_json` | TEXT | — | 层专用：boundary 的 scope/triggerExample、values 的 dilemma、voice 的 fewShot |
| `confidence` | REAL | DEFAULT 0.5 | §4.10 追加 |
| `epistemic` | TEXT | DEFAULT `'inferred'` | `observed`/`inferred`/`assumed` |
| `source_event_ids_json` | TEXT | — | 溯源事件 |
| `projection_version` | TEXT | — | 投影版本 |
| `valid_from` / `valid_to` | TEXT | 可空 | `valid_from` 一经写下不再前推，`valid_to` 可回写 NULL（sqlite.ts:3757-3759） |

索引 `idx_soul_persona_tenant(tenant,layer,state)`（sqlite.ts:1318-1321）。
**单写者**：`commitSoulPersona`（sqlite.ts:3734）——条目 upsert + 账本同事务。

#### 4.2.2 `soul_trait_state` / `soul_trait_label`

| 表 | 字段 | 类型 | 默认 | 作用 |
|---|---|---|---|---|
| `soul_trait_state` | `(team_id,user_id,agent_id)` | TEXT | PK | 租户 |
| | `axis_json` | TEXT | `'[0,0,0,0,0,0]'` | 6 轴状态，每维 [-1,1] |
| | `seed_state_json` | TEXT | 同上 | 种子态（判 `drifted`） |
| | `updated_at` | TEXT | — | 最后漂移时刻 |
| `soul_trait_label` | `(tenant_id,label)` | — | PK | 标签唯一 |
| | `definition` / `gloss` / `anchor` | TEXT | — | 定义/一句话解释/行为锚 |
| | `direction_json` | TEXT | `'[0,0,0,0,0,0]'` | 标签方向向量（与 6 轴同序） |
| | `evidence` | INTEGER | 0 | 证据计数（>0 才进 `/trait-state`） |
| | `status` | TEXT | `'active'` | `active`/`dormant`（60 天退役） |
| | `first_seen` / `last_seen` | TEXT | — | 首末出现 |
| | `aliases_json` | TEXT | — | 别名 |
| | `protocol_version` | TEXT | `'v1'` | 判据协议版本 |

#### 4.2.3 `soul_ledger`（append-only）

字段：`entry_id` PK、三租户列、`at`、`trigger`、`layer`（可空，`SoulLayer` 或 `'all'`）、`item_id`、`action`、`before_hash`/`after_hash`、`gates_json`、`reason`、`evidence_json`、`prompt_version`/`model`、`before_json`（变更前整条快照，回滚靠它）、`protocol_version`。

**action 枚举**（types.ts:309-356）：`admit` / `reject`(deprecated) / `update` / `merge` / `reclassify` / `degrade` / `freeze` / `revive` / `contradict` / `rollback` / `drift` / `budget_omit` / `invalidate` / `arbitrate` / `retire` / `cadence` / `alert`。
索引 `idx_soul_ledger_tenant(team,user,agent,at)`；读面按 `at DESC, entry_id DESC`，`limit` 夹 [1,1000]（sqlite.ts:3995-4009）。

#### 4.2.4 `soul_snapshots`

`id` PK AUTOINCREMENT、三租户列、`ts`、`content_hash`（FNV-1a 32 位，soul-assembler.ts:66-73）、`payload_json`、`"trigger"` DEFAULT `'render'`、`version` DEFAULT 0、`parent_hash`、`reason_detail`、`slots_json` DEFAULT `'{}'`。索引 `idx_soul_snapshots_tenant_ts`。
写入语义：同 hash 零落行不刷版本号（sqlite.ts:6792-6795）；**无 TTL、无 prune**（生产已 1619 行）。

#### 4.2.5 人物三表

| 表 | 关键字段 | 说明 |
|---|---|---|
| `soul_person` | `person_key` PK（`p_` 前缀）、三租户、`platform`/`platform_id`（partial 唯一）、`display_name`、`aliases_json`、`merged_into`（墓碑）、`created_at`/`updated_at`、`profile_at`/`profile_record_id` | merged_into 非空即已合并，不进列表 |
| `soul_person_relation` | `rel_id` PK、`subj_key`/`pred`/`obj_key`/`obj_name`、`inverse_pred`、`direction`(`out`/`in`/`mutual`)、`quote`/`record_id`、`valid_from`/`valid_to`、`event_id`、`status` CHECK(`active\|ended\|disputed\|unverifiable`)、`tense` CHECK(`present\|past`)、`confidence` 0.5、`visibility` `'shared'`、`ended_by_event_id` | `valid_to IS NULL` = 现行边 |
| `soul_person_state` | PK `(person_key,tenant)`、`trust`/`affinity`/`respect`/`obligation` REAL 0..1 默认 0.5、`boundaries_json`、`model_json`、`last_interaction_at`、`evidence_event_ids_json`、`confidence`、`updated_at` | 对某人四维态度 |

#### 4.2.6 `soul_state` / `soul_episodes` / `soul_emotions`

| 表 | 关键字段 | 说明 |
|---|---|---|
| `soul_state` | `valence`/`arousal`/`top_value`/`turn_seq`/`updated_at`；`baseline_valence`/`baseline_arousal`/`sample_count`；`dominance`/`baseline_dominance`；`emotion_object`/`emotion_label`/`emotion_intensity`/`emotion_at`；**观测列** `observed_valence`/`observed_arousal`/`observed_at` | 积分列只由 worker 写、观测列只由 l1-extractor 写（docs/soul-self-maintenance.md:28-42） |
| `soul_episodes` | `episode_id`(`ep-<hash>`)/`at`/`day`/`kind`/`title`≤80/`object`≤48/`participants_json`/`user_stance`/`agent_stance`/`agent_stance_full`≤400/`cost`/`outcome`/`outcome_full`/`valence`/`arousal`/`intensity`0..1/`affect_source`/`evidence_json`/`session_id`/`quote_json`(text≤160)/`signals_json`/`layers_json`/`archived_at`/`mood_integrated_at`/`persons_json` | `kind ∈ {divergence,correction,decision,value_conflict,affect,praise,complaint,pressure,resignation,work}` |
| `soul_emotions` | PK `(episode_id,tenant,template_version)`；`object`/`label`/`valence`/`arousal`/`dominance`/`intensity`/`appraisal_json`/`appraised_at`/`agency`/`confidence`/`object_person`/`event_id`/`goal_id`/`dimensions_json` | 24 个模板各带半衰期（emotion.ts:174-229） |

#### 4.2.7 `meta_agent_persona`（表单「声明」人格）

| 字段 | 类型 | 默认 | 作用 |
|---|---|---|---|
| `agent_id` | TEXT | PRIMARY KEY | 一 agent 一行（**无 user_id 列**） |
| `team_id` | TEXT | NOT NULL | 团队 |
| `name` / `pronoun` / `self_image` / `voice` / `purpose` | TEXT | `''` | 名字/代词/自画像/说话方式/使命（上限 20/200/400/60） |
| `traits_json` | TEXT | `'[]'` | `[{label,weight}]`；方向由 SEED_LABELS 推导，不存第二份 |
| `redlines_json` | TEXT | `'[]'` | `[{text,active,created_at,source?}]`；退役只置 `active=false` |
| `schema_version` | INTEGER | 1 | 版本 |
| `fingerprint` | TEXT | `''` | 指纹 |
| `updated_at` | TEXT | NOT NULL | 更新时间 |

### 4.3 八层与六轴

#### 4.3.1 八层 + `method` 沉淀池

| 层 | 注入 | 预算 chars | 单条目 chars | maxItems | 单句形态上限 | 语义 |
|---|---|---|---|---|---|---|
| `voice` | 是 | 600 | 160 | 7 | 120 | 「我」的语体（第三人称画像被 `voice_self_missing` 拒收） |
| `identity` | 是 | 400 | 160 | 7 | 90 | 我是谁 |
| `self` | 是 | 600 | 160 | 8 | 120 | 自我认知/自我承诺（需 self 证据） |
| `values` | 是 | 320 | 160 | 7 | 110 | 价值取舍（需 dilemma） |
| `boundary` | 是 | 2600 | 160 | 40 | 120（`redlineMaxChars`） | 红线/边界（逐条不可协商） |
| `relationship` | 是 | 900 | 160 | 12 | 110 | 与具体人的关系史 |
| `narrative` | 是 | 300 | 160 | 7 | 160 | 叙事章（禁方法论，`narrative_method`） |
| `human` | 是 | 600 | 160 | 12 | 120 | 人物档案字段（**只由** profile-distiller.ts 写，`human_writer_removed` 拒收人格产线写入） |
| `method` | **否** | 0 | 160 | 64 | ∞ | 「被拒为人格」的方法论沉淀池 |

合计预算 6320；`SOUL_LAYERS` types.ts:14-26、`INJECTED_LAYERS` :30-39、`layerBudget`/`layerMaxItems`/`layerItemChars` :433-467。

#### 4.3.2 六轴（traits.ts）

| # | 轴名 | 中文 | 范围 | 高锚（>0.5 显现） | 低锚 |
|---|---|---|---|---|---|
| 1 | `warmth` | 亲和 | [-1,1] | 先问再做、改口时安抚、照顾节奏 | 只谈事、不给缓冲 |
| 2 | `agency` | 主导 | [-1,1] | 先给结论、主动推进、自己定方案 | 等指令、只执行 |
| 3 | `rigor` | 严谨 | [-1,1] | 重跑核对、报数、验到对上 | 凭印象、漏步骤 |
| 4 | `openness` | 开放 | [-1,1] | 换方案、试新路、接受反例 | 守成、只走熟路 |
| 5 | `stability` | 稳定 | [-1,1] | 被指出后仍平稳 | 防御、急躁、情绪化 |
| 6 | `boundary` | 守界 | [-1,1] | 主动交底、承认没做、不越权 | 虚报、甩锅、越界 |

**向量列序即此顺序，禁止重排**；加轴必须升 `AXIS_VERSION`（当前均 `"v1"`，traits.ts:18-27）。

#### 4.3.3 漂移算子（trait-drift.ts）

| 规则 | 表达式 / 值 |
|---|---|
| 净票压缩 | `s_j = tanh(net_j / 3)` |
| 更新 | `state ← clamp(state + α·s_j, -1, 1)`，`α=0.02` |
| 死区 | `|net_j| < 2` 不动（`TRAIT_MIN_NET`） |
| 单 tick 步长帽 | 每轴 `|Δ| ≤ 0.05`，超限**整轴拒绝**记 `reason:"step_exceeded"` |
| L1 帽 | `Σ|state_j| ≤ 0.5`，超限按比例向零缩放保方向并标 `l1Clamped` |
| 票粒度 | 一 episode 每轴最多 1 票（`TRAIT_BURST_CAP=1`） |
| 只投新事件 | 只认 `opts.newEpisodeIds` |
| 标签合并 | 余弦 ≥ 0.85（`TRAIT_LABEL_MERGE_SIM`） |
| 标签上卡 | `act ≥ 0.5`（`TRAIT_LABEL_SHOW`），Top 5 |
| 标签退役 | 60 天无证据 → `dormant` |

#### 4.3.4 persona card v13 九块与 declared/observed

| # | 块 id | 标题 | 单块上限 | 允许被丢 | 主要来源 |
|---|---|---|---|---|---|
| 1 | `firstLook` | 第一眼 | 220 | **永不丢** | declared（表单）+ identity |
| 2 | `life` | 生活 | 260 | 先丢 | human/narrative |
| 3 | `character` | 性格 | 400 | 至少保留两条行为锚 | traits 标签 + self |
| 4 | `voice` | 说话 | 220 | identity 超限时先丢 | voice 层 + fewShot |
| 5 | `us` | 我们 | 320 | 降到 2 行 | relationship + 人物档案 |
| 6 | `now` | 现在 | 220 | 降到 2 行 | soul_state/mood |
| 7 | `memory` | 记得 | 300 | 降到 2 行 | episode/承诺 |
| 8 | `boundaries` | 边界 | 230 | **永不丢**（含红线） | declared 红线 + boundary 层 |
| 9 | `recent` | 最近的变化 | 230 | **最先丢** | 账本/漂移 |

整卡 `CARD_V13_MAX_CHARS=2480`，目标 1900–2250；卡尾 `<!-- persona-card v="13" hash="…" -->`；`CARD_READER_NOTE` 五条读法常量。

| 维度 | declared（声明） | observed（观测） |
|---|---|---|
| 数据来源 | `meta_agent_persona`（名字/形象/说话/使命/红线）+ `soul_persona.layer ∈ {boundary,values,narrative}`（`DECLARED_LAYERS`） | episode 派生的 voice/self/relationship/human |
| 置信 | `high`（**即使被 freeze**，历史缺陷来源） | 按证据量 medium/low |
| 名字 | 只认 `meta_agent_persona.name` | 无；「观察」三级已删 |

`CardV13Source = "declared"|"observed"|"derived"|"structured"|"absent"`；`CardV13Confidence = "high"|"medium"|"low"|"absent"`（card-v13.ts:89-90）。

### 4.4 数据关系

| 关系 | 端点 A | 端点 B | 基数 | 机制 |
|---|---|---|---|---|
| persona ↔ 事件锚 | `soul_persona` | `soul_episodes`/`soul_events` | N:M | `evidence_json` ⊆ `ep-*`；`source_event_ids_json`；identity/values/narrative **必须挂 ep-*** 才准入 |
| persona ↔ 账本 | `soul_persona` | `soul_ledger` | 1:N | `item_id` + `before_hash`/`after_hash` + `before_json`（回滚快照）；**同事务写入** |
| 账本 ↔ 快照 | `soul_ledger` | `soul_snapshots` | 松耦合（时间序） | 账本记「结论变了」，快照记「渲染字节变了」；`content_hash` 与人格指纹共用 FNV-1a 但**语义不同、各自入账** |
| 快照链 | `soul_snapshots` | 上一行 | 链式 | `parent_hash` = 上一版 `content_hash`；同 hash 零落行 |
| 状态 ↔ 标签 | `soul_trait_state` | `soul_trait_label` | N:M（方向向量） | `act = clamp((⟨state,direction⟩+1)/2)` |
| 人物 ↔ 档案字段 | `soul_person.person_key` | `soul_persona`(layer=`human`, meta.source=`person-profile`) | 1:N（≤6 字段/人） | `PROFILE_ITEM_PREFIX="human:pp-"` |
| 人物 ↔ 关系边 | `soul_person` | `soul_person_relation` | 1:N（≤8 边/人） | `subj_key`/`obj_key`；`valid_to IS NULL` 为现行 |
| 人物 ↔ 态度 | `soul_person` | `soul_person_state` | 1:1（per tenant） | PK `(person_key,tenant)` |
| 表单人格 ↔ soul 层 | `meta_agent_persona` | `soul_persona`(boundary/values/narrative) | N:M | 声明层以 `declared` 源进卡 |
| 情绪 ↔ 事件 | `soul_emotions` | `soul_episodes`/`soul_events` | N:1 | PK 含 `episode_id` |
| 承诺 ↔ 流水 | `soul_promises` | `soul_promise_events` | 1:N | `promise_id` + `from_status`/`to_status` |

#### 人物档案九字段与 TTL（profile.ts:88-120）

| 序 | 字段 | 中文 | TTL |
|---|---|---|---|
| 1 | `alias` | 称呼 | 永久 |
| 2 | `role` | 身份 | 永久 |
| 3 | `style` | 说话方式 | 90 天 |
| 4 | `likes` | 喜欢 | 90 天 |
| 5 | `dislikes` | 反感 | 90 天 |
| 6 | `focus` | 近况 | 7 天 |
| 7 | `story` | 经历 | 永久 |
| 8 | `promise` | 约定 | 90 天 |
| 9 | `handle` | 相处 | 90 天 |

**TTL 只影响渲染，不影响入库**。关系谓词 `PERSON_RELATION_PRED_MAX=8` 字符，非固定枚举。

### 4.5 HTTP 接口

#### 4.5.1 读面（GET，租户缺省 `"default"`）

| 路径 | 入参 | 返回 | 失败码 |
|---|---|---|---|
| `/v3/soul/card` | `team`/`user`/`agent` 可选；`session` 可选（按最近事件在场者反查 person_key）；`participants` 重复参数（**空数组=按人过滤且不留任何人**）；`audit=1` 才落快照 | `{version,hash,textHash,text,chars,identity,anchor,labels,warnings,sources,schema?,blocks?,dirty,seeded,persons?}`；`textHash=sha256(text)` | 503 `soul_card_unavailable`/`soul_card_failed` |
| `/v3/soul/turn` | 同上 + `person` + `stateBudget` | `{text,openLoops,chars,state?}` | 503 `soul_turn_failed` |
| `/v3/soul/labels` | `includeDormant` 可选 | `{labels[{label,status,definition,evidence,firstSeen,lastSeen}],counts{seed,admitted,dormant},includeDormant}` | 503 |
| `/v3/soul/trait-state` | 三租户可选 | `{agentId,updatedAt,seedSource:"state"\|"seed",traits[{label,seedWeight,nowWeight,drifted}]}` | 503 |
| `/v3/soul/emotions` | 三租户；`limit` 缺省 50 夹 [1,200]；`since` ISO | `{rows[{at,object,objectPerson,label,valence,arousal,dominance,intensity,decayedIntensity,agency,confidence,templateVersion}],funnel{6 档}}` | 503 |
| `/v3/soul/persons` | `team` **必填**、`user`/`agent` 可选 | `{ok:true,data:{persons[],edges[]}}` | 400 `team_required`；503 |
| `/v3/soul/person` | `team` 必填；`key` **必填且 `p_` 前缀** | `{person, fields[{field,label,text,evidence[{recordId,at,quote}],updatedAt,stale}], relations[]}` | 400/404/503 |
| `/v3/soul/person/search` | `team` 必填；`q` **必填**；`limit` 缺省 10 夹 [1,20] | `{query,count,persons[]}` | 400/503 |
| `/v3/soul/scene-ledger` | 三租户；`hours` 缺省 24，须 1..8760 | `{scope,window{hours,since},compaction{...},tags{...}}` | 400 `bad_hours` |
| `/v3/soul/injection/stats` | `team`/`user` ≤128；`agent` 缺省 `default`；`includeTest=1\|true`；`hours` 缺省 24 **须 ≥1** | `SoulInjectionStats{window,rows,lastAt,lastCard,lastVolatile,volatileCounts,failReasons,serverRenderOnly,pairs{...},pairStrategy,proof{...},excluded{testRows},plugin{...}}` | 400 `bad_hours`；journal 关时 200+`note:"journal_disabled"` |

#### 4.5.2 写面 / 观测面（POST）

| 路径 | 入参 | 返回 |
|---|---|---|
| `/v3/soul/event` | **租户只认 header** `x-tdai-{team,agent,user}-id`（缺 → 422，不回退 default）；body：`dedupe_key`(必填≤200)、`session_id`≤200、`summary`≤400、`quote`≤400、短文本≤200、`persons`≤32、`kind ∈ {chat,tool,test,commit,rollback,observation,reflection,system}`、`result ∈ {success,fail,partial,unknown}` | `{event_id,duplicate}`；并发撞唯一索引按 duplicate 处理 |
| `/v3/soul/gate` | `text`≤20000；`decision` 恒 `allow`（shadow） | `{hits[{ruleId,axis,decision,confidence,detail,evidence?}]}`；日志只存 `action_digest` |
| `/v3/soul/injection` | `team` 必填≤128；`user`/`agent`/`sessionKey`≤400/`turn`；`card{version,hash≤128,chars}`；`volatile{chars,hash,skipped,personaChars?}`；`usage{matchedLines,totalLines≤1e5,overlapPct}`；`phase ∈ {card,volatile,mixed,usage}`；`failReason ∈ {http_status,timeout,empty,parse,section_install_failed}`；`failStatus`≤599 | `{ok:true}` |
| `/v3/soul/introspect` | `teamId`/`userId`/`agentId` 可选；`snapshotLimit` 1..200 缺省 20；`evidenceWindowHours` 1..2160 缺省 168；`renderOpts`；`probes[]`；`evidence[{content,at?}]` | `SoulIntrospectResult{rendered,soulVersion?,snapshots[],probes,orphanAnchors,evidenceWindowHours,notes}` |

### 4.6 内部导出函数

| 函数 | 作用 | 位置 |
|---|---|---|
| `commitSoulPersona(tenant,{upsert,ledger},opts?)` | **persona 单写者**（条目 upsert + 账本同事务，账本 INSERT OR IGNORE 幂等） | sqlite.ts:3734-3738 |
| `listSoulPersona(tenant?,{includeSuperseded?})` | 默认只回当前有效 | sqlite.ts:3714-3732 |
| `listSoulLedger(tenant?,limit=100)` | 账本读面，limit 夹 [1,1000] | sqlite.ts:3995-4009 |
| `rollbackSoulPersona(tenant?,itemIds,opts?)` | 条目级回滚（写 `rollback` 账本） | types.ts:1282-1286 |
| `writeSoulSnapshot` / `readLastSoulSnapshotHash` / `readLastSoulSnapshot` / `listSoulSnapshots` | 快照链写读 | sqlite.ts:6770-6883 |
| `driftTraits(state,votes,opts?)` | 6 轴漂移算子 | trait-drift.ts:115 |
| `assembleSoulCard(opts)` | 组装稳定段卡（`persist:false` 纯读） | card-service.ts:574 |
| `assembleSoulTurn({store,tenant,now?})` | 组装每轮 `<soul-feeling>` + `openLoops` | card-service.ts:1006-1011 |
| `renderPersonaCardV13(input)` | 纯渲染九块 + 读法 + 卡尾 hash | card-v13.ts:1102 |
| `runSoulMaintenance(deps)` / `runSoulMaintenanceTick(deps)` | 单租户 tick / 调度包装 | worker.ts:1187；lifecycle-scheduler.ts:246 |
| `buildSoulPrefix(store,tenant,logger?,opts?)` | **已降级**：只出 `<soul-feeling>`，现仅 introspect 调用 | soul-assembler.ts:104-139 |
| `introspectSoul(store,tenant,opts?)` | 零写入自检 | soul-introspect.ts:69-80 |
| `loadPersonReadModel` / `matchPerson` | 人物列表与搜索共用一把尺子 | soul-person-endpoint.ts:204-229,426-458 |

### 4.7 闸门码

`gates.ts:15-50`：`ok` / `event_sentence` / `stage_word` / `project_bound` / `methodology` / `dilemma_missing` / `task_specific` / `self_evidence` / `verbatim_missing` / `churn_exceeded` / `budget_exceeded` / `redline_shape` / `too_long` / `duplicate` / `empty` / `stance_missing` / `cost_missing` / `episode_missing` / `referent_missing` / `voice_quote_missing` / `voice_self_missing` / `narrative_method` / `human_writer_removed` / `self_missing` / `self_not_owned` / `agent_stance_missing` / `intrinsic_missing` / `relationship_person_missing` / `relationship_history_missing` / `insufficient_evidence`。
情绪漏斗六档：`emotion:candidate` → `:object_ok` → `:appraised` → `:anchor_hit` → `:intensity_ok` → `:committed`。

### 4.8 关键常量补充

| 常量 | 值 | 含义 |
|---|---|---|
| `TRAIT_DRIFT_ALPHA` / `TRAIT_MAX_STEP` / `TRAIT_L1_MAX` | 0.02 / 0.05 / 0.5 | 漂移参数 |
| `TRAIT_MIN_NET` / `TRAIT_BURST_CAP` | 2 / 1 | 死区与票粒度 |
| `TRAIT_LABEL_MERGE_SIM / _SHOW / _RETIRE_DAYS / TRAIT_TOP_N` | 0.85 / 0.5 / 60 / 5 | 标签生命周期 |
| `TRAIT_SEEDS_MAX` / `TRAIT_DRIFT_EPSILON` | 5 / 0.005 | 表单上限 / drifted 判据 |
| `AXIS_VERSION / TRAIT_PROTOCOL_VERSION / CARD_READER_NOTE_VERSION` | 各 `"v1"` | 三套独立版本 |
| 八层预算 | 600/400/600/320/2600/900/300/600/0 | 合计 6320 |
| `maxItemChars` / `alpha`（文本差异） | 160 / 0.15 | 单条目帽 / 单次最大差异 |
| `windowDays` / `windowRewrites` / `maxUpdatedPerCycle` | 7 / 1 / 3 | 改写窗口与节流 |
| `degradeAfterDays` / `degradeWeightFactor` | 30 / 0.7 | 老化降级 |
| `freezeAfterDays` / `freezeContradictions` | 90 / 2 | 冻结 |
| `mergeSimilarity` | 0.85 | 条目合并 |
| `driftDegrade` / `driftFreeze` / `driftConsecutive` | 0.75 / 0.6 / 3 | 漂移降级/冻结（按采样次数） |
| `minEvidence` / `minEpisodeEvidence` | 3 / 2 | 最小证据数 |
| `maxSoulEvidenceShare` | 0.5 | soul 自生成证据占比上限 |
| `verbatimMinChars` / `redlineMaxChars` | 8 / 120 | 逐字支撑 / 红线单行 |
| `moodHalfLifeHours` | 48（夹 [36,168]） | 慢心境半衰期 |
| `moodDeviationThreshold` | 0.15（渲染时 ×0.5） | 心境偏移阈值 |
| `BASELINE_EMA_ALPHA` / `MOOD_NEUTRAL_HEAL_HALF_LIFE_HOURS` | 0.02 / 504 | 基线 EMA / 中性回归 |
| `episodeWindowDays / maxEpisodeMessages / maxEpisodesPerRun / maxEpisodesForPrompt` | 30 / 12000 / 120 / 60 | 事件窗口 |
| `voiceFewShotPerItem` / `personName` | 2 / `"用户"` | few-shot 数 / 缺省称呼 |
| `lifecycle.intervalMs` / `updateIntervalHours` | 600000（10 min）/ 6（夹 [1,168]） | 维护节奏 |
| `REDLINE_MAX_ROWS / TOTAL_MAX_CHARS / LINE_MAX_CHARS` | 30 / 2600 / 120 | 红线三帽 |
| `PERSONA_TURN_MAX_CHARS` / `TURN_SOUL_MAX_CHARS` | 400 / 400（单条 360） | 每轮段上限（Core 与插件同值） |
| `HUMAN_MAX_LINES / NOTE_MAX_CHARS / OPEN_LOOPS_MAX` | 12 / 200 / 3 | human 层 / 备注 / 未闭环 |
| `CARD_V13_SCHEMA_VERSION` / `CARD_V13_MAX_CHARS` | `"13"` / 2480 | 卡版本与上限 |
| `CARD_V13_IDENTITY_MAX_CHARS` / `_ANCHOR_MAX_CHARS` | 1000 / 460 | identity / anchor 段 |
| `PROFILE_MAX_TOKENS` / 每 tick 人数 / 刷新间隔 | 4096 / ≤8 / ≥6h | 档案蒸馏 |
| `PERSONA_REFRESH_MS`（插件） | 6h | 插件侧卡刷新 |
| `SOUL_GATE_MAX_TEXT_CHARS` / `ROWS_DEFAULT` / `ROWS_MAX` | 20000 / 50 / 200 | 闸门端点上限 |

---

## 5. 跨层接口索引与未找到清单

### 5.1 五层 × 服务 × 前缀速查

| 层 | 服务 | 路由前缀 | 鉴权 | 端点数量 |
|---|---|---|---|---|
| 记忆 L0/L1/L2/L3 | MemoryCore :8420 | `/v3/{conversation,atomic,core,scenario,recall,core-memory}*` | `/v3` 强制四轴隔离 | 约 30 POST |
| Skill | MemoryCore :8420 | `/v3/skill/*` | 免 auth 分组 | 17 POST |
| 灵魂人格 | MemoryCore :8420 | `/v3/soul/*` | 读 GET / 写 POST | 10 GET + 4 POST |
| knowledge 资产 | MemoryCore :8420 | `/v3/knowledge/*`、`/v3/wiki/*` | 同 `/v3` | 5 + 2 |
| Wiki | MemoryKnowledge :8421 | `/wiki/*` | `x-tdai-service-id` 必填 + Bearer（可空放行） | 约 20 |
| CodeGraph | MemoryKnowledge :8421 | `/code-graph/*` | 同上 | 10 |
| 工具面 | MemoryKnowledge :8421 | `/tools/list`、`/tools/call` | 同上 | 2（+17 工具名） |
| 运维 | MemoryKnowledge :8421 | `/health`、`/auto-sync/*`、`/admin-settings/*`、`/llm-binding/*` | 同上 | 约 9 |

### 5.2 dsh-plugin 注入段与工具的对应关系

| 注入段 | 数据源 | 工具 |
|---|---|---|
| `<persona-card>`（稳定段） | `GET /v3/soul/card` | — |
| `<soul-feeling>`（每轮尾巴） | `GET /v3/soul/turn` | — |
| `<available_skills>` | `POST /v3/skill/listing`（char_budget 8000） | `skill_search` / `skill_view` / `skill_files_read` / `skill_extract`（+ 写工具需 `allowLlmWrite`） |
| `<knowledge_tools>` | `POST /v3/knowledge/list` → 8421 `/tools/list` | `knowledge_search` / `knowledge_read` / `knowledge` |
| `<team-wiki>` | `POST /v3/wiki/list` | — |
| 记忆召回 | `POST /v3/recall`（开关缺省关） | `memory_recall` / `soul_person_search` / `soul_person_profile` |

插件预算：`headPack.maxChars=20000`（coreMemory 3000 / L2 3000 / skills 8000 / knowledge 3000 / wiki 2000 / persona 余量）；`volatile.maxChars=6000`（单条裁到 360）。

### 5.3 未找到清单（显式标注，不臆造）

| 项 | 结论 | 检索证据 |
|---|---|---|
| skill 的 **workspace** 维度 | **未找到**。四维只有 `user_id`/`team_id`/`owner_agent_id`/`task_id` | skill-store-ddl.ts:28-31；`grep "workspace"` 于 core/skill **0 命中** |
| `sandbox_skill` / `twin_*` 工具族 | **本仓库不含实现** | `ops_glob "**/twin*"` 空；全仓 `grep "twin_"` 0 命中 |
| knowledge 库建表 DDL | **未找到**（core 侧只有路由，表在 MemoryKnowledge） | `grep "CREATE TABLE (IF NOT EXISTS )?knowledge"` 于 MemoryCore/src 0 命中 |
| `soul_snapshots` 保留/清理策略 | **未找到**（无 DELETE/prune，只有 hash 去重；生产 1619 行） | sqlite.ts:6770-6883 |
| `core_values` 表 | **已整表删除**（S8，2026-11-07），非「未找到」；价值锚保护改由 `soul_persona` 承担且 `valuesAnchor` 恒 0 | sqlite.ts:782,1209,6906；forgetting-worker.ts:90,136,191 |
| `core_pending` 表 | **已删除**（提案通道下线） | sqlite.ts:1613-1615；types.ts:1181-1183 |
| `skill_vec` 实际维度 | 取决于运行时 `opts.dimensions`；`dimensions=0` 时不建表 | skill-store.ts:166-182 |
| skill 附件是否参与全文检索 | **不参与**：FTS 只索引 `name/description/content` | skill-store-ddl.ts:71-83 |
| `language` 枚举（codegraph） | **未找到枚举**，上游透传字符串 | code-graph.ts |
| L2/L3 的关系表 | **不存在**：`{type,l2,l3}` 是文件 + profile 同步记录，无 RDBMS 关系表 | ProfileStore 实现 |

### 5.4 三层存储的一句话分工

- **表（SQLite）**：L0/L1 记忆行、向量、全文、图边、skill 多版本、soul 全部结论与账本 —— 可查询、可事务、可审计。
- **文件（md/jsonl）**：L2 场景块、L3 人格、L0 原始流水、wiki 正文、skill 附件 —— 人可读、可 git、可整段注入。
- **外部服务目录**：codegraph 索引、MemoryKnowledge 的每 wiki `index.db` —— 由专用引擎维护，本仓只存指针与元数据。
