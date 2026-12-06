# dsh-plugin：会话开始选身份（task-117 C 段交付报告）

日期 2026-11-01。票面对应的用户原话：『不对啊，是在会话开始的时候弹窗的啊，你好好看看原代码流程的逻辑，不要瞎猜了』。
本报告只记录**实测**：机制来自宿主源码 + 本机真机 e2e，未用垫片读数充数；没有安装到用户正在跑的 desktop profile、没有重启用户的宿主、没有 commit。

## 1. 机制（探针实测，非推断）

| 事实 | 证据 |
| --- | --- |
| 宿主有 `ctx.userQuestions.ask({agent, questions, signal})` | `@deepseek-ai/dsh-user-questions/lib/index.js:668`（waterfall `user-questions/request`） |
| **必须带 agent**，否则没有 provider | 客户端 `dsh-client-ui-user-questions/lib/client.js:1761-1810` 首行 `ctx.sessions.scopeOf(owner)`；不带 agent 实测 `NO_PROVIDER` |
| 在 `agent/pre-step` 里调即可当场渲染卡片 | 本机 e2e：`CARD {"agents":1,"teams":0}` → 点选 → `SUBMIT clicked` → `AFTER-CARD {"agents":0,"teams":0}` |
| 提交后宿主回 `{"answers":[{"id":"agent_select","selected":["default-agent-hechen (ribzz)"]}]}` | 同上，`session-identity.json` 以 `source:"picked"` 落盘 |
| 本插件 `inject = ['systemPrompt']`，未 inject 的服务**直接属性读会抛** | `agemem: session identity picker failed Error: cannot get property "userQuestions" without inject` |
| 逃生口：`ctx.reflect.get(name, false)` 绕 inject 且容忍 provider 未 active | asar `get(name, strict = true)` 文档「Read a service from the store without the inject requirement」；`if (strict && impl.fiber.state !== 2) return;` |

## 2. 策略（票面要求逐条落地）

- **触发条件**：本 session 未绑定身份，且**用户级 `session_init` 配置说「问」**。弹不弹卡与候选数量无关——旧实现「1 team 自动选中、1 agent 自动绑定」是错的（proxy 侧不是这个逻辑）。现在的决策来自 `POST /v3/meta/config/user/get {user_id, module:"session_init"}` 的四个生效值（照抄 `MemoryProxy/src/session/user-session-init-preset.ts:20-40`）：
  - `manual_select≠"0"` / 读不到配置 / 缺 `default_team_id` ⇒ **ask**：每会话弹「请确认本次对话是否要关联团队资产？」，答「是」之后才按候选数折叠（1 team 不问 team、1 agent 不问 agent，`source:'picked'`），答「否」⇒ 空三元组 + `source:'skipped'`（不注入）。
  - `manual_select="0"` + `default_associate="1"` + 有 team ⇒ **preset**：校验 team 属于该用户、agent 在该 team 内（未配 agent 时取该 team 唯一 agent，0/多个视为失效）后**静默绑定 team + agent**，`source:'user-preset'`；校验失败 warn 一次并回落 ask。**但 Task 这一问仍会弹**：team/agent 是账户级固定值，工作项（Task）却是每会话变化的作用域，静默不弹就永远产不出 `task_id`。所以 preset 态下若该 team 有 running 任务，仍弹一张可选的 `task_select`（首项恒为「本次不关联任务」，跳过=不按任务收窄）；无 running 任务时保持静默、零弹卡（2026-11-05 追加；证据 `dsh-plugin/src/session-identity.ts` 的 `resolveTask`，用例 `asks ONLY the task card on the preset path when the team has running work items`）。
  - `manual_select="0"` + `default_associate="0"` ⇒ **bypass**：`source:'user-bypass'` + **空三元组**（`missingIdentity()` 报 `teamId`，数据面全部不发请求），不注入也不写回。**决策之前也不读团队数据**：mount 时读一次配置，`HeadPackDeps.allowFetch` 这一个闸门覆盖全部取数路径（mount 刷新、`turn/start` 的 `ensureFresh`、section 渲染里的 `current()`、`onBound`），判定 `bypass` ⇒ 连 `head pack composed` 都不会出现；embedding 预热（`/v3/core/read` + `/v3/recall`）同闸门。读配置失败 **fail-open**（照常预热 + 弹卡），不把 5xx 当成「用户选择退出」。
  - **配置读取次数**：mount 读一次（供上面的门禁用），**首个**会话复用该值，之后每个新会话各读一次 ⇒ 一个会话恰一次往返，改配置不必重启，也不会被进程级缓存钉死（`test/index.test.ts` 两条用例钉住「首会话复用 / 新会话重读」）。
  - **题面**：`asset_confirm` 问「请确认本次对话是否要关联团队资产？」，**不**附 `SKIP_HINT`（这张卡没有「跳过」选项，两个选项自带的说明已经讲清后果）；team / agent 两题仍带 `SKIP_HINT`（那里确实有跳过项）。
  - 三态 e2e 读数见 `scratch/e2e6/evidence/`（preset / bypass / ask-no / ask-yes / real / 读配置 500 六跑）。
- **题面照抄 MemoryProxy**（`MemoryProxy/src/session/dsh/form.ts`）：id 固定 `team_select` / `agent_select`，问题 `请选择本次会话所属的 Team:` / `请选择「<team_name>」下要使用的 Agent:`，选项 `名称 (id 后 8 位)`，`multiSelect:false`，跳过词 `本次不关联(跳过注入,直接放行)` + `SKIP_HINT`，`skipDefault` 决定跳过项是否置顶。
- **跳过 = 本 session 不注入团队上下文**，记 `source:'skipped'` + `reason`。跳过判定同时接受 custom 自由文本（CJK 子串任意位置 + ASCII 词边界）。
- **绝不卡 turn**：`askTimeoutMs`（缺省 60000）竞速 + 上游 `signal` 透传；`NO_PROVIDER` / `ASK_ABORTED` / `ASK_TIMED_OUT` / 服务缺失 一律回落 config 三 ID，`warn` 一次。
- **绑定按 session 持久化**：进程内 Map + JSON 状态文件（缺省与 outbox 同目录 `session-identity.json`，`identity.statePath` 可指定），tmp + `.pid` + rename 原子写，坏文件静默跳过。
- **一条会话只弹一次**：in-flight `Map<sessionId, Promise>` 去重，同 session 并发两个 pre-step 的第二路 await 同一 Promise（用例 `asks once when two pre-steps race for the same session`）。

## 3. 四个身份面全部改走 session 身份

`MemoryClient` 新增 `deps.identityFor(sessionId?)`，`V3CallOptions.sessionId` 贯穿 `isolation()` / `missingIdentity()` / `headers()`：

| 面 | 走 session 身份的证据 |
| --- | --- |
| recall（volatile 块） | `/v3/recall` 头 + body 都是绑定值 |
| writeback（L0 / skill） | `addConversationResult` / `skillConversationAdd` / `deleteConversation` envelope 用 `isolation(session)` |
| head pack（persona / l2 / skills） | persona `readCore(timeoutMs, sessionId)`、l2 `listScenariosRich(…, sessionId)` |
| 工具面（`memory_recall`、skills/wiki） | `RecallToolDeps.sessionId` → `client.recall(query, limit, timeout, sessionId)` |

**同步零 IO**（硬要求 B）：`identityFor` 只读内存 Map，未绑定立刻回落 config 三 ID（不 await、不抛），回落只 `debug` 一次。

## 4. e2e 里抓到并修掉的三个真 bug

### 4.1 配置全是 cosmokit 引用 ⇒ baseUrl 回落到 8420、debug 丢失
宿主把 `.volatile()` 字段当引用对象交过来（`{}` + `Symbol.for('cosmokit.volatile.write')`），`apply()` 直接 `normalizeConfig(rawConfig)` 把每一个 volatile 路径都回落缺省：baseUrl → `127.0.0.1:8420`（未起）、debug → false、config 三元组 → 空。修法：`apply()` 第一句改 `resolvePluginConfig(rawConfig)`（`src/config-schema.ts` 的 unwrap 层）。
证据：修前 mount trace `rawServer` 全是 `{}` 且 `source:"none",injectedChars:0`；修后 trace `"endpoint":"http://127.0.0.1:18421","debug":true`，volatile `{"source":"recall","injectedChars":1479}`。用例 `reads settings the host hands over as volatile references`（RED 1 failed / GREEN 1 passed）。

### 4.2 `ctx.userQuestions` 属性读抛异常 ⇒ picker 全废
`dist/index.js:144` `cannot get property "userQuestions" without inject`，随后 `source:"skipped", reason:"unexpected picker failure"`。修法：`questionService()` 只走 `ctx.reflect.get('userQuestions', false)` + try/catch + `typeof ask === 'function'`。用例 `asks through reflect when a bare property read would throw (task-117 e2e)`（RED：`ask` 0 次）。

### 4.3 `memory_recall` 用 config 身份、volatile 用绑定身份（同一轮两个身份）
recorder 原文：同一轮 `/v3/recall` 带 `"agent":"agt-2m7buribzz"`（绑定），`/v3/atomic/search` 带 `"agent":"agt-dofal7hgfe"`（config）⇒ 工具查的是别人的 agent，模型答「零命中」。修法：`sessionId` 一路穿到 `RecallToolDeps` → `client.recall(...)`；`recallCombined` 增加第 5 参并透传给 `searchAtomic`/`readCore`/`listScenarios`。用例 `gives the memory_recall tool the same session identity as the volatile block`（RED `expected 0 to be greater than 0` / GREEN 1 passed）。

## 5. 真机读数（一次性 profile `agemem-e2e5`，DSH_HOME 隔离在 `scratch/e2e5/home`）

1. **ready 行**（`scratch/e2e5/agemem.log`）：`agemem: ready (endpoint=http://127.0.0.1:18421, serviceId=default, identity=configured, keySource=env:TDAI_GATEWAY_APIKEY, userKeyHeader=lazy(TDAI_USER_KEY), health=ok, sessionIdentity=on, headPack=on,l2=pending,volatile=recall,…)`；`identityApi=` 已随旧方案归档消失（`test/index.test.ts` 有反向守卫断言）。
2. **只看一张卡**：`CARD {"agents":1,"teams":0}`（团队候选唯一 ⇒ 自动选中、只弹 agent 一题），提交后 `AFTER-CARD {"agents":0,"teams":0}`，整轮只出现一次。
3. **状态文件**（`session-identity.json`）：`{"version":1,"sessions":{"session-3ddac3fc-…":{"teamId":"team-2k12lgb650","agentId":"agt-2m7buribzz","userId":"usr-2m7b1144d9","source":"picked","at":…}}}`；同一 session 再来（重启宿主后）不再弹卡，直接命中绑定。
4. **身份头**：config 故意设为 `agt-dofal7hgfe`（chenxin 的 agent），选中 `agt-2m7buribzz`，recorder 抓到的顺序是
   `…/v3/core/read agt-2m7buribzz` → `/v3/scenario/ls agt-2m7buribzz` → `/v3/skill/listing agt-2m7buribzz` → `/v3/recall agt-2m7buribzz session-3ddac3fc-…` → `/v3/atomic/search agt-2m7buribzz`（**工具面与 volatile 同身份**）。会话之前的两条 `/v3/meta/team/list`、`/v3/meta/agent/list` 仍是 config agent——那是**绑定前**的候选枚举，属预期。
5. **回答内容**：模型直接答出 `RowNoCheckRule.checkRowNo:49`、`Transferz2Action:128-129`、`OrderSaveBP.java:138`（ctgenorder 行号为空根因）⇒ 查的是选中 agent 的那份记忆。

## 6. 边界与诚实说明

- **本团队真实数据下不会自己弹卡**：`/v3/meta/user/list` 只有 1 个 user（`hechen`），`/v3/meta/agent/list` 该 team 下也只 owns 1 个 agent。改动前这导致「自动绑定、永不弹卡」（错误行为，已修）；改动后是否弹卡只看用户级 `session_init`——`preset` 态下 team/agent 不弹（静默绑定，`source:'user-preset'`），仅当 team 有 running 任务时追加一张可选 `task_select`（2026-11-05 追加，理由见 §2）；`bypass` 态不弹也不注入；`ask` 态弹。**注意**：生产 `entity_tasks` 当前 0 行 ⇒ 即便走 preset 追加的问法也不会弹，`task_id` 需要先建任务才有生产者。e2e 通过 recorder（`scratch/e2e6/recorder.mjs`，`STUB_SESSION_INIT` stub `config/user/get` 三态、`STUB_AGENTS=1` 把 agent 候选换成 2 个）来验三态；**stub 只伪造这两个端点，其余请求全部透传到 8420**。
- **绑定与卡片竞速**：`session-identity` 的 pre-step 与 volatile 的 pre-step 都 `{prepend:true}`，宿主 prepend 是 unshift ⇒ **先后不保证**。保证的是「最多一张卡」（in-flight 去重）与「选中后下一步已带新身份」；与卡片同批的那一步最多回落 config 一轮。
- **状态文件上限 200**：超出按 `at` **淘汰最旧**的绑定（不是拒绝新增、不静默留空值）；被淘汰的 session 再来会重新弹一次卡。用例 `evicts the OLDEST binding past 200 sessions`。
- **`askAtSessionStart=false` 只关「问」不关「记」**：状态文件里已有的绑定继续生效（`identityFor` 直接读 store），否则同 session 会悄悄退回 config 身份——这是按 Lead m05992 的接线要求做的选择，README 已写明。
- **未验**：真正的子代理（owned child）路径只有单测（`DELEGATED_CALLER` ⇒ 静默 skipped、不 warn）；没有在 GUI 里跑子代理实测。headless 组合 `credentials` 被禁 ⇒ 无 user key ⇒ inert 不弹，亦只有单测覆盖。

## 6.1 复核用证据目录（保留）

`scratch/e2e5/` **有意保留**：其中 `requests.jsonl` 是本次唯一的时间线证据，可按时间切「绑定前 / 绑定后」——

- `2026-11-01T01:41:17` `meta/auth/verify` → `team/list` → `agent/list`（解析候选，头里仍是 config 的 `agt-dofal7hgfe`）；
- `01:41:20.215` 起 `/v3/core/read`、`/v3/scenario/ls`、`/v3/skill/listing`、`/v3/recall`、`/v3/atomic/search` 全部 `agt-2m7buribzz`（选中值）；`01:41:09` 之前的同类请求全是 config 值。

同目录另有 `session-identity.json`（7 条 session：`userkey`×3 自动选中、`picked`×3 真弹卡、`skipped`×1 修复前 `unexpected picker failure` 的现场，即 RED 留档）、`agemem.log`（ready 行与 volatile 读数）、`recorder.mjs` / `ui.cjs` / `provider.yml` / `extra.yml`。`scratch/e2e5/home/` 是一次性 `DSH_HOME`，deploy 已 rollback、profile 不在 composition 里。

## 7. 门禁与清账

- `tsc -p tsconfig.json --noEmit` EXIT=0；全量 vitest **36 files / 626 tests passed**（改动前 601）；`npm run build` rc=0，`dist/index.js` sha1 `a22ec5dc4253`，安装物 sha256 `9a4721eb165d`（stamp `20261101-094028`）。
- 临时诊断块已删（`src/index.ts` 里的 `AGEMEM_TRACE_PATH` append，含 `appendFileSync` import）。
- 旧「设置页 / 回环 identity API」方案已归档到 `scratch/archive/identity-server.ts`，运行时接线（`server.identityPort`、`identityApi=` 读数）全部移除，`VOLATILE_PATHS` 现 29 条（含 `identity.*` 四条）。
- 一次性 profile 只装在 `scratch/e2e5/home`（`DSH_HOME` 隔离），用户正在跑的 `desktop` profile 全程 `--dry-run` 未触碰；未 commit。

## 8. v4 退役（2026-11-22，task-117 / m08428）——本文档描述的弹窗链路已删除

本文 1–7 节记录的是 **v3**（会话开始用 `ctx.userQuestions.ask` 连问三题）。v4 已把这条链路**整体删除**，只保留「读用户级 `session_init` 决定 preset / bypass」这一层。原因与替代方案：

- **为什么删**：①宿主拒绝在会话跑过一轮后更换 agent 的 tools，所以只能在轮次开始后才回答的问题按构造就来得太晚；②实测弹窗一打开就会清空正在新建会话的工作区输入（答「关联」与「不关联」两种都复现）。
- **替代**：composer 输入框左侧一个 TDB chip（宿主槽位 `conversation.input.left`，与模型选择器同一行）。展开面板可选 Team / Agent / Task，点「确定」只是 staged，**首轮**由 `resolveSilently` 落绑定；已绑定的会话 chip 降级为只读标签，`choose()` 直接忽略。
- **无 preset 且候选有歧义、用户又没点 chip** ⇒ 写空三元组 `source='skipped'`（不替用户猜，也不注入团队资产）。
- **顺序**（2026-11-22 复核修正）：staged chip 压过 `session_init` preset/bypass。旧顺序是先 preset、后 chip，于是账号一旦配了 `default_agent_id`，面板里的「本次不关联」永远走不到——而「有默认 agent 时仍允许显式不关联」正是那个面板存在的理由。`describe()` 同步：已 stage 时按 staged 的 team 列候选，且 preset 那行不再标 `locked`。
- **未解析 ≠ 用户拒绝**：空三元组只有在 `associate:false` 时才读作「本次不关联」；`source ∈ {skipped, delegated, inherited}` 的空三元组是「还没解析成」，chip 保持可编辑（`isUnresolvedBinding`），`ensureBound` 在 `UNRESOLVED_RETRY_MIN_AGE_MS`（30s）后只对 `candidates failed:*` 重走一次。
- **新增源码**：`src/identity-control.ts`（`GET /tdb-identity/state`、`POST /tdb-identity/choose`）；`src/session-identity.ts` 删掉 `ask` / `askAssetConfirm` / `resolveTask` / `resolveChoice` / `Question*` 类型 / `TEAM|AGENT|TASK|ASSET_CONFIRM` 常量。
- **配置面**：`identity.askAtSessionStart` → `identity.enabled`；`askTimeoutMs` / `skipDefault` / `askForTask` 已删除（`followUserSessionInit` / `rememberSession` / `statePath` 保留）。
- **活文档**：机制与现状见 `dsh-plugin/README.md` 的「身份第二条入口：输入框行的 TDB chip」一节。

第 6.1 节的 `scratch/e2e5/` 证据目录仍然有效——它记录的是 v3 的真机读数，也是 v3 为何被撤掉的历史依据之一。

## 9. D4 预答态 + B11 分支继承（2026-11-22，隔离宿主 3081 实测）

### 9.1 为什么 preset 必须写成「预答」而不是判决

`agent/created` 里写绑定，是为了让首轮 `pre-step` 之前的读取面不再用 config 三元组；但那时写下的行**同时被 `describe()` 当作已冻结**，chip 立刻降级成只读标签，B2/B4 要求的「本次不关联 / 换个 agent」在 UI 上就再也点不到。妥协点是给这行加 `unconfirmedAt`：

- `submit(sessionId, binding, unconfirmed)` 多一个布尔，只有 preset / auto 两条静默路径置真；
- `describe()` 在 `bound.unconfirmedAt !== undefined` 时输出 `editable: true`，client 据此渲染「… · 可改 ▾」；
- 首轮 `pre-step` 的 `ensureBound` 先看 `staged`（用户点了 chip 就以 chip 为准），再 `confirmPendingRow()` 剥掉 `unconfirmedAt` 冻结；
- `writebackPolicy` 对预答行返回 `defer`：首轮还没开始，替用户把他没确认过的身份写进 L0 没有依据；
- `SessionIdentityStore.load()` 必须一起拷回 `unconfirmedAt`，否则重启会把预答静默升级成用户没做过的决定。

实测（3081）：preset 会话首轮前 `GET /tdb-identity/state` 返回 `editable:true` + `bound` 带 `committedAt` 与 `unconfirmedAt`；点「本次不关联」→ 落 `source:'user-declined'` + `associate:false`（`session-130f1262` `committedAt 1795320777936`、`session-ffd9e1d5` `1795321165351`）；无人干预则首轮后 `unconfirmedAt` 消失、只剩 `committedAt`。

### 9.2 分支继承走 plugin record，不走 header.parentSession

UI 的「在新对话中分支」由 `dsh-api-session-controller/src/commands.ts` 的 `commands.fork` 实现，它调的 `ctx.agents.create({ …, meta: { cwd, isSeeded, agentPreset } })` **没有 `parentSession`**——能写这个字段的只有 `SessionStore.fork`（`dsh-session/lib/index.js:2006-2020`），UI 分支绕过了它。插件侧也补不上：header 由 `snapshotSessionHeader` 深拷贝（`:1415`），`agent/created` 在 `createStoredSession` 落盘之后才发，`agents.create` 的 options 里没有父 id。

改用 `plugin:tdb-agemem/identity` 记录（`src/branch-identity.ts`）：父会话身份变化时往自己的 log 写一条（`appendPluginRecord` → `ignorable:true`，永不进模型可见面），fork seed 按引用复制前缀（`dsh-session/src/fork.ts`「a new array retaining the source event objects」），子会话在 `bindAtCreated` 里扫 `[0, inheritedEventCount)` 读到最近一条，取 `data.sessionId` 当父 id。

实测（3081）：父 `session-3a367348` 落 `source:'chip'` 审墨 `agt-fa0u5mi7x4`、`committedAt 1795327843323`；点分支后子 `session-8d8f9676` 在 store 里是 `source:'inherited'` + `reason:'branch of session-3a367348-…'` + **同一个 `committedAt`**，全程无网络请求，首轮后 chip 只读。落盘实证：父 log `seq 31` 即该记录；子 `inheritedEventCount=60`，前缀里带着它。

**残余边界（已与用户确认接受，不是 bug）**：若分支边界落在父会话第一条记录之前（实测 `session-5c65f1bf` 的 `boundary=27`，而父记录在 `seq 31`），seed 里没有任何身份可读，子会话退回按新会话解析；前缀比对同样无解（`seq 0..27` 与父、与中间子会话逐条哈希 27/27 全同）。有 preset 时结果一致，只在「无 preset + 沿用早期分支父身份」时多问一次。根治需上游补一行 `parentSession: source.header.id`。
## 10. 首轮提示词里没有人格卡（2026-11-22，session-e5565a2d 实测 + assemble 期补绑）

### 10.1 现象与根因：assemble 早于 pre-step 209ms

用户在「询问助手身份」这条会话里问「你是谁」，回答是「我是 DeepSeek Harness 里的编码智能体…底层模型 deepseek-v4.1-flash…」，**一句人格都没有**。解压 `session.v4.jsonl.zstd` 后实测：该会话唯一一条 `system/message`（seq 8，435785 字符）里 `[读法]`、`User Narrative Profile`、`长期记忆 · 场景索引`、`scene_blocks` 全部 `indexOf = -1`，只有 `币值判定规则` 在 435016 —— **identity 段、anchor 段、head pack 三段全空，只有口径段装着**。

注入日志（`D:/TDB/data/logs/persona-injection.jsonl`）把时序钉死了：

| 时间 | 事件 | 读数 |
| --- | --- | --- |
| 09:43:50.818 | `bind-probe` reason=`picked` | chars=0 |
| **09:45:49.431 / .447** | `section-read` identity / anchor | chars=0 reason=`no-card` boundCount=0 |
| **09:45:49.640** | `card-bound` agt-h6dp2dvr4a | version=472 chars=848 |

宿主侧顺序是硬编码的：`dsh-agent-loop/lib/index.js:907` 先 `systemPrompt.assemble(...)`，:909 才 `dispatch.waterfall('agent/pre-step', …)`；而段 text 在 assemble 里同步求值成字符串（`dsh-system-prompt/lib/index.js:384-393`），step 里只是 `renderPrompt` 拼接。**卡绑上时提示词已经定稿，晚 209ms 就永远进不去。**

### 10.2 修法一：在 assemble waterfall 里先补绑，再补写

`src/index.ts` §1b 注册 `ctx.on('system-prompt/assemble', listener, { global: true })`：

1. **`next()` 之前**先 `sessionIdentity.ensureBound(agent)` 并等 `pendingBinds`，让 section getter 自己就能取到卡 —— 这是真正消掉竞态的那一半。只对「本会话还没有卡」且「本会话第一次 assemble」执行（`assembleBindTried`），避免每 step 重复查候选。整体有 `IDENTITY_RESOLUTION_BUDGET_MS`（4000ms）上限；超时只是放弃等待，绑定继续，落在 `next()` 期间就由补写接住。
2. **`next()` 之后**补写 getter 留下的空段：只补 `text` 为空的 identity / anchor / head-pack，**绝不覆盖非空段**（一份提示词里两个「我是谁」比一个都没有更糟），并且只对 `context.agent` 这一个会话生效（子会话不会在飞行中拿到父卡）。返回新 assembly，不回写入参。
3. 补写留痕：`section-read` + `via:'assemble-hook'`（该取值 2026-11-08 前存在过，本轮回归），另用 `reason:'head-pack-repaired'` 区分记忆段。
4. `{ global: true }` 不是装饰：cordis `dispatch()` 是 `hook.global || !filter || filter.call(...)`（`cordis/lib/index.js:263`），根作用域监听器不加 global 会被 agent 作用域的 filter 挡掉。

### 10.3 修法二：冷启动的 head pack 等一次

head pack 在挂载时就 `void headPack.refresh()`（那时还没有任何 agent），getter 是同步的，所以「首次 assemble 时包还在路上」同样是首轮永久缺失 —— e5565a2d 的 L2 索引就是这么丢的。hook 里加 `waitForColdPack()`：**每个进程只付一次**，`headPack.peek()` 非空则直接返回，否则 `settleWithin(headPack.refresh(), ASSEMBLE_COLD_PACK_WAIT_MS=1500)`。之后包已缓存，这里是 no-op。

### 10.4 门禁

`npx tsc -p tsconfig.json --noEmit` → 0；`node --check client/client.js` → 0；`npx vitest run` → **51 files / 921 tests passed**（新增 6 条：assemble 前补绑 / 209ms 竞态补写 / 不覆盖 getter 非空 / 无卡不伪造 / head pack 补写 / head pack 关闭不补）。部署 desktop profile stamp `20261122-184030`，`verify-installed.mjs` 10 项 PASS。

### 10.5 残余边界（诚实）

- `ensureBound` 在 hook 里跑，会与 pre-step 的那次并行；两者都走 `inFlight` 去重与 `staged` 消费，但有极小窗口内可能各查一次候选。结果是幂等的（后写覆盖同值），只多一次 `/v3/meta/config/user/get`。
- 该 hook 只在 `ctx.on` 支持 `global` 的宿主上有效；不支持时整块 catch 掉并打 debug，行为退回改前（首轮无卡，pre-step 之后才有）。
