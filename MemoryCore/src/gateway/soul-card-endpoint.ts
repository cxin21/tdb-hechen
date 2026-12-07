/**
 * S2（判据 2/4/14）：GET /v3/soul/card 与 GET /v3/soul/turn —— 两条注入通道的唯一数据源。
 *
 * 合同（spec §2 / G2）：
 *   - 纯读：只调用 assembleSoulCard({persist:false}) 与 assembleSoulTurn，不写任何表。
 *   - 失败即降级：store 未就绪 → 503 soul_card_unavailable；渲染异常 → 503 soul_card_failed。
 *     插件侧对此一律 fail-open（拿不到就当没有这段注入），绝不因此阻断会话。
 *   - 不返回权重/算法名/轴名：卡文本由 v13 渲染器（card-v13.ts）决定，这里只加版本标识与九块元数据。
 */
import { createHash } from "node:crypto";
import type { URL } from "node:url";
import type { ServerResponse } from "node:http";
import type { CoreTenant, IMemoryStore } from "../core/store/types.js";
import type { AgentProfile } from "../core/soul/agent-profile.js";
import { assembleSoulCard, assembleSoulTurn, readPersistedCardMeta } from "../core/soul/card-service.js";
import { appendCardRender, extractSignaturePhrases } from "../core/soul/card-render-ledger.js";
import { assembleTurnState, type TurnStateAssembly } from "../core/soul/turn-state-assembler.js";
import { normalizePersonName } from "../core/person/resolve.js";
import { SEED_LABELS, SOUL_AXES, activationOf, normalizeDirection, seedStateFromSeeds } from "../core/soul/traits.js";

export interface SoulCardRouteDeps {
  getStore: () => IMemoryStore | null;
  /**
   * §6 运行时状态装配开关。缺省开启；传 false 时 turn 响应与本会话前逐字一致
   * （只有 text/openLoops/chars），供 A/B 回放与回退取证。
   */
  runtimeStateEnabled?: boolean;
  /** metadata 侧读表单人格（与 worker 同一端口）；缺席时卡里只有表单缺省。 */
  getReadAgentProfile?: () => ((agentId: string) => Promise<AgentProfile | null>) | null;
  /**
   * 判据6 端到端证明：每渲染一张卡，就把 (version, textHash, chars) 追加进这条 JSONL 账本。
   * 缺省 undefined = 不写（老调用方/单测逐字不变）。账本存在的意义只有一个：
   * 让 stats 能证明「插件注入的那串字节」= 「Core 渲染过的那串字节」，而不是插件自己跟自己对齐。
   */
  cardRenderLogPath?: string;
  logger?: { info?: (msg: string) => void; warn?: (msg: string) => void };
}

function tenantOf(url: URL): CoreTenant {
  const pick = (k: string): string => {
    const v = url.searchParams.get(k);
    return v && v.trim() !== "" ? v.trim() : "default";
  };
  return { teamId: pick("team"), userId: pick("user"), agentId: pick("agent") };
}

/** 一次最多认几个在场者：URL 不该能拉出一张无限长的名单。 */
const MAX_PARTICIPANTS = 8;
/** person_key 前缀（personKeyOf 两种分支：`p_<hash>` 与 `p_name_<hash>`）。 */
const PERSON_KEY_PREFIX = "p_";


/**
 * GET /v3/soul/labels —— 标签读面（Round19 契约新增）。
 *
 * 为什么单独开：`soul_trait_label` 是「会学习」的唯一净增长证据，但此前没有只读出口，
 * 退役后只能查库或翻 worker 日志。契约（新，无向后兼容要求）：
 *   - 200 { code: 0, data: { labels: [{label,status,definition,evidence,firstSeen,lastSeen}], counts:{seed,admitted,dormant}, includeDormant } }
 *   - 缺省过滤 dormant；`?includeDormant=1|true` 才带出来（退役的行仍可审计）。
 *   - store 未就绪 → 503 soul_labels_unavailable；读失败 → 503 soul_labels_failed。
 */
export async function handleSoulLabelsRoute(
  url: URL,
  method: string,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulCardRouteDeps,
): Promise<boolean> {
  if (method !== "GET" || url.pathname !== "/v3/soul/labels") return false;
  const store = deps.getStore();
  if (!store) {
    sendJson(res, 503, { code: 503, message: "soul_labels_unavailable" });
    return true;
  }
  const tenant = tenantOf(url);
  const flag = (url.searchParams.get("includeDormant") ?? "").toLowerCase();
  const includeDormant = flag === "1" || flag === "true";
  try {
    const all =
      typeof store.listSoulTraitLabels === "function"
        ? ((await Promise.resolve(store.listSoulTraitLabels(tenant))) ?? [])
        : [];
    // 已知三态固定给 0，其余状态（如将来新增 proposed）也计数：否则会出现在 labels 里、
    // 但 counts 里查不到的「隐身行」——读面看着比实际更健康（A1 Round19）。
    const counts: Record<string, number> = { seed: 0, admitted: 0, dormant: 0 };
    for (const row of all) {
      const key = String(row.status ?? "");
      if (key === "") continue;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const labels = all
      .filter((row) => includeDormant || row.status !== "dormant")
      .map((row) => ({
        label: row.label,
        status: row.status,
        definition: row.definition,
        evidence: row.evidence,
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
      }));
    sendJson(res, 200, { code: 0, data: { labels, counts, includeDormant } });
    return true;
  } catch (err) {
    deps.logger?.warn?.(`[soul-labels-endpoint] labels failed: ${err instanceof Error ? err.message : String(err)}`);
    sendJson(res, 503, { code: 503, message: "soul_labels_failed" });
    return true;
  }
}
/**
 * `?participants=` → 请求的在场者名单（阶段 2 / P2-B）。
 *   - 没传 → `undefined`（不过滤，旧行为）；
 *   - `participants=` 空串 → `[]`（不留任何人的档案行；跨人共性未实现，没有「全局共性行」可留）；
 *   - 逗号分隔，去空白、去空项、最多 8 个。
 * 这里只做切分，不解析名字——解析在 resolveParticipants（要读库）。
 */
export function personsOf(url: URL): string[] | undefined {
  const raw = url.searchParams.get("participants");
  if (raw === null) return undefined;
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_PARTICIPANTS);
}

export interface ResolveParticipantsOptions {
  /** 显式名单（`?participants=`），优先于 session。 */
  participants?: string[];
  /** 会话 id：没有显式名单时，用它取该会话最近一条带参与方的事件。 */
  session?: string;
}

/**
 * 把「在场者线索」解析成 person_key（阶段 2 / P2-B，两种形态按顺序试）：
 *   ① 已经是 person_key（`p_` 前缀）→ 原样用（不查库、不改写）；
 *   ② 展示名 → 在租户内用 `listSoulPersons` 的 display_name/aliases 归一化精确命中，
 *      命中恰好 1 条才用；0 条（没人叫这个名字）或 ≥2 条（重名）都**丢弃**——不猜。
 *
 * 三态返回（这是本函数的核心，不能压成 []）：
 *   - 显式 `participants`（含空串）→ 解析后的列表，可能是 `[]`；
 *   - 只给 session 且该会话最近一条 `persons_json` 非空 → 事件里那组 person_key；
 *   - 只给 session 但没事件 / 事件的 persons_json 为空 → `undefined`；
 *   - 什么都没给 → `undefined`。
 * 为什么 session 查不到不是 `[]`：`[]` 的语义是「按人过滤且不留任何人」（跨人共性未实现，
 * 不存在「只剩全局行」这一档），会把该会话本人的
 * `layer='human'` 行静默清空；未知≠没有，宁可不过滤。
 * session 路径读 `persons_json`（person_key 数组），不读 `participants_json`（展示名）。
 */
export async function resolveParticipants(
  store: IMemoryStore,
  tenant: CoreTenant,
  opts: ResolveParticipantsOptions = {},
): Promise<string[] | undefined> {
  if (opts.participants !== undefined) return toPersonKeys(store, tenant, opts.participants);

  const session = (opts.session ?? "").trim();
  if (session === "") return undefined;
  const episodes =
    typeof store.listSoulEpisodes === "function"
      ? ((await Promise.resolve(store.listSoulEpisodes(tenant, { limit: 2000 }))) ?? [])
      : [];
  const episode = episodes.find((e) => e.sessionId === session && (e.persons ?? []).length > 0);
  if (!episode) return undefined;
  return toPersonKeys(store, tenant, episode.persons ?? []);
}

/** 名单 → person_key（保序去重、截断）；名字未命中或重名一律丢弃。 */
async function toPersonKeys(
  store: IMemoryStore,
  tenant: CoreTenant,
  raw: ReadonlyArray<string>,
): Promise<string[]> {
  const direct: string[] = [];
  const names: string[] = [];
  for (const entry of raw) {
    const value = String(entry ?? "").trim();
    if (value === "") continue;
    if (value.startsWith(PERSON_KEY_PREFIX)) {
      direct.push(value);
      continue;
    }
    const normalized = normalizePersonName(value);
    if (normalized !== "") names.push(normalized);
  }

  const persons =
    typeof store.listSoulPersons === "function"
      ? ((await Promise.resolve(store.listSoulPersons(tenant))) ?? [])
      : [];

  // P2-B2 校验：`p_` 前缀的 key 也必须在本租户存在。
  // 不校验的话，调用方传一个不存在的 key 会原样进 data.persons，
  // 等于对「这个人在场」做了假声明；而实际过滤什么都没发生（text 与不带参相同），
  // 面板/日志读到的就是「声称按人过滤了、其实没过滤」。
  // store 没有按 key 取人的方法，这里用一次租户名单做集合判断；
  // 老实现（无 listSoulPersons）保留原样直通，避免把兼容口径弄坏。
  const knownKeys = new Set(persons.map((p) => p.personKey));
  const resolved = typeof store.listSoulPersons === "function"
    ? direct.filter((key) => knownKeys.has(key))
    : [...direct];
  if (names.length > 0) {
    for (const name of names) {
      const hits = persons.filter(
        (p) =>
          normalizePersonName(p.displayName) === name ||
          (p.aliases ?? []).some((alias) => normalizePersonName(alias) === name),
      );
      if (hits.length === 1) resolved.push(hits[0].personKey);
    }
  }
  return [...new Set(resolved)].slice(0, MAX_PARTICIPANTS);
}

/** SHA-256 (lowercase hex) of the card text: what the plugin's section-read hash must equal. */
function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Below this the axes have not moved at all; anything larger is a real drift. */
const TRAIT_DRIFT_EPSILON = 0.005;

/**
 * A3r4 第②条（2026-11-23）：把「valid_from == created_at 的分层比例」做成读侧自证。
 *
 * 为什么放在 meta 端点上：这是插件每次换卡前都会打的最轻一次探针，已经拿到了 store；
 * 在这里多回一组只读聚合，等于让任何人不用连库就能复核「证据时刻到底有没有被写进 valid_from」。
 * 口径：
 *   - rows / eq：该层行数、其中 valid_from 与 created_at 逐字相等的行数；
 *   - episodeHistoryRows / episodeHistoryEq：再按 meta_json.$.source = 'episode-history' 单列一档
 *     （这是本轮修复的主战场：建行时没传证据时刻，才会两者相等）。
 * 读不到 raw db 时返回 null（调用方据此**省略**该字段），绝不冒充 0——「没证据」和「比例是 0」是两件事。
 */
export interface PersonaValidFromAudit {
  layers: Array<{
    layer: string;
    rows: number;
    eq: number;
    episodeHistoryRows: number;
    episodeHistoryEq: number;
  }>;
  total: { rows: number; eq: number };
}

// A3r5（2026-11-23）：这条聚合必须按租户收窄。旧实现没有 WHERE，端点把全库
// 434 行 / 424 相等报给每个租户，而同刻该 agent 实际是 57/57——拿这个字段判
// 「本租户 valid_from 回填到不到位」会读到别人的数。tenant 是可选参数：传了才收窄，
// 老调用点（没有租户信息）保持全库口径，但端点这边一定传。
function readPersonaValidFromAudit(db: unknown, tenant?: CoreTenant): PersonaValidFromAudit | null {
  if (db === null || typeof (db as { prepare?: unknown }).prepare !== "function") return null;
  const scoped = tenant !== undefined;
  try {
    const stmt = (
      db as { prepare(sql: string): { all(...p: unknown[]): unknown[] } }
    ).prepare(
      `SELECT layer,
                COUNT(*) AS n,
                SUM(CASE WHEN valid_from = created_at THEN 1 ELSE 0 END) AS eq,
                SUM(CASE WHEN json_extract(meta_json, '$.source') = 'episode-history' THEN 1 ELSE 0 END) AS eh,
                SUM(CASE WHEN json_extract(meta_json, '$.source') = 'episode-history'
                          AND valid_from = created_at THEN 1 ELSE 0 END) AS ehEq
           FROM soul_persona
          ${scoped ? "WHERE team_id = ? AND user_id = ? AND agent_id = ?" : ""}
          GROUP BY layer
          ORDER BY layer`,
    );
    const rows = scoped
      ? stmt.all(tenant.teamId ?? "", tenant.userId ?? "", tenant.agentId ?? "")
      : stmt.all();
    const layers = rows.map((raw) => {
      const r = raw as Record<string, unknown>;
      return {
        layer: String(r.layer ?? ""),
        rows: Number(r.n ?? 0),
        eq: Number(r.eq ?? 0),
        episodeHistoryRows: Number(r.eh ?? 0),
        episodeHistoryEq: Number(r.ehEq ?? 0),
      };
    });
    return {
      layers,
      total: {
        rows: layers.reduce((s, x) => s + x.rows, 0),
        eq: layers.reduce((s, x) => s + x.eq, 0),
      },
    };
  } catch {
    return null;
  }
}


export async function handleSoulCardRoute(
  url: URL,
  method: string,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulCardRouteDeps,
): Promise<boolean> {
  const pathname = url.pathname;
  if (method !== "GET") return false;
  const isCard = pathname === "/v3/soul/card";
  const isTurn = pathname === "/v3/soul/turn";
  // A4r3：插件要能「拿版本号」而不是「拿整卡」——会话里的冻结卡只有在 Core 版本变了才该换，
  // 而旧实现只能靠卡龄 6h 猜，生产实测长会话能落后 Core 60 多个版本。
  // 这个端点只读最近一版快照的元信息（version/hash/chars），不渲染、不写、不推进版本。
  const isCardMeta = pathname === "/v3/soul/card/meta";
  if (!isCard && !isTurn && !isCardMeta) return false;

  const store = deps.getStore();
  if (!store) {
    sendJson(res, 503, { code: 503, message: "soul_card_unavailable" });
    return true;
  }
  const tenant = tenantOf(url);
  try {
    if (isCardMeta) {
      const meta = await readPersistedCardMeta(store, tenant);
      // 还没落过任何快照时 meta 为 null：这不是失败，是「Core 侧还没有卡」。
      // A4r4（2026-11-23）：这里的 version/hash/chars 是**已落库那一版快照**的元信息（tick 时刻的正文），
      // 而 /v3/soul/card 渲染的是**当下**的正文（含随时钟衰减的心境行）。两者版本号一致不代表字节一致：
      // 生产实测同一时刻 version 1342、快照 chars 1571 / live chars 1572。所以显式声明 source，
      // 免得有人拿 meta.hash 去校验 live 内容、稳定误判成「内容不同步」。
      // A3r4 第②条：顺手回一组只读聚合，让「证据时刻有没有写进 valid_from」不用连库就能复核。
      // 读不到 raw db 时整个字段省略（不是 0）——「没证据」不许显示成「比例达标」。
      // getRawDb 自己也可能抛（连接已关）：那是「这次读不到」，不是「卡读不出来」，
      // 所以单独兜住，绝不让辅助聚合把 200 打成 500。
      const audit = (() => {
        try {
          const rawGetter = (store as { getRawDb?: () => unknown } | null)?.getRawDb;
          if (typeof rawGetter !== "function") return null;
          return readPersonaValidFromAudit(rawGetter.call(store), tenant);
        } catch {
          return null;
        }
      })();
      sendJson(res, 200, {
        code: 0,
        data: meta === null ? null : { ...meta, source: "snapshot" as const },
        ...(audit === null ? {} : { personaValidFrom: audit }),
      });
      return true;
    }
    if (isCard) {
      const readAgentProfile = deps.getReadAgentProfile?.() ?? undefined;
      // P2-B：显式 participants 优先；只有 session 时按该会话最近一条事件反查在场者。
      // 两者都没给 → undefined（不过滤，与改前逐字节一致）；解析结果即使是空数组也照传
      // （`participants=` 的语义就是「按人过滤，且不留任何人」——跨人共性未实现）。
      const explicit = personsOf(url);
      const session = (url.searchParams.get("session") ?? "").trim();
      const persons =
        explicit === undefined && session === ""
          ? undefined
          : await resolveParticipants(store, tenant, {
              ...(explicit === undefined ? {} : { participants: explicit }),
              ...(session === "" ? {} : { session }),
            });
      const card = await assembleSoulCard({
        store,
        tenant,
        ...(readAgentProfile ? { readAgentProfile } : {}),
        // 默认 persist:false —— GET 无副作用是对外契约（card-service.ts:39-40）；卡正文含随时钟衰减的心境行，
        // 所以快照正文来自 tick、未必等于这一刻取到的正文（v1221 日志 hash 因此无法复算）。
        // ?audit=1 是显式审计开关：只有它会把「本次真正返回的正文」落一行快照，供事后按 hash 复算。
        persist: url.searchParams.get("audit") === "1",
        ...(persons === undefined ? {} : { persons }),
      });
      // 判据6：textHash 原本只活在响应体里，服务端不落任何痕迹 → stats 的证明面只能拿
      // 插件自报的两份 hash 互相对账（自证）。这里在渲染那一刻把同一串 64 hex 追加进账本，
      // 之后任意一条插件段行/绑定行带着它，就同时钉住「Core 渲染过」+「插件取走并注入」。
      // fail-open：账本 IO 失败不影响取卡（appendCardRender 内部吞异常）。
      const textHash = sha256Hex(card.text);
      if (deps.cardRenderLogPath !== undefined) {
        appendCardRender(deps.cardRenderLogPath, {
          ts: new Date().toISOString(),
          version: card.version,
          textHash,
          chars: card.chars,
          teamId: tenant.teamId,
          userId: tenant.userId,
          agentId: tenant.agentId,
          // 判据6「回复体现」的词表随行落账：渲染时抽一次，stats 侧就不用为了取词表再取一次卡
          // （再取一次会推进版本、破坏只读面）。
          signatures: extractSignaturePhrases(card.text),
        });
      }
      sendJson(res, 200, {
        code: 0,
        data: {
          version: card.version,
          hash: card.hash,
          textHash,
          text: card.text,
          chars: card.chars,
          // P1-2：两段载荷（身份段 + 末尾锚）。text 仍是卡面，老调用方不受影响；
          // 新调用方按段注入时先用 identity/anchor，缺失才回退 text。
          identity: card.identity,
          anchor: card.anchor,
          // P5：红线段单独给。它随卡变化（来自声明层 redlines_json），不能塞进插件静态契约段，
          // 也不再占卡面字数——插件的第三段就吃这一项。
          ...(card.redline ? { redline: card.redline } : {}),
          // P6：self 段是第一人称的她自己（只进提示词，不印在卡面上）。插件优先吃这一项，
          // identity/anchor/redline 保留一版兼容旧插件。
          ...(card.self ? { self: card.self } : {}),
          // P7（2026-11-25）：单段多节 MD —— 注入面的**唯一**人格段（性格节 2026-12-07 移出，见 ADR-0033）。self/anchor/redline
          // 三条保留只为对账旧日志与诊断；插件只吃这一项。缺省时（旧 Core）插件回退到
          // self，再回退到身份段/整卡，注入不会凭空消失。
          ...(card.prompt ? { prompt: card.prompt } : {}),
          // a4r2 环2：整卡 chars 不是注入量。这里给出真进提示词的字数与从不出现在提示词里的块，
          // 否则「卡覆盖率 55%」只能靠人肉比对日志才能发现。
          ...(card.coverage ? { coverage: card.coverage } : {}),
          labels: card.labels,
          warnings: card.warnings,
          sources: card.sources,
          // v13：九块的元数据（id/标题/字数/来源/置信/证据回指/块级警告）。v12 路径没有这一项。
          ...(card.schema ? { schema: card.schema } : {}),
          ...(card.blocks ? { blocks: card.blocks } : {}),
          dirty: card.dirty,
          seeded: card.seeded,
          // P2-B：回显这次真正用于过滤的 person_key；未过滤（没传 participants/session）时不出现
          // 这个字段——空数组是有语义的（只剩全局行），不能拿它冒充「不过滤」。
          ...(persons === undefined ? {} : { persons }),
        },
      });
      return true;
    }
    // 2026-11-27（用户 m01230「要每轮实时」）：第四、五段（我的性格 / 我当前的情绪）不再靠
    // 冻结的卡，改为尾巴每轮现渲染。sections 与 text 分开给：旧调用方只读 text 时逐字不变，
    // 插件按段注入。装配自身 fail-open——出错就没有 sections，绝不打掉整条注入。
    const turnReadAgentProfile = deps.getReadAgentProfile?.() ?? undefined;
    // W5（ADR-0037）：GET 是面板/回溯用的只读通道，话题从 ?focus= 来；不带就不注入生活段。
    const turnFocus = (url.searchParams.get("focus") ?? "").trim().slice(0, 800);
    const turn = await assembleSoulTurn({
      store,
      tenant,
      ...(turnReadAgentProfile ? { readAgentProfile: turnReadAgentProfile } : {}),
      ...(turnFocus === "" ? {} : { focusText: turnFocus }),
    });
    const data: Record<string, unknown> = { text: turn.text, openLoops: turn.openLoops, chars: turn.text.length };
    if (turn.sections) data.sections = turn.sections;
    // §6：运行时状态与 400 字尾巴分开给——插件用独立字段注入，旧 text 逐字不变，
    // 缓存也能按 stateHash 分辨「同一句话、不同心境」。装配自身 fail-open：出错就不带 state，
    // 绝不让一次 SQLite 失败把整条注入打掉。
    if (deps.runtimeStateEnabled !== false) {
      const state = await readTurnStateSafely(store, tenant, url, deps);
      if (state) data.state = state;
    }
    sendJson(res, 200, { code: 0, data });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.logger?.warn?.(`[soul-card-endpoint] ${isCard ? "card" : "turn"} failed: ${message}`);
    sendJson(res, 503, { code: 503, message: isCard ? "soul_card_failed" : "soul_turn_failed" });
    return true;
  }
}

/**
 * §6：turn 侧运行时状态读取。personKey 只认显式 `person` 参数或唯一 participant；
 * 解析不出来就不带关系段（装配器里 fail-closed），session 用来取 working_state。
 * 这里再包一层 try/catch：装配器内部已逐读降级，外层只兜它自己也想不到的错。
 */
async function readTurnStateSafely(
  store: IMemoryStore,
  tenant: CoreTenant,
  url: URL,
  deps: SoulCardRouteDeps,
): Promise<TurnStateAssembly | undefined> {
  try {
    const explicit = (url.searchParams.get("person") ?? "").trim();
    const persons = personsOf(url);
    const personKey = explicit !== "" ? explicit : persons && persons.length === 1 ? persons[0] : undefined;
    const sessionId = (url.searchParams.get("session") ?? "").trim();
    // §6「边界」段：红线属于表单人格（metadata 侧），不是灵魂表的一部分，
    // 所以由端点读出来交给装配器——否则动态段永远缺这一段（票面五段只落地四段）。
    const redlines = await readRedlines(deps, tenant, url);
    // §8 的 400 是「标头 + 正文」总预算；插件把标头占位通过 stateBudget 传进来，
    // 端点只负责夹住上限，正文就不会顶穿总预算、也不会被插件二次裁掉尾行。
    const requestedBudget = Number(url.searchParams.get("stateBudget") ?? "");
    const dynamicMaxChars =
      Number.isFinite(requestedBudget) && requestedBudget > 0 ? Math.floor(requestedBudget) : undefined;
    return await assembleTurnState({
      store,
      tenant,
      ...(personKey ? { personKey } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(redlines.length > 0 ? { redlines } : {}),
      ...(dynamicMaxChars === undefined ? {} : { dynamicMaxChars }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.logger?.warn?.(`[soul-card-endpoint] turn state skipped: ${message}`);
    return undefined;
  }
}

/**
 * 表单红线里当前仍生效的那几条（active 不为 false）。读不到就返回空数组：
 * 缺边界段比拿失效红线去约束此刻更安全。
 */
async function readRedlines(
  deps: SoulCardRouteDeps,
  tenant: CoreTenant,
  url: URL,
): Promise<string[]> {
  try {
    const read = deps.getReadAgentProfile?.();
    if (typeof read !== "function") return [];
    const agentId = (url.searchParams.get("agent") ?? tenant.agentId ?? "").trim();
    if (agentId === "") return [];
    const profile = await read(agentId);
    const list = profile?.redlines ?? [];
    const out: string[] = [];
    for (const item of list) {
      if (item.active === false) continue;
      const text = String(item.text ?? "").trim();
      if (text !== "") out.push(text);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * GET /v3/soul/trait-state —— 表单「你设定的 / 它现在」两栏的唯一数据源（spec §5）。
 *
 * 只读：读 soul_trait_state 的当前 state 与表单种子，按标签算激活度（不返回轴名、权重算法）。
 *
 * 两条口径（2026-11-07 复验修正）：
 *   1) 只出「真的存在」的标签：表单声明过的 ∪ soul_trait_label 里 evidence>0 且未 dormant 的。
 *      此前用 SEED_LABELS 全量铺 18 条，零方向标签的 act 恒为 0.5，等于凭空造出
 *      「18 个特质、全是 0.5」；没设定过的种子不许出现在 traits 里。
 *   2) drifted 比同量纲的量：|state[axis] − seedState[axis]| > TRAIT_DRIFT_EPSILON（任一轴）。
 *      此前拿 act（0..1、零漂移恒 0.5）去比声明权重（Σ=1 归一），量纲不同 → 零漂移也判漂移；
 *      后来改用 TRAIT_MAX_STEP 当阈值，一粒种子级微动也会被报成 drifted（审墨 A2）。
 *      标签层面的展示仍用 act（nowWeight）。
 *   3) 没有 soul_trait_state 行时用 seedStateFromSeeds(profile.traits) 兜底（与卡同源）：
 *      否则这一屏给 0.5、卡给 0.8/0.7/0.7/0.6，两个数字互相矛盾。data.seedSource 说明
 *      这一屏是「真状态」还是「刚由表单种子推出来的」。
 *
 * 失败即降级：store 未就绪 / 读失败 → 503；成功体一律走 { code: 0, data } 信封，
 * 与 /v3/soul/card、/v3/soul/turn 同形（此前这条是裸 JSON，Panel 要写两套解析）。
 */
export async function handleSoulTraitStateRoute(
  url: URL,
  method: string,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulCardRouteDeps,
): Promise<boolean> {
  if (method !== "GET" || url.pathname !== "/v3/soul/trait-state") return false;
  const tenant = tenantOf(url);
  const store = deps.getStore();
  if (!store) {
    sendJson(res, 503, { code: 503, message: "soul_trait_state_unavailable" });
    return true;
  }
  try {
    const state = typeof store.readSoulTraitState === "function"
      ? await Promise.resolve(store.readSoulTraitState(tenant))
      : null;
    const labelRows =
      typeof store.listSoulTraitLabels === "function"
        ? ((await Promise.resolve(store.listSoulTraitLabels(tenant))) ?? [])
        : [];
    const readProfile = deps.getReadAgentProfile ? deps.getReadAgentProfile() : null;
    const profile = readProfile ? await readProfile(tenant.agentId) : null;

    const declared = (profile?.traits ?? []).filter((t) => Number.isFinite(Number(t.weight)));
    const seedWeights = new Map<string, number>(declared.map((t) => [t.label, Number(t.weight)]));
    const seeds = new Map(SEED_LABELS.map((s) => [s.label, s]));
    const rowsByLabel = new Map(labelRows.map((r) => [r.label, r]));

    // ① 声明过（按表单顺序） ② 有证据的自生长标签（evidence>0 且未 dormant，按标签名稳定排序）
    const grown = labelRows
      .filter((r) => !seedWeights.has(r.label) && (r.evidence ?? 0) > 0 && r.status !== "dormant")
      .map((r) => r.label)
      .sort((a, b) => a.localeCompare(b));
    const labels = [...declared.map((t) => t.label), ...grown];

    // 无 state 行时与卡同源：用表单种子现算一份 state（card-service 也是这么兜的），
    // 页面两栏因此不会出现「卡 0.8、表单 0.5」这种自相矛盾的数字。
    const seedState = seedStateFromSeeds(declared);
    const seedSource: "state" | "seed" = state ? "state" : "seed";
    const effectiveState = state ? state.state : seedState;
    const referenceSeed = state?.seedState ?? seedState;
    // 漂移按轴向量比（两边同在 [-1,1]）：超过 epsilon 才算漂；TRAIT_MAX_STEP 是单 tick 上限，
    // 拿它当阈值时一粒种子级微动也会报 drifted（审墨 A2）。
    const driftMax = SOUL_AXES.reduce(
      (m, axis) => Math.max(m, Math.abs(effectiveState[axis] - referenceSeed[axis])),
      0,
    );
    const drifted = driftMax > TRAIT_DRIFT_EPSILON;

    const traits = labels.flatMap((label) => {
      const seed = seeds.get(label);
      const row = rowsByLabel.get(label);
      const rawDirection = seed?.direction ?? row?.direction;
      if (!rawDirection) return [];
      const direction = normalizeDirection(rawDirection);
      return [{
        label,
        seedWeight: Number((seedWeights.get(label) ?? 0).toFixed(2)),
        nowWeight: Number(activationOf(effectiveState, direction).toFixed(2)),
        drifted,
      }];
    });

    sendJson(res, 200, {
      code: 0,
      data: {
        agentId: tenant.agentId,
        updatedAt: state?.updatedAt ?? null,
        seedSource,
        traits,
      },
    });
    return true;
  } catch (err) {
    deps.logger?.warn?.(
      `[soul-trait-state] failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    sendJson(res, 503, { code: 503, message: "soul_trait_state_failed" });
    return true;
  }
}
