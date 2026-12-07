import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
// The host hands `.volatile()` fields over as cosmokit references, not values
// (settings form write-through). `resolvePluginConfig` unwraps them first; calling
// `normalizeConfig` directly drops every volatile path back to its default —
// baseUrl → 8420, debug → false, the config identity triple → empty.
import { resolvePluginConfig } from './config-schema.js';
import { combineLoggers, createDebugLog, resolveDebugLogPath } from './debug-log.js';
// P7：答案口径与记忆工具纪律不再单独成段，已并入 Core 渲染的人格九节【记忆】。
// 这里只留版本号给 ready 行做诊断。
import { GUIDANCE_VERSION } from './guidance.js';
import { agentKey, sessionKey } from './ids.js';
import { applyIdentity, identityStateOf, listCandidates, resolveIdentityFromUserKey } from './identity.js';
import { MemoryClient, type ConversationMessage, type MemoryIdentity, type RecallBlockResult, type TurnEndPayload } from './memory-client.js';
import { defaultOutboxPath, Outbox } from './outbox.js';
import { createInjectionLog, recordInjection } from './injection-log.js';
import { UsageRetryQueue } from './usage-retry.js';
import {
  createPersonaCard,
  PERSONA_PROMPT_SECTION_NAME,
  PERSONA_STATE_MAX_CHARS,
  PERSONA_STATE_SECTION_HEADER,
  type PersonaCardHandle,
} from './persona-card.js';
import { composePromptText, createPromptPack, type PromptPackParts } from './prompt-pack.js';
import { createCatalogProvider, type AgentSkill } from './skill-provider.js';
import { listKnowledgeResourcesForCatalog } from './tools/knowledge.js';
import { recallKey, RECALL_INFLIGHT_MAX_ENTRIES, RecallCache, RecallInflight } from './recall-cache.js';
import { clampBlockByLines, recallBlockText } from './recall-source.js';
// One runner for the head pack and one for the volatile block: every segment
// lives in src/segments/*.ts and self-registers (see src/segments/index.ts), so
// this file does not grow when a new data source is added.
import {
  headPackSegmentSpecs,
  runHeadPackSegments,
  runVolatileSegments,
  segmentSummary,
  type SegmentDeps,
} from './segments/index.js';
// The L2 segment owns its own status line (task-103): the mount line and the
// head-pack debug line both quote it, so a scene index that failed reads as
// `l2=fail:http_404` instead of silently emptying half the head pack.
import { l2StatusForDebug, l2StatusSummary } from './segments/l2.js';
// Session identity (task-117 v4): chosen once in the composer chip, bound to the
// session on its first turn and used by every later v3 call.
// 「本次不关联」判据（m00125 拍板：declined = 一切都不注入）也要在宿主目录发布与
// 尾段补丁两处拦，所以判据函数随 store 一起 import。
import {
  installSessionIdentity,
  SessionIdentityStore,
  cardClearedSource,
  isDeclinedBinding,
} from './session-identity.js';
// 分支身份继承（B11）：父会话把自己的身份写成一条 plugin record，子会话在继承来的
// 前缀里读回父 id —— 宿主的 UI 分支不带 header.parentSession（详见模块注释）。
import { appendBranchIdentity, readBranchParentId, readBranchParentRecord } from './branch-identity.js';
// TDB service stack: `dsh-tdb-lifecycle` is the only thing that starts/stops it
// (task-26). This plugin keeps a thin same-origin proxy for the settings page.
import { registerLifecycleControl } from './lifecycle-control.js';
// The composer identity chip's transport (task-117 v4): two same-origin routes
// the client bundle fetches, because it cannot reach this Node side directly.
import { registerIdentityControl } from './identity-control.js';
import { SESSION_INIT_MODULE, resolveUserSessionInitDecision } from './user-session-init.js';
import { SkillClient } from './skill-client.js';
// Tool surfaces are modules too: src/tools/*.ts self-register, and the loop in
// section 4 registers whatever the config leaves enabled.
import { enabledToolModules } from './tools/index.js';
import type { ToolIdentity } from './tools/registry.js';
import type { AgememContext, LoggerLike, SkillsService, ToolDefinitionShape, ToolsService } from './types.js';
import { extractTurnClaim, formatVolatileBlock, installVolatile, type VolatileTurnContext } from './volatile.js';
import { computeScene, formatSceneLine } from './scene.js';
import { toToolEvents } from './tool-events.js';
// P7 输出侧（shadow）：把助手输出送 /v3/soul/gate。只记不拦，见 gate-report.ts 的模块说明。
import { SOUL_GATE_PATH, createSoulGateOnce, soulGateDedupeKey, toSoulGateReport, type SoulGateReportPayload } from './gate-report.js';
import { installWriteback, type SkillWritebackPayload } from './writeback.js';
/**
 * dsh native memory plugin (@tdb/agemem-dsh).
 *
 * Scope (v0): three host seams, each fail-open, plus one tool.
 * 1. Session head pack  — a stable system-prompt section, fetched once and
 *    frozen, invalidated on the host's `compaction/start` / `compaction/end`
 *    events (refreshMs is only the fallback). Never blocks prompt assembly.
 * 2. Per-turn volatile  — one appended plugin message per turn (tail only, so
 *    the prompt prefix stays byte-stable for the provider's KV cache).
 * 3. Turn writeback     — collected from session events, queued to a local
 *    outbox on turn close, delivered fire-and-forget (never on the turn path).
 *
 * Canonical host facts behind these choices: docs/ops/dsh-plugin-probe-report.md.
 * Core contract: the v3 data plane (core/read, atomic/search, scenario/ls,
 * conversation/add) — the `/v3/dsh/*` endpoints in the spec have no
 * implementation in MemoryCore and are not used anywhere below.
 */
export const name = 'tdb-agemem-dsh';
/**
 * Only `systemPrompt` is injected: Cordis 4 treats every injected service as
 * required, and headless compositions may not provide `credentials` or
 * `tools`. Those two are read through `ctx.reflect.get`, which never throws.
 */
export const inject = ['systemPrompt'];
/** Host section order for the deployment persona suffix (this build: 10200). */
const DEPLOYMENT_PERSONA_SUFFIX_ORDER = 10200;
/**
 * Budget for the one-shot wait on a COLD head pack inside the assemble hook.
 *
 * The pack is fetched on mount, before any agent exists, and its section getter
 * is synchronous; a pack still in flight when the first prompt is assembled
 * therefore stays out of that prompt for the whole first turn. Measured on
 * session-e5565a2d (2026-11-22): the L2 index was absent from the 435785-char
 * prompt for exactly this reason. Paid at most once per process — afterwards the
 * pack is cached and the wait collapses to a no-op.
 */
const ASSEMBLE_COLD_PACK_WAIT_MS = 1500;
/**
 * Mount-time budget for identity resolution (three sequential metadata calls).
 * Mount is one-shot, not a turn, so a short stall is acceptable — but never a
 * long one: an unreachable core would otherwise delay the whole host start.
 */
/**
 * How long a writeback waits for the session to acquire an identity before the
 * outbox moves it to the dead-letter file as identity-unresolved. The turn's own
 * resolution runs once more after this, so a core that came back gets a chance to
 * bind the session before the data stops being worth keeping.
 */
const IDENTITY_HOLD_BACK_MS = 30 * 1000;

const IDENTITY_RESOLUTION_BUDGET_MS = 4000;
/** Resolve with a deadline; a stalled promise becomes `undefined`, never a hang. */
function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    // Do not keep the process alive for a deadline that no longer matters.
    (timer as unknown as { unref?: () => void }).unref?.();
    const done = (value: T | undefined): void => {
      clearTimeout(timer);
      resolve(value);
    };
    promise.then(done, () => done(undefined));
  });
}
// composeHeadPack lives in its own module so the segment modules can use it
// without an import cycle; re-exported here because the tests and the docs
// reference it through the plugin entry.
import { composeHeadPack } from './head-pack-compose.js';
export { composeHeadPack, personaListsPath } from './head-pack-compose.js';
export type { ComposeHeadPackOptions } from './head-pack-compose.js';
/** One volatile-block fetch: the text plus what produced it (for the debug line). */
interface VolatileBlock {
  text: string;
  source: 'recall' | 'atomic' | 'none';
  entriesKept: number;
  /** Characters contributed by the capability segments (wiki / knowledge). */
  extrasChars?: number;
  /**
   * 记忆段（召回 + 能力段 + 场合行，不含 persona turn / 运行时状态）。
   * §6：只有它进 recall 缓存；turn 每次重取，否则同一句话十分钟内会拿旧心境。
   */
  memoryText?: string;
  /** §8：本轮运行时状态证据，随块写进注入日志（不进 prompt 正文）。 */
  audit?: {
    state?: unknown;
    flags?: unknown;
    asOf?: string;
    stateHash?: string;
    flagTrace?: unknown;
    evidenceIds?: unknown;
    dynamicText?: string;
    injectedStateLines?: number;
    /** 状态没进 prompt（或只进了一部分）的原因。 */
    stateDropped?: string;
    /** 状态里被裁掉的行数（部分丢弃时才有）。 */
    droppedStateLines?: number;
  };
}
/**
 * Resolve on `promise` or after `timeoutMs`, whichever comes first. Used for
 * the optional capability segments: their round trips are nice-to-have, and a
 * slow knowledge list must never hold agent/pre-step past the volatile budget
 * (the host would drop the WHOLE block, memories included).
 */
async function withDeadlineMs<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(1, timeoutMs));
        // Do not keep the host process alive for a segment deadline.
        if (typeof timer === 'object' && timer !== null && typeof (timer as { unref?: () => void }).unref === 'function') {
          (timer as { unref: () => void }).unref();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/** Text blocks in a host message (blocks or a plain string). */
export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    const text = (block as { text?: unknown })?.text;
    if (typeof text === 'string') parts.push(text);
  }
  return parts.join('\n');
}
function getService<T>(ctx: AgememContext, serviceName: string): T | undefined {
  try {
    const found = ctx.reflect?.get(serviceName);
    return (found as T | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}
/**
 * The host's question service.
 *
 * Read through `reflect.get(name, false)` and never as a bare property: this
 * plugin declares `inject = ['systemPrompt']`, and the host's context proxy
 * throws `cannot get property "userQuestions" without inject` on a property
 * read of an undeclared service (measured in the task-117 e2e — the direct
 * read killed the picker and the session fell back to `source: skipped`).
 * `strict: false` also returns a service whose provider fiber is not (yet)
 * active, which is what a sibling entry composed later looks like from here.
 */
/**
 * Debug line for an unbound session. Two cases, two meanings — and the old
 * single message lied in the second one:
 *
 *  * a configured triple exists ⇒ this call really does use it (the session
 *    just has not picked an agent yet);
 *  * no triple (identity comes from the user key, which is still resolving, or
 *    failed) ⇒ the call carries NO isolation identity. Saying "using the
 *    configured triple" there sent a live e2e hunting a config bug that did not
 *    exist (measured 2026-11-01 01:52:21, resolution finished at :22.763).
 */
export function unboundIdentityMessage(hasConfiguredTriple: boolean): string {
  return hasConfiguredTriple
    ? 'agemem: session identity not bound yet; using the configured triple for this call'
    : 'agemem: session identity not bound yet and no configured triple; this call carries no isolation identity while the user key resolves';
}

/**
 * 绑定的三元组 → 人格卡的取卡目标。
 *
 * - 返回 identity 字符串：按它调接口取卡，成功后原子覆盖该会话的卡；
 * - 返回 `null`：「明确不关联」，清掉该会话的卡；
 * - 返回 `undefined`：这次没绑成，但也没有「不关联」的意思——保留现状。
 *
 * 三者必须分开。把「没绑成」并在「不关联」里，就会在切换人设的那一轮先清卡、
 * 等下一次绑定才补上，那一轮提示词里没有任何人格（2026-11-08 02:14 现场：
 * 02:14:15.990 清卡、02:14:23.491 才绑上 374 字符）。
 */
export function personaBindTarget(binding: {
  teamId: string;
  userId?: string;
  agentId?: string;
  associate?: boolean;
}): string | undefined | null {
  if (binding.associate === false) return null;
  if (binding.teamId === '') return undefined;
  return binding.teamId + '/' + (binding.userId ?? '') + '/' + (binding.agentId ?? '');
}


/**
 * Where the per-session bindings live. Next to the outbox by default: both are
 * this plugin's own state under DSH_HOME, and keeping them together means one
 * directory to delete when an operator wants a clean slate.
 */
function sessionStatePathFor(configured: string, outboxPath: string): string {
  const explicit = typeof configured === 'string' ? configured.trim() : '';
  if (explicit !== '') return explicit;
  const outbox = typeof outboxPath === 'string' && outboxPath.trim() !== '' ? outboxPath.trim() : defaultOutboxPath();
  return join(dirname(outbox), 'session-identity.json');
}
/** The credentials seam as this plugin uses it: a ref resolves to its value. */
interface CredentialsLike {
  resolve(ref: string): Promise<{ value?: string } | undefined>;
}
/** How long mount waits for a lazily-provided seam, and how often it re-checks. */
const SEAM_WAIT_MS = 800;
const SEAM_POLL_MS = 25;
/**
 * Mount-time wait for the tools service — the same trap as the credentials seam.
 * The entry is composed before sibling services exist, so a single lookup at
 * apply() time found nothing and memory_recall was never registered for the
 * whole life of the process (measured: the tool was missing from every session
 * while no error was logged, because the branch just took the else path).
 */
const TOOLS_WAIT_MS = 800;
/**
 * Wait (briefly) for a seam that a SIBLING entry provides.
 *
 * Resolving `ctx.reflect.get('credentials')` exactly once at mount lost every
 * key on a real composition: the entry exists in the composed config, but its
 * service object is not there yet when a plugin patched in after it runs. The
 * measured symptom was `keySource=none, userKeySource=none` in the ready line at
 * +228ms, while the very same refs resolved to 64- and 6-character values 500ms
 * later. One bounded wait at mount is enough; per-request waits would put this
 * delay on the turn path.
 */
async function waitForService<T>(
  ctx: AgememContext,
  serviceName: string,
  timeoutMs: number,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = getService<T>(ctx, serviceName);
    if (found !== undefined) return found;
    if (Date.now() >= deadline) return undefined;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, SEAM_POLL_MS);
      // Never keep the host process alive just for this probe.
      const unref = (timer as unknown as { unref?: () => void }).unref;
      if (typeof unref === 'function') unref.call(timer);
    });
  }
}
/**
 * Dead-letter reason class for a write failure. Auth is its own class because it
 * is a configuration bug (wrong key), not a core outage: retrying it burns
 * attempts and floods the log.
 */
/**
 * Flatten a host schema rejection into its original fields. The host throws
 * HarnessError-like objects whose `violations` array names the exact rule
 * (e.g. "parameters.limit.required must be true when present"); logging the
 * object alone loses them in host-specific formatting.
 */
function describeRegistrationError(error: unknown): string {
  if (!error || typeof error !== 'object') return String(error);
  const record = error as { code?: unknown; name?: unknown; message?: unknown; violations?: unknown; cause?: unknown };
  const parts: string[] = [];
  if (record.code !== undefined) parts.push('code=' + String(record.code));
  if (record.name !== undefined) parts.push('name=' + String(record.name));
  if (record.message !== undefined) parts.push('message=' + String(record.message));
  if (record.violations !== undefined) {
    const violations = Array.isArray(record.violations) ? record.violations.map(String) : [String(record.violations)];
    parts.push('violations=' + violations.join('; '));
  }
  if (record.cause !== undefined) parts.push('cause=' + String(record.cause));
  // A flat, greppable string beats an object: the desktop log is a text file and
  // host loggers disagree on how they render nested values ([object Object]).
  return parts.length > 0 ? parts.join(' ') : String(error);
}
function classifyWriteFailure(status: number | undefined, family: string): string {
  if (status === 401 || status === 403) return 'auth';
  if (typeof status === 'number') return family + '-http';
  return family + '-transport';
}
export async function apply(ctx: AgememContext, rawConfig?: unknown): Promise<void> {
  const { config, warnings } = resolvePluginConfig(rawConfig);
  // A desktop/GUI host has no readable stderr, so a debug install mirrors every
  // line into a file as well (see debug-log.ts). Constructed only when debug is
  // on: a plain install must not create files or directories.
  const debugLog = config.debug
    ? createDebugLog({ filePath: resolveDebugLogPath(config.debugLogFile, process.env) })
    : undefined;
  const log: LoggerLike | undefined = combineLoggers(ctx.logger, debugLog?.logger);
  // 端到端证据日志：常驻（不吃 config.debug）。记录「卡/轮次块到底注入了多少字节」，
  // 是 L2 证据；写失败只会让它自己静默，不影响注入（fail-open）。
  const injectionLog = createInjectionLog({
    onError: (error) => log?.warn?.('agemem: injection log disabled after a write failure', error),
  });
  log?.debug?.('agemem: persona injection log -> ' + injectionLog.path);
  for (const warning of warnings) log?.warn?.('agemem: config ' + warning);
  if (debugLog !== undefined) log?.debug?.('agemem: debug log mirror -> ' + debugLog.path);
  if (!config.enabled) {
    log?.debug?.('agemem: disabled by config');
    return;
  }
  // The seam is looked up PER CALL and waited for once: see waitForService. A
  // single mount-time lookup silently disabled both credential layers on a real
  // composition (the entry was composed, the service object was not there yet).
  let seamWaited = false;
  const resolveCredential = async (ref: string): Promise<string | undefined> => {
    try {
      let service = getService<CredentialsLike>(ctx, 'credentials');
      if (service === undefined && !seamWaited) {
        seamWaited = true;
        service = await waitForService<CredentialsLike>(ctx, 'credentials', SEAM_WAIT_MS);
        if (service === undefined) {
          log?.debug?.('agemem: the credentials seam is not mounted; falling back to the environment for ' + ref);
        }
      }
      const hit = await service?.resolve(ref);
      const value = hit?.value;
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
    } catch {
      // Credentials seam unavailable or broken: fall back to the environment.
      return undefined;
    }
  };
  const resolveApiKey = async (): Promise<string | undefined> => {
    // Order: explicit config.apiKey → credentials.resolve(apiKeyRef) → env[apiKeyRef].
    // The inline value wins on purpose: a desktop profile may have no credentials
    // store (or a stale entry), and a configured key that silently lost to the
    // seam would look like "the core has no memory" instead of a bad key.
    const inline = config.server.apiKey.trim();
    if (inline !== '') return inline;
    const ref = config.server.apiKeyRef;
    const fromSeam = await resolveCredential(ref);
    if (fromSeam !== undefined) return fromSeam;
    const fromEnv = process.env[ref];
    return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : undefined;
  };
  /**
   * Same three-step order as the core key: explicit server.userKey →
   * credentials.resolve(userKeyRef) → env[userKeyRef]. The user key only
   * RESOLVES the identity; it is never sent to the core as a Bearer token and
   * never written into a prompt.
   */
  const resolveUserKey = async (): Promise<string | undefined> => {
    const inline = config.server.userKey.trim();
    if (inline !== '') return inline;
    const ref = config.server.userKeyRef;
    const fromSeam = await resolveCredential(ref);
    if (fromSeam !== undefined) return fromSeam;
    const fromEnv = process.env[ref];
    return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : undefined;
  };
  /** Where the USER key would come from — never the value itself. */
  const userKeySource = async (): Promise<string> => {
    if (config.server.userKey.trim() !== '') return 'config';
    const ref = config.server.userKeyRef;
    if (await resolveCredential(ref) !== undefined) return 'credentials:' + ref;
    const fromEnv = process.env[ref];
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return 'env:' + ref;
    return 'none';
  };
  // One warning per failure CLASS, not per request: a misconfigured core
  // otherwise floods the log on every recall/head-pack/writeback attempt while
  // still failing open. Everything below stays silent after its first warn.
  const warned = {
    auth: false,
    recall: false,
    // 404 (endpoint disabled), 422 (missing isolation headers — permanent for the
    // process) and 504 (upstream timeout) each warn once and then change the
    // circuit below: a per-turn 422 was invisible for an entire release because
    // every failure looked like "the core has no memory".
    'recall.404': false,
    'recall.422': false,
    'recall.504': false,
    'write.l0': false,
    'write.skill': false,
    'outbox.dead': false,
    // P1-B W3 观测面：一条工具事件被 Core 拒（形状/置信度/鉴权）时只报一次。
    'soul.event.failed': false,
    // P7 输出侧：gate 判定被拒/超时只报一次（shadow 期它本来就不该影响回合）。
    'soul.gate.failed': false,
    identity: false,
  };
  const warnOnce = (flag: keyof typeof warned, message: string, context?: unknown): void => {
    if (warned[flag]) return;
    warned[flag] = true;
    // Never emit a trailing "undefined": some hosts stringify extra args.
    if (context === undefined) log?.warn?.(message);
    else log?.warn?.(message, context);
  };
  // A MUTABLE identity box: the client reads it per request (isolation headers,
  // missingIdentity), so resolving from a user key after construction updates
  // every later call without rebuilding the client.
  const identity: MemoryIdentity = {
    serviceId: config.server.serviceId,
    teamId: config.server.teamId.trim(),
    agentId: config.server.agentId.trim(),
    userId: config.server.userId.trim(),
  };
  /** Every listener/effect this mount owns; drained on dispose (and by tests). */
  const disposers: Array<() => void> = [];
  const identityStore = new SessionIdentityStore({
    statePath: config.identity.rememberSession ? sessionStatePathFor(config.identity.statePath, config.writeback.outboxPath) : undefined,
    log,
  });
  /**
   * 唯一身份入口（2026-11-27 用户 m01874「保证单一身份注入」）。
   *
   * 会话绑定优先，没有绑定退回挂载三元组；空 teamId（用户选了「本次不关联」）
   * 返回 undefined，调用方据此当成**没有身份**，绝不伪造一个空身份去查。
   *
   * 为什么必须只有这一处：这次故障就是四处各取各的造成的——记忆客户端读绑定、
   * 卡读绑定、工具读 identityStore.get(latestSessionId)、wiki 段读 config.server，
   * 于是同一个会话在四个地方有四个租户（wiki 段拿的是空串）。现在
   * identityFor / cardIdentityOf / liveIdentity / SegmentDeps.identity /
   * ToolModuleDeps.identity 全是它的薄包装。
   *
   * sessionId 省略时用「进程最近服务的会话」——只有真拿不到会话的调用方才这样
   * （宿主的 skill provider options 只有 {cwd, signal}）。
   */
  const identityOf = (sessionId?: string): MemoryIdentity | undefined => {
    const bound = identityStore.get(sessionId ?? latestSessionId);
    const triple = bound ?? identity;
    if (triple.teamId === '') return undefined;
    return {
      serviceId: identity.serviceId,
      teamId: triple.teamId,
      agentId: triple.agentId ?? '',
      userId: triple.userId ?? '',
      ...(bound?.taskId !== undefined ? { taskId: bound.taskId } : {}),
    };
  };
  /**
   * 「本次不关联」的会话级判据（2026-12-04 拍板：declined = 一切都不注入）。
   * 与卡清空（personaBindTarget）同一数据源（identityStore + isDeclinedBinding），
   * 只是有绑定行才判 declined——无绑定 / skipped / unconfigured 不受影响，那是
   * 兜底与自愈的活，不是用户的拒绝。
   * 消费点：技能目录 provider 运行时、readFrozenTail、repairAssembledCard。
   */
  const isSessionDeclined = (sessionId?: string): boolean => {
    if (sessionId === undefined || sessionId === '') return false;
    const binding = identityStore.get(sessionId);
    return binding !== undefined && isDeclinedBinding(binding);
  };
  // Session bindings live here (not in the box above): a binding overrides the
  // configured triple for ONE session and must never leak into the fallback
  // every other session relies on.
  /**
   * 这一次取卡该用哪个身份（task-32）。会话已有绑定就用绑定，否则退回挂载三元组
   * ——与 `identityFor` 完全同一口径（同一份 identityOf），避免「记忆按 A 队取、卡按 B 队取」。
   * 空 teamId（显式「不关联」）返回 undefined，调用方据此清卡。
   */
  const cardIdentityOf = (sessionId: string): string | undefined => {
    const triple = identityOf(sessionId);
    if (triple === undefined) return undefined;
    return triple.teamId + '/' + triple.userId + '/' + triple.agentId;
  };
  let warnedUnbound = false;
  let warnedNoIdentity = false;
  const client = new MemoryClient({
    baseUrl: config.server.baseUrl,
    maxRequestBytes: config.writeback.maxRequestBytes,
    maxResponseBytes: config.server.maxResponseBytes,
    apiKey: config.server.apiKey,
    apiKeyRef: config.server.apiKeyRef,
    identity,
    // Synchronous and IO-free by contract: this runs inside headers() on every
    // request. A miss is silent (debug once) and means "use the triple above".
    identityFor: (sessionId?: string) => {
      const bound = identityStore.get(sessionId);
      if (bound !== undefined) {
        // taskId is the optional fourth scope axis: absent (not '') when the
        // session did not pick a work item, so headers() omits the header.
        return {
          serviceId: identity.serviceId,
          teamId: bound.teamId,
          agentId: bound.agentId,
          userId: bound.userId,
          ...(bound.taskId !== undefined ? { taskId: bound.taskId } : {}),
        };
      }
      // Two different cases used to share one line, and the misleading one led a
      // live e2e down the wrong path: on a mount whose identity comes from the
      // user key there is no configured triple at all, yet the old text claimed we
      // were "using the configured triple" — the box was still empty and the call
      // carried no isolation headers.
      const hasConfiguredTriple = identity.teamId !== '' || identity.agentId !== '' || identity.userId !== '';
      if (hasConfiguredTriple) {
        if (!warnedUnbound && config.identity.enabled) {
          warnedUnbound = true;
          log?.debug?.(unboundIdentityMessage(true));
        }
      } else if (!warnedNoIdentity) {
        warnedNoIdentity = true;
        log?.debug?.(unboundIdentityMessage(false));
      }
      return undefined;
    },
    requestTimeoutMs: config.server.requestTimeoutMs,
    paths: config.paths,
    resolveApiKey,
    // The same user key also travels as a request header (task-69): the data
    // routes only carry it once the isolation triple is complete, and the
    // client resolves it once per process (latch), so no keychain round-trip
    // lands on the recall hot path. Inline value first, ref second.
    userKey: config.server.userKey,
    resolveUserKey,
    onAuthFailure: ({ path, status }) => {
      warnOnce(
        'auth',
        'agemem: the core rejected the API key (HTTP ' + status + ' on ' + path + '). '
        + 'Set server.apiKey, or make server.apiKeyRef (' + config.server.apiKeyRef + ') resolve to the '
        + "core's own server.apiKey — the MemoryProxy key is a different secret. "
        + 'Memory stays disabled for this process (fail-open, no retry storm).',
      );
    },
    log,
  });
  /**
   * P1-B W3：把这一轮的工具调用逐条写成 soul 事件（tool / test / commit / rollback）。
   *
   * 三条纪律：
   *  1. 只在这一轮的 L0 写回**成功之后**发（见下面 Outbox deliver）：对话正文都没落地时，
   *     「我跑过这条命令」单独出现在记忆里会前后不搭。
   *  2. fire-and-forget：不 await、不重投、不塞 Outbox。事件自带 dedupe_key，重复投递
   *     只会被判 duplicate；而观测面的失败绝不该让 turn 变慢或失败。
   *  3. 单条 try/catch + warnOnce('soul.event.failed')：一轮几十次工具调用全被拒时只报一行。
   */
  const reportToolEvents = (payload: TurnEndPayload): void => {
    let batch: ReturnType<typeof toToolEvents>;
    try {
      batch = toToolEvents(payload.toolCalls, payload.sessionId);
    } catch (error) {
      // 纯函数不该抛；真抛了也只是少一批事件，不影响回合。
      log?.debug?.('agemem: tool events not built', error);
      return;
    }
    if (batch.skipped > 0) {
      // 只计数不发：没有 result 的调用没有证据（见 tool-events.ts 的跳过说明）。
      log?.debug?.('agemem: tool calls not reported (no result / callId / sessionId)', { skipped: batch.skipped });
    }
    if (batch.events.length === 0) return;
    void (async () => {
      for (const event of batch.events) {
        try {
          await client.postSoulEvent(event, payload.sessionId);
        } catch (error) {
          warnOnce(
            'soul.event.failed',
            'agemem: soul tool event rejected by the core ('
            + (error instanceof Error ? error.message : String(error))
            + ' on /v3/soul/event); not retried — the payload carries a dedupe_key, so a replay '
            + 'would only be answered as a duplicate',
          );
        }
      }
    })();
  };

  /**
   * P7 输出侧（shadow）：把这一轮助手真正落地的输出送 /v3/soul/gate，只记不拦。
   *
   * 与 reportToolEvents 同一条纪律（L0 写回成功之后才发、fire-and-forget、不进 Outbox），
   * 另加两条自己的：
   *  1. 一回合一次：gateSeen 用 <sessionId>:<turnId> 去重。宿主重复发 turn-stopping、
   *     或进程在「投递成功但没来得及落盘」处崩掉重放时，都不会让 Core 多记一条判定；
   *  2. 判定结果不外溢：Core 回什么都只写一行 debug，**不改本轮输出**、不回灌模型。
   *     shadow 期 decision 恒为 allow（soul-gate-endpoint.ts:269），拿它当闸门等于编了
   *     一个并不存在的开关。
   */
  const gateSeen = createSoulGateOnce();
/** 已成功上报过的 turn（失败不入此集，允许重放）。 */
const gateReported = new Set<string>();
/** 正在发送的 turn：并发重复触发只让一个走。 */
const gatePending = new Set<string>();
  // usage 写照同样一回合一次：L0 成功但 outbox 未删行时重放，不应把 rows/avg 抬高。
  // A4 Round7（CP2）：改成「pending 占位 + 发送成功才落 seen」，发送失败允许重放
  // （原实现先消费 seen 再发送，一次失败就永久丢这一回合的写照）。
  const usageReported = new Set<string>();
  const usagePending = new Set<string>();
  type UsageProbe = ReturnType<typeof personaCard.usageProbe>;
  type UsageReport = { usage: UsageProbe; sessionKey: string; turn?: number };
  /** 有界补投队列：坏 Core 连续拒绝时不能无界增长，也不能拖住当前回合。 */
  const USAGE_RETRY_MAX = 32;
  const usageRetry = new UsageRetryQueue<UsageReport & { sid: string }>(USAGE_RETRY_MAX);
  const queueUsageRetry = (key: string, report: UsageReport, sid: string): void => {
    usageRetry.enqueue(key, { ...report, sid });
  };
  const sendUsage = (key: string, report: UsageReport, sid: string): void => {
    usagePending.add(key);
    // sessionKey 必须显式上送：Core 只从 body 读它（不读 x-tdai-session-id 头），
    // 缺了它 stats.usage.sessions 恒为 0。这里用会话 id（usage 行只在自己内部聚合）。
    void client
      .reportSoulInjection({ phase: 'usage', usage: report.usage, sessionKey: report.sessionKey, turn: report.turn }, sid)
      .then((ok) => {
        if (ok) {
          usageReported.add(key);
          usageRetry.delete(key);
          return;
        }
        // 只有 Core 真的收下才记「已上报」；拒绝的进补投队列，下一次收口补发。
        queueUsageRetry(key, report, sid);
        log?.debug?.('agemem: persona usage report rejected; queued for retry', { phase: 'usage' });
      })
      .catch((error: unknown) => {
        queueUsageRetry(key, report, sid);
        log?.debug?.('agemem: persona usage report failed; queued for retry', error);
      })
      .finally(() => {
        usagePending.delete(key);
      });
  };
  /**
   * A4（Round5）：回复侧写照。人格注入是否「被用上」在单模型下无法证明因果，
   * 这里只上送可复算的近似证：本轮助手可见输出里，有多少行人格原文被 4-gram 覆盖 ≥50%。
   * 只上送计数（不送正文），fire-and-forget。
   *
   * A4 Round14（CP2）：失败不再「没有第二次机会」。同一 turnId 的收口会被 writeback
   * 去重，所以补投放在**任意回合**的收口里：每次收口最多补投一条最旧的失败记录。
   */
  const reportPersonaUsage = (payload: TurnEndPayload): void => {
    try {
      const sid = payload.sessionId;
      if (typeof sid !== 'string' || sid === '') return;
      const assistantText = (Array.isArray(payload.messages) ? payload.messages : [])
        .filter((message) => message.role === 'assistant')
        .map((message) => (typeof message.content === 'string' ? message.content : ''))
        .join('\n');
      if (assistantText.trim() === '') return;
      const usageKey = `${sid}:${payload.turnId}`;
      // 本回合还没发过：先补投一条历史失败，再发本回合。补投最多一条，
      // 避免一个坏 Core 让每个回合都变成 N 次请求（队列上限 32）。
      const nextRetry = usageRetry.oldest();
      if (nextRetry !== undefined) {
        const [retryKey, retry] = nextRetry;
        if (retryKey === usageKey || usageReported.has(retryKey)) usageRetry.delete(retryKey);
        else if (!usagePending.has(retryKey)) {
          // 先出队再发：失败会由 sendUsage 重新入队（否则成功后旧条目还留在队里，
          // 下一回合又补投一次同一轮 —— 实测会出现 [1,1,2,1,3] 的重复）。
          usageRetry.delete(retryKey);
          sendUsage(retryKey, retry, retry.sid);
        }
      }
      if (usagePending.has(usageKey) || usageReported.has(usageKey)) return;
      const usage = personaCard.usageProbe(sid, assistantText);
      // totalLines===0 也上报：那是「探针跑了、没有可比行」，不能和「没跑」共用一个零形状。
      sendUsage(usageKey, { usage, sessionKey: sid, turn: payload.turn }, sid);
    } catch (error) {
      log?.debug?.('agemem: persona usage probe failed', error);
    }
  };

  const reportSoulGate = (payload: TurnEndPayload): void => {
    let report: SoulGateReportPayload | undefined;
    try {
      report = toSoulGateReport(payload);
    } catch (error) {
      // 纯函数不该抛；真抛了也只是少一条判定，不影响回合。
      log?.debug?.('agemem: soul gate report not built', error);
      return;
    }
    if (report === undefined) return;
    const key = soulGateDedupeKey(payload);
    if (key !== undefined) {
      if (gatePending.has(key) || gateReported.has(key)) {
        log?.debug?.('agemem: soul gate already reported for this turn');
        return;
      }
      // Round7 A4 复核：去重键不能先消费再发送——旧实现发送失败时把这个 turn 永久吞掉。
      gatePending.add(key);
    }
    void (async () => {
      try {
        const outcome = await client.reportSoulGate(report, payload.sessionId);
        if (outcome.ok) {
          if (key !== undefined) {
            gateReported.add(key);
            if (gateReported.size > 256) {
              const oldest = gateReported.values().next().value;
              if (oldest !== undefined) gateReported.delete(oldest);
            }
          }
          // 只记事实、不带正文：这行日志会被复制进 issue 报告。
          log?.debug?.('agemem: soul gate shadow', {
            decision: outcome.decision,
            shadow: outcome.shadow,
            logged: outcome.logged,
          });
          return;
        }
        warnOnce(
          'soul.gate.failed',
          'agemem: soul gate report failed (' + (outcome.reason ?? 'no response') + ' on ' + SOUL_GATE_PATH
          + '); not retried and not queued — the output gate is shadow-only and must never block or alter the turn',
        );
      } catch (error) {
        warnOnce(
          'soul.gate.failed',
          'agemem: soul gate report threw (' + (error instanceof Error ? error.message : String(error)) + ' on '
          + SOUL_GATE_PATH + '); not retried and not queued — the output gate is shadow-only and must never '
          + 'block or alter the turn',
        );
      }
    })().finally(() => {
      if (key !== undefined) gatePending.delete(key);
    });
  };

  // 3b. Identity from one user key (task-51 v2). Mount-time only: a profile with
  //     an explicit triple never makes a metadata round-trip, and a profile that
  //     cannot resolve stays inert (it must not fall back to SOME team — writing
  //     this session into another user's memory pool is worse than silence).
  let identityState = identityStateOf(identity);
  // Kept for the ready line only (never printed): whether this mount already
  // resolved a user key, which is what decides if the header can be sent.
  let mountUserKey: string | undefined;
  if (identityState !== 'configured') {
    const userKey = await resolveUserKey();
    mountUserKey = userKey;
    if (userKey !== undefined) {
      const outcome = await settleWithin(
        resolveIdentityFromUserKey({
          client,
          userKey,
          timeoutMs: Math.min(config.server.requestTimeoutMs, IDENTITY_RESOLUTION_BUDGET_MS),
          log,
        }),
        IDENTITY_RESOLUTION_BUDGET_MS,
      );
      if (outcome === undefined) {
        warnOnce(
          'identity',
          'agemem: identity resolution from server.userKey timed out after '
          + IDENTITY_RESOLUTION_BUDGET_MS + 'ms; memory stays inert for this process. '
          + 'Check the core is reachable, then run scripts/agemem-identity.mjs to set the triple explicitly.',
        );
      } else if (outcome.kind === 'resolved') {
        applyIdentity(identity, outcome);
        identityState = 'resolved(user_key)';
      } else if (outcome.kind === 'invalid-key') {
        warnOnce(
          'identity',
          'agemem: the core rejected server.userKey (' + outcome.reason + '); memory stays inert for this process. '
          + 'Run scripts/agemem-identity.mjs to verify the key.',
        );
      } else if (outcome.kind === 'ambiguous') {
        warnOnce(
          'identity',
          'agemem: server.userKey is valid but not unambiguous (' + outcome.reason + '); memory stays inert for this process. '
          + 'Pick one with scripts/agemem-identity.mjs --team <team-id> --agent <agent-id> (interactive: no flags).',
        );
      } else {
        warnOnce(
          'identity',
          'agemem: identity resolution from server.userKey failed (' + outcome.reason
          + (outcome.status === undefined ? '' : ', HTTP ' + outcome.status)
          + '); memory stays inert for this process. Run scripts/agemem-identity.mjs to set the triple explicitly.',
        );
      }
    }
  }
  // 3d. The user-level session_init config decides whether a card appears at
  //     all (the picker reads it at the first pre-step) AND — before any session
  //     exists — whether background reads may touch team-scoped data at all.
  //     Mount reads it once, like MemoryProxy does at its own ask stage
  //     (MemoryProxy/src/session/init.ts:943-953), and hands that value to the
  //     FIRST session that asks for it: a one-session run costs exactly one
  //     read, while a second session still sees a config change (no TTL cache
  //     that would silently pin a stale preference for the process lifetime).
  let sessionInitHandoff: { userId: string; value: Record<string, string> | null } | undefined;
  const readSessionInit = async (input: { userKey: string; userId: string; timeoutMs?: number }): Promise<Record<string, string> | null> => {
    if (sessionInitHandoff !== undefined && sessionInitHandoff.userId === input.userId) {
      const { value } = sessionInitHandoff;
      sessionInitHandoff = undefined;
      return value;
    }
    return client.getUserSessionInit(input.userId, SESSION_INIT_MODULE, { userKey: input.userKey, timeoutMs: input.timeoutMs });
  };
  // Background warmup (embedding prewarm + the mount-time head pack) reads
  // team-scoped data BEFORE the user answered anything. A user whose config says
  // default_associate=0 (bypass) asked for exactly the opposite, so keep those
  // reads out of the process entirely. Anything else — including a failed read —
  // fails OPEN: losing the warmup costs one cold turn, losing team data for
  // someone who opted out cannot be undone.
  let warmupGate: Promise<boolean> | undefined;
  const warmupAllowed = (): Promise<boolean> => {
    if (warmupGate === undefined) warmupGate = computeWarmupAllowed();
    return warmupGate;
  };
  const computeWarmupAllowed = async (): Promise<boolean> => {
    if (!config.identity.followUserSessionInit) return true;
    const userId = identity.userId.trim();
    if (userId === '') return true;
    const userKey = mountUserKey ?? (await resolveUserKey()) ?? '';
    let values: Record<string, string> | null = null;
    try {
      values = await client.getUserSessionInit(userId, SESSION_INIT_MODULE, { userKey, timeoutMs: IDENTITY_RESOLUTION_BUDGET_MS });
    } catch {
      values = null;
    }
    sessionInitHandoff = { userId, value: values };
    if (resolveUserSessionInitDecision(values).kind !== 'bypass') return true;
    log?.debug?.('agemem: background warmup skipped, the user config says default_associate=0 (bypass)');
    return false;
  };
  // 3c. Session-start identity (task-117 v3).
  //
  //     Registered BEFORE the volatile block, and both listeners use
  //     {prepend:true}. Do NOT rely on that ordering: the host may unshift
  //     prepended listeners (later registration runs first), and nothing in
  //     the event API promises a fixed rank. Two properties make the order
  //     irrelevant instead: the picker de-dupes per session (inFlight) and
  //     volatile awaits sessionIdentity.ensureBound() before asking for the
  //     recall block. So whichever runs first, there is at most one card, and
  //     the block of the step that follows a pick already carries the new
  //     identity; a step that raced the card falls back to the configured
  //     triple for that one step only.
  /**
   * 人格卡（task-32）：每会话一份，绑定即取卡，不落盘、不预热。
   *
   * 会话键必须是 picker 绑定时用的那一个（ids.ts 的 agentKey 取
   * `agent.session.id`）——这里先查 pre-step 登记过的映射，再依次探测
   * agent.session.id / agent.sessionId / agent.id，并把命中的字段写进
   * section-read 的 sidField，第一轮真实运行就能看出宿主给的是哪个。
   * 拿不到 agent 就返回 undefined：persona-card 会记 sidSource:'none' 并注入空串。
   * 这里没有、也不允许有「最近绑定会话」的兜底——并发会话下那就是串卡的来源。
   */
  /**
   * 会话键（task-32）。宿主自己强制了这个不变量，不是猜的：
   * `@deepseek-ai/dsh-agent/lib/types/index.js:242-245` 的 AgentRegistry.enter() 里
   *   `const id = agent.id; if (id !== agent.session.id) throw ...`；
   * 且 section 的 text 由 `assembleContextFor(agent, signal)` 以
   * `{ agent, scope: agent, signal }` 调用，所以 `context.agent` 就是那个
   * Agent，`agent.id === sessionId`。取不到只可能是宿主换了 API：记 none。
   */
  const sessionIdOf = (agent: unknown): string | undefined => {
    const candidate = agent as { id?: unknown; session?: { id?: unknown } } | undefined;
    const byAgent = typeof candidate?.id === 'string' && candidate.id !== '' ? candidate.id : undefined;
    if (byAgent !== undefined) return byAgent;
    const bySession = typeof candidate?.session?.id === 'string' && candidate.session.id !== '' ? candidate.session.id : undefined;
    return bySession;
  };
  const resolveSession = (context: unknown): { sessionId: string; source: 'context-agent'; field: string } | undefined => {
    const agent = (context as { agent?: unknown } | undefined)?.agent;
    const sessionId = sessionIdOf(agent);
    if (sessionId === undefined) return undefined;
    const field = (agent as { id?: unknown } | undefined)?.id === sessionId ? 'agent.id' : 'agent.session.id';
    return { sessionId, source: 'context-agent', field };
  };
  /** 绑定触发的取卡：onBound 只登记，这里等它完成（失败也算完成）。 */
  const pendingBinds = new Map<string, Promise<void>>();
  /**
   * B11：子会话 id -> 父会话 id。两条来源，都只认「外键直指」：
   *   1. 宿主自己写了 `header.parentSession`（`SessionStore.fork` 那条路）；
   *   2. 否则读子会话继承前缀里的 plugin record（UI 分支那条路不带 header，
   *      见 src/branch-identity.ts）。
   * 只在 `agent/created` 解析一次：pre-step 里要同步判「这是不是分支」，
   * 每次都去扫 log 会让首轮多一次 O(n) 拷贝。
   */
  const branchParents = new Map<string, string>();
  /**
   * B11：会话 id -> 已写进 log 的身份签名。幂等门：身份没变就不追加记录，
   * 否则每条 pre-step 都会往会话 log 里塞一条一模一样的 plugin record。
   */
  const branchRecords = new Map<string, string>();
  /**
   * 把会话现在的绑定写进它自己的 log，供将来从它分支出去的子会话读回父 id。
   *
   * 失败只记 debug：这条记录的用途是「下游分支能继承」，它丢了等于退回
   * 「按新会话重新解析」，绝不能影响这一轮。
   */
  const recordBranchIdentity = async (agent: unknown): Promise<void> => {
    const sid = sessionIdOf(agent);
    if (sid === undefined) return;
    const bound = identityStore.get(sid);
    if (bound === undefined || bound.teamId === '') return;
    const signature = [bound.teamId, bound.agentId, bound.userId, bound.taskId ?? '', bound.agentLabel ?? ''].join('\u0000');
    if (branchRecords.get(sid) === signature) return;
    const session = (agent as { session?: unknown } | undefined)?.session;
    const outcome = await appendBranchIdentity(session, {
      sessionId: sid,
      teamId: bound.teamId,
      agentId: bound.agentId,
      userId: bound.userId,
      ...(bound.taskId === undefined || bound.taskId === '' ? {} : { taskId: bound.taskId }),
      ...(bound.agentLabel === undefined ? {} : { agentLabel: bound.agentLabel }),
      version: 1,
      at: Date.now(),
    });
    if (outcome === 'unavailable') {
      log?.debug?.('agemem: branch identity record not written', { sessionId: sid });
      return;
    }
    branchRecords.set(sid, signature);
  };
  /**
   * P2-C：把 Core 说的「这张卡过滤到谁」记进会话绑定。
   *
   * 只在**恰好一个人**时写：0 个（不过滤/只剩全局行）或多于 1 个（多人同场）
   * 都清空 —— 与 Core 侧 human 行的裁决同一口径，不猜。写的是 Core 回显的
   * person_key，不是插件推导的名字。
   */
  const recordPersonKey = (sessionId: string, persons: readonly string[] | undefined): void => {
    const binding = identityStore.get(sessionId);
    if (binding === undefined) return;
    const key = persons !== undefined && persons.length === 1 ? persons[0] : undefined;
    if (binding.personKey === key) return;
    try {
      identityStore.set(sessionId, { ...binding, ...(key === undefined ? { personKey: undefined } : { personKey: key }) });
    } catch {
      // 会话绑定的持久化是 fail-open 的：写盘失败不能影响这一轮对话。
    }
  };
  /**
   * 触发一次取卡并登记，供 ensureIdentity 等待（task-32）。
   *
   * bind() 自己 fail-open；这里 `catch` 只是不让意外异常冒到 picker 上。
   * 同一会话只保留最后一次的 promise（新的覆盖旧的），等待方拿到的永远是最新一次。
   */
  const trackBind = (
    sessionId: string,
    identity: string | undefined,
    // 清卡归因（r26d-a1）：null=用户选了「否」，undefined=没有可用身份（未装配/三元组空）。
    clearedSource?: 'declined' | 'unconfigured',
  ): Promise<void> => {
    const task = personaCard.bind(sessionId, identity, clearedSource).then((outcome) => {
      // P2-C：绑定成功才有「这张卡过滤到谁」这个事实；失败保留旧绑定不动。
      if (outcome.ok) recordPersonKey(sessionId, outcome.persons);
    }, () => {});
    pendingBinds.set(sessionId, task);
    void task.finally(() => {
      if (pendingBinds.get(sessionId) === task) pendingBinds.delete(sessionId);
    });
    return task;
  };

  // Set by the writeback section below. onBound needs it to release the turns a
  // pre-identity session has been holding, and the binding is installed first.
  let flushHeldWrites: (() => void) | undefined;
  const sessionIdentity = installSessionIdentity(ctx, {
    settings: {
      enabled: config.identity.enabled,
      followUserSessionInit: config.identity.followUserSessionInit,
      rememberSession: config.identity.rememberSession,
      statePath: config.identity.rememberSession ? sessionStatePathFor(config.identity.statePath, config.writeback.outboxPath) : '',
    },
    base: identity,
    resolveUserKey,
    candidates: (input) => listCandidates({
      client,
      userKey: input.userKey,
      teamId: input.teamId,
      timeoutMs: input.timeoutMs,
      log,
    }),
    // Same source the proxy's init reads (spec §5): the per-user session_init
    // module. Failures are null and the resolver falls through to the chip.
    getUserSessionInit: (input) => readSessionInit(input),
    store: identityStore,
    // Same budget the mount-time resolution uses: three metadata calls, bounded.
    timeoutMs: Math.min(config.server.requestTimeoutMs, IDENTITY_RESOLUTION_BUDGET_MS),
    log,
    // 分支的父会话（来自父会话自己 log 里的 plugin record，见 branch-identity.ts）。
    // 同步查表：agent/created 已经解析过并记下来了，pre-step 里不必再读一次 log。
    knownBranchParent: (agent) => branchParents.get(sessionIdOf(agent) ?? ''),
    onSessionSeen: (sessionId) => {
      latestSessionId = sessionId;
      // 会话第一次出现就取一次卡（task-32）。picker 未配置 userKey 时是惰性的
      // ——ensureBound 直接返回、onBound 永远不触发；没有这一支，这类部署的
      // 每个会话都会没有卡。已经有卡的会话不再重取（覆盖只发生在重新绑定）。
      // 明确不关联的会话（用户在会话开始选了「否」/ 配置 bypass）不再每次 pre-step 重试：
      // 没有卡是结论，不是待办。否则一次不关联会刷出成百上千条 chars=0 的清卡记录。
      const bound = identityStore.get(sessionId);
      if (bound !== undefined && bound.teamId === '') return;
      if (personaCard.snapshot(sessionId) === undefined && !pendingBinds.has(sessionId)) {
        // 已有绑定但三元组为空：associate=false 是用户拒绝，否则是配置缺口。
        // Round26（r26e-a1）：判据收在 cardClearedSource 里，三个调用点共用一份。
        trackBind(sessionId, cardIdentityOf(sessionId), cardClearedSource(bound));
      }
    },
    onBound: (sessionId, binding) => {
      // I4: the session just acquired its identity, so every turn queued while it
      // had none can be delivered NOW instead of burning its hold window (and,
      // before this, instead of being dead-lettered as "identity missing").
      try {
        flushHeldWrites?.();
      } catch (error) {
        log?.debug?.('agemem: outbox flush after binding failed', error);
      }
      // 尾段两节是按挂载三元组取的团队级内容，会话刚绑上新的身份就必须重取，
      // 否则整段会拿上一个团队的知识库和技能目录。人格九节来自卡，不受影响。
      promptPack.invalidate();
      void promptPack.refresh();
      // 人格卡（task-32）：绑定完成的这一刻取卡，并**覆盖**该会话上一份。
      // 三种结果见 personaBindTarget 的注释：取卡 / 清卡 / 保留现状。
      const target = personaBindTarget(binding);
      if (target === undefined) {
        log?.debug?.('agemem: binding skipped, keeping the session card', {
          sessionId,
          source: binding.source,
          reason: binding.reason,
        });
        return;
      }
      trackBind(sessionId, target ?? undefined, target === null ? cardClearedSource(binding) : 'unconfigured');
    },
  });
  disposers.push(() => sessionIdentity.dispose());
  // V-3 首轮屏障（2026-11-27）：身份解析的输入只有 userKey，进程内不变，可输入
  // 一分钟里不会有第二个值。挂载后立刻在后台跑一次，把这个「每个新会话都要重跑
  // 一遍、实测 8.5 秒」的往返前移到用户还没开口的时候；失败静默，真正的绑定仍由
  // 会话自己的 ensureBound 完成（缓存未命中时它照样走完整路径）。
  void sessionIdentity.warm();
  // The settings page's "TDB 服务栈" reads `/tdb-lifecycle/*` on this origin; the
  // proxy forwards it to the lifecycle bundle's loopback control plane. Nothing
  // here spawns, probes or stops a service.
  registerLifecycleControl(ctx, log);
  // The chip is a view over the same store the pre-step writes; mounting it here
  // keeps both halves on one SessionIdentity instance.
  if (config.identity.enabled) registerIdentityControl(ctx, sessionIdentity, log);
  // Transport for the skill surface (src/skill-client.ts): the same v3 seam as
  // every other call, so identity headers, envelope unwrapping and the API key
  // have exactly one implementation.
  const skillClient = new SkillClient({
    call: (path, body, options) => client.v3(path, body, options),
    timeoutMs: config.skill.timeoutMs,
    // Skill reads/writes run inside a turn, so they travel with the identity
    // that turn's session was bound to (falls back inside the client).
    sessionId: () => latestSessionId,
    log,
  });
  // The newest session id this process has seen. Only the extract tool needs it
  // (force-archive is session-scoped); everything else takes the session from
  // the event or turn context it is already handling.
  let latestSessionId: string | undefined;
  /**
   * 最近一个**带着绑定**的会话：目录（skill provider）与知识工具都拿不到 session id
   * （provider 的 options 只有 {cwd, signal}），只能退到「这个进程最近服务的会话」。
   * 绑定优先于挂载三元组，与 identityFor / cardIdentityOf 同一口径；空 teamId
   * （显式不关联）返回 undefined，调用方据此当成「没有身份」，绝不拿别人的租户去查。
   */
  const liveIdentity = (sessionId?: string): ToolIdentity | undefined => {
    const triple = identityOf(sessionId);
    if (triple === undefined) return undefined;
    return {
      teamId: triple.teamId,
      ...(triple.userId !== '' ? { userId: triple.userId } : {}),
      ...(triple.agentId !== '' ? { agentId: triple.agentId } : {}),
      ...(triple.serviceId !== '' ? { serviceId: triple.serviceId } : {}),
    };
  };
  const segmentDeps: SegmentDeps = {
    client,
    config,
    log,
    skillClient,
    sessionId: () => latestSessionId,
    // 段与工具、客户端共用一个身份解析（2026-11-27 m01874）。wiki 段此前直接读
    // config.server.teamId，会话绑了 team-2k12lgb650 它却搜空串。
    identity: (sessionId) => identityOf(sessionId),
  };
  /**
   * 技能目录改由宿主的 <available_skills> 承载（见 src/skill-provider.ts）。
   *
   * 为什么不自己拼字符串：宿主的目录是**持久 user 消息**，按 digest 才追加；
   * 插件拼的那段在系统提示词里，每题重发，技能一多就把预算吃光。注册 provider
   * 后宿主负责校验、去重、分层遮蔽，我们只交候选。
   *
   * 收口：SkillLookupOptions 只有 {cwd, signal}，provider 拿不到 agent id，
   * 所以按 agent 收口必须在这里闭包捕获 —— config.server.agentId。core 侧
   * /v3/skill/list 不传 filters 时会用请求体 echo 的 agent_id 当 owner_agent_id
   * （MemoryCore/src/core/skill/skill-core.ts:480-499），所以目录自然只剩本 agent。
   */
  const catalogDeps = {
    listSkills: async () => {
      const listed = await skillClient.list({ limit: 400 });
      if (!listed.ok || listed.data === undefined) {
        // 失败只记 debug：目录是可选增益，取不到就不进候选，不影响人格与记忆。
        log?.debug?.('agemem: catalog list failed', listed.error ?? listed.code ?? 'unknown');
        return [];
      }
      const rows = Array.isArray(listed.data) ? listed.data : [];
      const skills: AgentSkill[] = [];
      for (const row of rows) {
        const skillId = typeof row.skill_id === 'string' ? row.skill_id : '';
        const name = typeof row.name === 'string' ? row.name : '';
        // 宿主 validateCandidate 要求 description 非空，空描述在这里就丢掉，
        // 否则一条坏数据会让整个 provider.list 抛错、目录整块消失。
        const description = typeof row.description === 'string' ? row.description.trim() : '';
        if (skillId === '' || name === '' || description === '') continue;
        const version = typeof row.version === 'number' && Number.isFinite(row.version) ? row.version : undefined;
        skills.push(version === undefined ? { skillId, name, description } : { skillId, name, description, version });
      }
      return skills;
    },
    readSkill: async (skillId: string) => {
      const got = await skillClient.get(skillId, { includeContent: true });
      if (!got.ok || got.data === undefined) return undefined;
      const content = typeof got.data.content === 'string' ? got.data.content : '';
      return content === '' ? undefined : content;
    },
    // 知识资源腿（kb-*）：之前只接了技能，目录里因此从来没有 wiki / code-graph。
    // 取不到身份或取不到资源都返回空数组（不抛），一条坏服务不影响技能那条腿。
    listResources: () =>
      listKnowledgeResourcesForCatalog({
        call: (path, body, options) => client.v3(path, body, options),
        identity: liveIdentity,
        log,
      }),
    log,
  };
  /**
   * 同一进程里每个 agent 各注册一次（agent.ctx 决定落在哪个 scope 层）。
   * cordis 会把 service 方法里的 this.ctx 重绑成调用方 ctx（cordis/src/utils.ts:170-203
   * 的 tracker 分支），所以这里必须走 agent.ctx.get('skills')，落进该 agent 的层，
   * agent 释放时 disposer 跟着回收。
   */
  const providerOwner = 'agemem-wiki';
  const skillProviders = new Map<string, () => void>();
  const registerCatalogForAgent = (agent: unknown): void => {
    if (!config.skill.enabled) return;
    const sid = sessionIdOf(agent) ?? '';
    if (sid !== '' && skillProviders.has(sid)) return;
    const agentCtx = (agent as { ctx?: { reflect?: { get(name: string): unknown } } } | undefined)?.ctx;
    if (agentCtx === undefined || agentCtx === null) {
      log?.debug?.('agemem: agent has no ctx; skill catalog stays on the plugin context');
      return;
    }
    let skills: SkillsService | undefined;
    try {
      const found = agentCtx.reflect?.get('skills');
      skills = (found as SkillsService | undefined) ?? undefined;
    } catch {
      skills = undefined;
    }
    if (skills === undefined || typeof skills.registerProvider !== 'function') {
      log?.debug?.('agemem: skills service unavailable on agent ctx; catalog not registered');
      return;
    }
    try {
      // 2026-12-04 拍板：declined 会话连技能/知识目录也不注入。注册照旧（绑定在
      // agent/created 时多半还没落库，撤 provider 反而要应付 409），拦截放在
      // list 运行时：declined → 两腿都空 → 宿主目录未发布不发布（dsh-tool-skill
      // lib/index.js:956）、已发布则 digest 变化触发 replacement 空目录撤回（:951-959）。
      // 首轮竞态最坏泄漏一次清单，次轮自愈。绕包只挡目录腿，readSkill 不经过它。
      const depsForSession: typeof catalogDeps =
        sid === ''
          ? catalogDeps
          : {
              ...catalogDeps,
              listSkills: async () => (isSessionDeclined(sid) ? [] : await catalogDeps.listSkills()),
              listResources: async () => (isSessionDeclined(sid) ? [] : await catalogDeps.listResources()),
            };
      const dispose = skills.registerProvider((control) =>
        createCatalogProvider(depsForSession, providerOwner, 'agemem', 10),
      );
      if (sid !== '') skillProviders.set(sid, dispose);
      else disposers.push(dispose);
      log?.debug?.('agemem: skill catalog provider registered', { sessionId: sid });
    } catch (error) {
      log?.warn?.('agemem: skill catalog provider registration failed', error);
    }
  };
  // P7：人格段之后只剩记忆场景索引一节。技能清单已改由宿主自己的
  // <available_skills> 目录承载（见 src/skill-provider.ts 与下面的 agent/created
  // 注册点），知识库清单也随【工具注入】整段撤出 —— 工具还在，靠名字发现。
  // 数据是团队级的，与具体会话无关，所以按团队缓存、不跟卡版本抖动。
  const renderPromptTail = async (): Promise<PromptPackParts> => {
    // 一个 opted-out 用户（session_init default_associate=0）不该产生任何
    // 团队级读请求。闸门放在这里，覆盖挂载、turn/start 与渲染三条路径。
    if (!(await warmupAllowed())) return { scenes: '' };
    // 长期记忆场景索引：自带 `## 长期记忆 · 场景索引（L2）` 标题，原样接在人格段后面。
    // 2026-11-26：「关于对面」改由 Core 的十节人格负责（人名/关系/在意的事），
    // 这里不再把它塞到【关于对面】标题底下。
    const l2Specs = headPackSegmentSpecs().filter((spec) => spec.name === 'l2');
    const l2 = await runHeadPackSegments(segmentDeps, config.headPack.l2Chars, l2Specs);
    log?.debug?.('agemem: prompt tail composed', {
      scenes: segmentSummary(l2.segments),
      chars: l2.text.length,
      l2: l2StatusForDebug(),
    });
    return { scenes: l2.text };
  };
  const promptPack = createPromptPack({
    fetchParts: renderPromptTail,
    refreshMs: config.headPack.refreshMs,
    log,
  });
  // 4. One-shot reachability probe. Started here so it overlaps the rest of the
  // wiring, and awaited only by the ready line (its own 3s cap) — never by a
  // turn. This is the single most useful line for a cross-host deploy: without
  // it "mounted but the core is unreachable" (wrong baseUrl, firewall, gateway
  // down) is indistinguishable from "no memories matched".
  const healthProbe: Promise<string> = (async (): Promise<string> => {
    if (identityStateOf(identity) !== 'configured') {
      return 'skipped(inert)';
    }
    try {
      return (await client.health(3000)) ? 'ok' : 'fail(no-answer)';
    } catch {
      return 'fail(error)';
    }
  })();
  /** Where the key would come from — never the value itself. */
  const keySource = async (): Promise<string> => {
    if (config.server.apiKey.trim() !== '') return 'config';
    const ref = config.server.apiKeyRef;
    if (await resolveCredential(ref) !== undefined) return 'credentials:' + ref;
    const fromEnv = process.env[ref];
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return 'env:' + ref;
    return 'none';
  };
  // Circuit breaker. Two different kinds of failure, two different policies:
  //
  //  * 422 is permanent for this process. The live probe (scratch/lead/recall-headers.mjs)
  //    showed /v3/recall requires the isolation triple as HEADERS; a 422 means our
  //    identity/headers are wrong, which no amount of waiting fixes — exactly like a
  //    401. Stop probing until restart, so a misconfigured profile does not burn a
  //    wasted 30ms–2s request on every single turn.
  //  * 404 (v3Recall disabled server-side) and 504 (upstream timeout) are transient
  //    or operator-fixable, so they back off for 10 minutes and then re-probe.
  const RECALL_UNAVAILABLE_MS = 10 * 60 * 1000;
  let recallUnavailableUntil = 0;
  let recallUnavailableStatus: number | undefined;
  // One warn per recall failure class; the actionable hint differs by status.
  const warnRecallFailure = (result: RecallBlockResult): void => {
    // A session deliberately without an identity triple — the user picked
    // "否，本次不关联" or their session_init config says default_associate=0 —
    // did not fail: /v3/recall was skipped on purpose, so nothing is broken and
    // nothing should be injected. Keep it at debug so a bypass user does not see
    // an error-looking warn on every launch.
    if (typeof result.reason === 'string' && result.reason.startsWith('identity missing')) {
      log?.debug?.('agemem: /v3/recall skipped, this session associates no assets (' + result.reason + ')');
      return;
    }
    const status = result.status;
    const detail = status !== undefined ? 'HTTP ' + status : (result.reason ?? 'no block');
    const hint = status === 404
      ? 'the recall endpoint is disabled server-side (MemoryCore v3Recall.enabled) — '
        + 'falling back to /v3/atomic/search for 10 minutes; enable v3Recall to get the merged block'
      : status === 422
        ? 'the core requires strict isolation ("/v3 requires strict isolation: missing team_id, agent_id, user_id") '
        + 'and reads it from the x-tdai-team-id / x-tdai-agent-id / x-tdai-user-id headers — '
        + 'check that the profile configures all three; /v3/recall is disabled for this process (restart after fixing)'
        : status === 504
          ? '/v3/recall timed out upstream — falling back to /v3/atomic/search for 10 minutes'
          : result.aborted === true
            // We cancelled this one ourselves (recallTimeoutMs), not the network:
            // a different diagnosis than a broken core.
            ? 'cancelled locally after volatile.recallTimeoutMs — falling back to /v3/atomic/search'
            : 'falling back to /v3/atomic/search';
    if (status === 422) {
      recallUnavailableUntil = Number.POSITIVE_INFINITY;
      recallUnavailableStatus = status;
      warnOnce('recall.422', 'agemem: /v3/recall failed (' + detail + '): ' + hint);
      return;
    }
    if (status === 404 || status === 504) {
      recallUnavailableUntil = Date.now() + RECALL_UNAVAILABLE_MS;
      recallUnavailableStatus = status;
      warnOnce(status === 404 ? 'recall.404' : 'recall.504', 'agemem: /v3/recall failed (' + detail + '): ' + hint);
      return;
    }
    warnOnce('recall', 'agemem: /v3/recall failed (' + detail + '): ' + hint);
  };
  // 0. Embedding prewarm: the first atomic/search after an idle period measured
  // ~6.4s against the local core (cold embedding model) — past the volatile
  // block's budget, so the first turn after a restart would silently lose its
  // recall. One fire-and-forget query per agent creation pulls the model warm;
  // failures are swallowed and no turn ever waits on it.
  let prewarmed = false;
  const prewarm = (): void => {
    if (prewarmed) return;
    prewarmed = true;
    void (async () => {
      try {
        // Opted-out users (session_init default_associate=0) never get here: the
        // warmup itself is a team-scoped read.
        if (!(await warmupAllowed())) return;
        await Promise.allSettled([
          client.readCore(config.headPack.timeoutMs),
          // Warm the embedding model through the SAME endpoint the volatile
          // block now uses: /v3/recall measured ~5.0s cold, so turn 1 would
          // otherwise lose its block. Silent on failure — prewarm is only an
          // optimisation.
          client.recallBlock('warmup', { maxResults: 1, timeoutMs: config.headPack.timeoutMs }),
        ]);
      } catch (error) {
        log?.debug?.('agemem: prewarm skipped', error);
      }
    })();
  };
  try {
    disposers.push(ctx.on('agent/created', () => prewarm()));
  } catch (error) {
    log?.debug?.('agemem: prewarm watch unavailable', error);
  }
  // 1c. 尾段（L2 场景索引）**按会话冻结**。2026-11-27（前缀稳定性）：这一段拼在
  // system prompt 的末尾，它一变，宿主的前缀缓存从这一字节起全部失效——连整段
  // 对话历史一起重新 prefill，这不是「多花一点」，而是整轮上下文重算。而它是
  // 团队级、按 refreshMs 刷新的活数据，实测同卡同版本下 167s 就变一次。（塌成
  // 空串那一半已在 prompt-pack 里堵住：空结果不覆盖上一版；这里治的是「真变了」。）
  // 团队级刷新不能停（新会话要拿到新的场景索引），所以冻结做在**会话维度**：
  // 一个会话第一次读到非空尾段就锁住，压缩时解锁——那一刻上下文本来就要重建，
  // 前缀缓存本来就已经作废。新场景不会因此丢失：每轮 volatile 召回照旧把本轮
  // 相关记忆带进尾部，那条消息本来就每轮不同。
  // 与卡的冻结语义（task-32：卡只在绑定与压缩后写入）对齐，同一会话内整段
  // system prompt 的字节因而不动。
  const frozenTails = new Map<string, string>();
  const FROZEN_TAILS_MAX = 128;
  const readFrozenTail = (sessionId?: string): string => {
    // 2026-12-04 拍板：declined 会话连尾段也不注入。判据放在冻结查找之前——
    // 不读 live、不写冻结表，getter（personaCard.readTail）与 assemble 补丁
    // 两个消费点被同一道闸拦住。空 sid 维持原样（那是宿主级调用）。
    if (isSessionDeclined(sessionId)) return '';
    const live = promptPack.current();
    if (sessionId === undefined || sessionId === '') return live;
    const frozen = frozenTails.get(sessionId);
    if (frozen !== undefined && frozen !== '') return frozen;
    if (live === '') return '';
    frozenTails.set(sessionId, live);
    if (frozenTails.size > FROZEN_TAILS_MAX) {
      const oldest = frozenTails.keys().next();
      if (oldest.done !== true) frozenTails.delete(oldest.value);
    }
    return live;
  };
  // 2a. 人格卡（spec v3.7 §2，S2）：通道 A 整卡进稳定前缀，通道 B 每轮尾部
  // 追加心境 + 未完的事。两条都是只读、fail-open：Core 读不到时保持上一版文本
  // （冷启动就是空串），不阻断会话。
  //
  // 冻结语义（task-32）：每个会话各自一份卡，写入时刻只有两个——会话绑定
  // agent（onBound）与压缩后重取；其余时间 section getter 只读那一份，所以
  // 同一会话内 system prompt 的前缀字节不变（判据 3）。不同会话各自的卡互不
  // 影响，也互不共用。
  const personaCard: PersonaCardHandle = createPersonaCard({
    enabled: true,
    // task-11：走留因版读卡——失败要能区分「Core 没设定人格卡」（empty）与
    // 「取卡坏了」（http_status/timeout/parse），否则排障时两者是同一条日志。
    fetchCard: async (sessionId?: string) => {
      const result = await client.soulCardDetailed({
        timeoutMs: Math.min(2000, config.server.requestTimeoutMs),
        sessionId,
      });
      if (!result.ok) {
        return {
          reason: result.reason,
          status: result.status,
          ...(result.detail === undefined ? {} : { detail: result.detail }),
        };
      }
      return result.card;
    },
    // P2-C：带会话键取卡 —— Core 用 session 反查该会话最近一条事件的
    // `persons_json`，把 `human` 层过滤到真正在场的人。participants 不传：
    // 插件没有可靠的 person_key 来源，猜名字的代价是把卡切错或清空。
    fetchCardWithParams: async (params: { sessionId?: string; participants?: string[] }) => {
      const result = await client.soulCardDetailed({
        timeoutMs: Math.min(2000, config.server.requestTimeoutMs),
        sessionId: params.sessionId,
        participants: params.participants,
      });
      if (!result.ok) {
        return {
          reason: result.reason,
          status: result.status,
          ...(result.detail === undefined ? {} : { detail: result.detail }),
        };
      }
      return result.card;
    },
    // ADR-0032 E7：这一跳要带本轮原话去自评（Core 死线 = 550 读库 + 1500 自评）。
    // 800ms 会把自评必然掐死，情绪段每轮缺席等于没接；放到 2600（Core 2500 死线 + 余量）。
    fetchTurn: (sessionId?: string, message?: string, turnId?: string) => client.soulTurn({
      timeoutMs: Math.min(2600, config.server.requestTimeoutMs),
      sessionId,
      ...(message === undefined ? {} : { message }),
      ...(turnId === undefined ? {} : { turnId }),
    }),
    // A4r3：轻量版本探针。只要 version/hash/chars，几十字节，不渲染整卡；
    // 探不到就返回 undefined，refreshIfStale 回落到卡龄兜底，绝不因为探不到就清卡。
    fetchCardMeta: (sessionId?: string) => client.soulCardMeta({
      timeoutMs: Math.min(800, config.server.requestTimeoutMs),
      sessionId,
    }),
    timeoutMs: Math.min(2000, config.server.requestTimeoutMs),
    // task-13：卡真进了前缀才回报（只带 version/hash/chars）。不 await——
    // 回报是观测面，不能拖慢会话初始化，也不能因失败影响注入。
    reportInjection: (payload) => {
      // sessionId 必须一起交给 client：Core 的 /v3/soul/injection 只从 x-tdai-* 头取
      // 身份，缺 sessionId 时会退到挂载三元组（桌面端为空），整条记账被 422 静默吞掉。
      void client.reportSoulInjection({ ...payload, phase: 'card' }, payload.sessionId);
    },
    injectionLog,
    // task-32：section getter 靠它把卡落到**当前**会话上（宿主拼提示词时
    // 传进来的 agent）。取不到会话键就注入空串——没有「最近绑定会话」兜底。
    resolveSession,
    // P7：这一段 = 人格九节 + 【关于对面】+ L2 场景索引尾段。尾段是团队级的、
    // 5 分钟刷新，所以同步读缓存（绝不 await——宿主渲染 section 时是同步求值的）。
    readTail: (sessionId?: string) => readFrozenTail(sessionId),
    log,
  });
  try {
    const base = ctx.systemPrompt.getSectionOrder?.('DEPLOYMENT_PERSONA_SUFFIX') ?? DEPLOYMENT_PERSONA_SUFFIX_ORDER;
    // P7（用户裁决 2026-11-25）：注入面只注册**一个** section，段内是分节 MD。
    // 人格九节由 Core 渲染（GET /v3/soul/card 的 prompt 字段），尾段两节由
    // readTail 拼上。旧的 persona-self / format-contract / answer-guidance /
    // head-pack 四段全部退场，不留回退。
    // order 仍在尾部：人格要排在宿主那些工作目录/沙箱段之后，跟历史位置一致。
    disposers.push(personaCard.installSection(ctx, base + config.headPack.orderOffset + 2));
    // task-32：这里**不**取卡。取卡的唯一时机是「会话选好 agent、绑定完成」，
    // 由 onBound 触发；启动时预热会拿到上一次会话/挂载三元组的卡，正是串卡来源。
  } catch (error) {
    log?.warn?.('agemem: persona card section registration failed; continuing without it', error);
  }
  /**
   * 会话身份与卡的唯一解析时机：`agent/created`（task-34，规范形态）。
   *
   * 宿主的 system prompt 是「先同步求值每个 section，再进 waterfall」
   * （@deepseek-ai/dsh-system-prompt/lib/index.js:384-398）。选 agent 的弹窗原先挂在
   * `agent/pre-step`，那是 step1 的提示词已经定稿之后 —— 2026-11-08 18:14 的证据：
   * `section-read chars=0 reason=no-card boundCount=0`，31ms 后才 `card-bound`。
   *
   * `agent/created` 在 turn 之前触发（@deepseek-ai/dsh-agent/lib/index.js:581
   * `announce()`），且实测能在 turn 之外弹窗并等到人的选择（18:35:04 那条
   * `bind-probe ms=12127`）。卡因此在**第一次 assemble 之前**就进了 map，section
   * getter 成为主渲染者。但那不是宿主的硬保证：2026-11-22 09:45:49 的
   * session-e5565a2d 就是 getter 先读到 no-card、209ms 后才 card-bound，
   * 首轮提示词里一个字都没有 —— 所以 §1b 的 `system-prompt/assemble` 补写
   * 作为兜底存在，只补空段、永不覆盖 getter 的文本。
   *
   * 四种走法，都是现取、都不读缓存：
   *   - 已经有卡：不动（同一会话的后续 turn 不会二次取卡）；
   *   - 已有绑定（重启后恢复的会话）：按绑定取卡，不再问人；
   *   - 子会话（fork/压缩产生，`parentSession`）：继承父会话的绑定，不问人；
   *   - 其余（真正的用户新会话）：走 ensureBound 弹窗，取卡由 onBound → trackBind 完成。
   */
  const bindAtCreated = async (agent: unknown, signal: unknown): Promise<string> => {
    const sid = sessionIdOf(agent);
    if (sid === undefined) return 'no-session-id';
    if (personaCard.currentFor(sid) !== '') return 'already-held';
    // 父会话的两条来源（顺序有意义）：宿主写进 header 的那个优先（SessionStore.fork
    // 那条路会带），否则读子会话继承前缀里的 plugin record —— UI 的「在新对话中分支」
    // 走的 agents.create 不带 header.parentSession（2026-11-22 实测），只有记录可靠。
    const header = (agent as { session?: { header?: { parentSession?: unknown } } } | undefined)?.session?.header;
    const headerParent = typeof header?.parentSession === 'string' ? header.parentSession : undefined;
    const recordParent = headerParent === undefined ? await readBranchParentId(agent) : undefined;
    const parentSid = headerParent ?? recordParent;
    if (parentSid !== undefined) {
      branchParents.set(sid, parentSid);
      // 分支（fork/压缩）：静默继承父会话 —— 不弹窗、也不重取一张别的卡。
      //
      // 1) 身份：把父绑定原样写进子会话，记忆捕获与召回因此仍落在同一个
      //    team/user/agent 池里（同一段对话，同一套身份）。父绑定若带
      //    associate:false，子会话跟着不捕获 —— 与父会话保持一致。
      // 2) 卡：优先直接复制父会话那份冻结字节（零网络、逐字节相同）；父会话
      //    这份卡不在内存时（父会话来自上一次进程）按父身份重取一张，仍是
      //    「继承身份」，只是补字节，不问人。
      const parentBinding = identityStore.get(parentSid);
      if (parentBinding !== undefined) {
        identityStore.set(sid, { ...parentBinding, source: 'inherited', reason: 'branch of ' + parentSid, at: Date.now() });
      } else {
        // 父会话来自上一次进程（store 里没有它的行）：记录本身就带着那份三元组，
        // 直接照它写 —— 仍是「继承父会话」，不是重新解析。
        const parentRecord = recordParent === undefined ? undefined : await readBranchParentRecord(agent);
        if (parentRecord !== undefined && parentRecord.teamId !== '') {
          identityStore.set(sid, {
            teamId: parentRecord.teamId,
            agentId: parentRecord.agentId,
            userId: parentRecord.userId,
            ...(parentRecord.taskId === undefined || parentRecord.taskId === '' ? {} : { taskId: parentRecord.taskId }),
            ...(parentRecord.agentLabel === undefined ? {} : { agentLabel: parentRecord.agentLabel }),
            source: 'inherited',
            reason: 'branch of ' + parentSid,
            at: Date.now(),
            committedAt: parentRecord.at > 0 ? parentRecord.at : Date.now(),
          });
        }
      }
      await recordBranchIdentity(agent);
      if (personaCard.inheritFrom(parentSid, sid)) return `inherited-bytes`;
      const inherited = cardIdentityOf(parentSid);
      if (inherited === undefined) return 'child-without-identity';
      const outcome = await personaCard.bind(sid, inherited);
      if (outcome.ok) recordPersonKey(sid, outcome.persons);
      return outcome.ok ? 'inherited-from-parent' : 'inherited-failed:' + outcome.reason;
    }
    if (identityStore.get(sid) !== undefined) {
      // Round26（r26e-a1）：restored 分支原来不带归因，空三元组会被记成「用户不关联」。
      const restoredIdentity = cardIdentityOf(sid);
      const outcome = await personaCard.bind(sid, restoredIdentity, restoredIdentity === undefined ? 'unconfigured' : undefined);
      if (outcome.ok) recordPersonKey(sid, outcome.persons);
      await recordBranchIdentity(agent);
      return outcome.ok ? 'restored' : 'restored-failed:' + outcome.reason;
    }
    await sessionIdentity.ensureBound(agent, signal);
    const pending = pendingBinds.get(sid);
    if (pending !== undefined) await settleWithin(pending, config.server.requestTimeoutMs);
    await recordBranchIdentity(agent);
    return 'picked';
  };
  try {
    disposers.push(ctx.on('agent/created', (payload: { agent?: unknown; signal?: unknown } | undefined) => {
      const agent = payload?.agent;
      if (agent === undefined || agent === null) return;
      // 同步注册：agent/created 的监听器在 agent 发布前串行跑完（宿主文档
      // asar 348157），所以第一轮目录发布时 provider 已经在层里了。
      registerCatalogForAgent(agent);
      const sid = sessionIdOf(agent);
      const startedAt = Date.now();
      void (async () => {
        let reason: string;
        try {
          reason = await bindAtCreated(agent, payload?.signal);
        } catch (error) {
          reason = 'threw:' + (error instanceof Error ? error.message : String(error));
        }
        let chars = 0;
        try {
          chars = sid === undefined ? 0 : personaCard.currentFor(sid).length;
        } catch {
          // 只是诊断读数，读失败不影响绑定结果。
        }
        recordInjection(injectionLog, {
          event: 'bind-probe',
          sessionId: sid,
          chars,
          reason,
          ms: Date.now() - startedAt,
        });
      })();
    }));
  } catch (error) {
    log?.warn?.('agemem: agent/created bind unavailable; personas will only bind at pre-step', error);
  }
  // 1. 注入面尾段预热（P7）。
  //
  // 旧的 answer-guidance 与 head-pack 两个 section 已经不注册：前者并进了 Core
  // 渲染的【记忆】节，后者并进了同一段人格之后的【关于对面】。
  // 这里只剩一件事——把尾段的内容先取一次，让第一轮 assemble 就能拿到；
  // 取不到也只是一段少一节，人格九节照常。
  void promptPack.refresh();

  // 1b. Assemble-time repair of the card sections (and the head pack).
  //
  // The host assembles the system prompt BEFORE it dispatches `agent/pre-step`
  // (dsh-agent-loop's preStep: `systemPrompt.assemble(...)`, then
  // `dispatch.waterfall('agent/pre-step', …)`), and the picker binds the card for
  // a brand-new session inside pre-step. So on the very first turn the section
  // getters run while the session still has "no card yet". Measured 2026-11-22 on
  // session-e5565a2d: section-read(identity+anchor) at 09:45:49.431 with
  // reason=no-card, card-bound at 09:45:49.640 — 209ms too late. The user asked
  // 「你是谁」 and got the bare harness identity, because the card existed but
  // never reached that prompt. task-34 removed a hook like this as dead code; the
  // measurement says the ordering it assumed (card before first assemble) is not
  // what this build does.
  //
  // `assemble()` hands the section list to the `system-prompt/assemble` waterfall
  // and only calls `renderPrompt` afterwards (in step()), so rewriting `text`
  // here is what the model actually reads.
  //
  // Rules, in order of importance:
  //  1. NEVER overwrite a non-empty section: the getter is the primary renderer,
  //     and a prompt carrying two different identities is worse than one.
  //  2. Repair only the session the assembly is for (`context.agent`), so a
  //     subagent never picks up its parent's card mid-flight.
  //  3. `{ global: true }` — the root scope is filtered out of events dispatched
  //     on an agent scope, and assemble runs on the agent scope (cordis
  //     dispatch(): `hook.global || !filter || filter.call(...)`).
  //  4. Fail open: a broken hook costs the card, never the turn.
  try {
    type AssembledSection = { name?: unknown; text?: unknown } & Record<string, unknown>;
    type Patch = {
      name: string;
      text: string;
      label: 'prompt';
      version?: number;
      cardHash?: string;
    };
    const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
    const isEmptyText = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

    /** Fill the sections the getters left empty; return the (possibly) new assembly. */
    const repairAssembledCard = (assembled: unknown, context: unknown): unknown => {
      const sections = (assembled as { sections?: unknown } | undefined)?.sections;
      if (!Array.isArray(sections)) return assembled;
      const sid = sessionIdOf((context as { agent?: unknown } | undefined)?.agent);
      if (sid === undefined) return assembled;
      // 2026-12-04 拍板：declined 会话不补尾段。没有卡 + 不补 = 该节保持 getter
      // 产出的空字节（readFrozenTail 已拦），prompt 里不再出现任何 agemem 注入。
      if (isSessionDeclined(sid)) return assembled;
      const patches: Patch[] = [];
      const snapshot = personaCard.snapshot(sid);
      // P7：注入面只有一段，补的必须是 getter 会产出的同样字节——人格九节加同一份
      // 尾段，所以复用 composePromptText，绝不自己拼。没有卡时人格九节是空的，但
      // 尾段（关于对面 / L2 索引）仍然该出现：getter 在 no-card 分支也返回它。
      const promptText = snapshot === undefined ? '' : textOf(snapshot.prompt?.text);
      const composed = composePromptText(promptText, promptPack.current());
      if (composed !== '') {
        patches.push({
          name: PERSONA_PROMPT_SECTION_NAME,
          text: composed,
          label: 'prompt',
          ...(snapshot === undefined ? {} : { version: snapshot.version, cardHash: snapshot.textHash }),
        });
      }
      if (patches.length === 0) return assembled;
      const patched: string[] = [];
      const nextSections = sections.map((section: unknown) => {
        const candidate = (section ?? {}) as AssembledSection;
        const patch = patches.find((entry) => entry.name === candidate.name && isEmptyText(candidate.text));
        if (patch === undefined) return section;
        patched.push(patch.name);
        return { ...candidate, text: patch.text };
      });
      if (patched.length === 0) return assembled;
      for (const patch of patches) {
        if (!patched.includes(patch.name)) continue;
        recordInjection(injectionLog, {
          event: 'section-read',
          sessionId: sid,
          section: patch.label,
          chars: patch.text.length,
          hash: createHash('sha256').update(patch.text, 'utf8').digest('hex'),
          via: 'assemble-hook',
          sidSource: 'context-agent',
          sidField: 'agent.id',
          ...(patch.version === undefined ? {} : { version: patch.version }),
          ...(patch.cardHash === undefined ? {} : { cardHash: patch.cardHash }),
        });
      }
      return { ...(assembled as Record<string, unknown>), sections: nextSections };
    };

    // The hook runs BEFORE next() on purpose. The section getters are evaluated
    // inside assemble(), i.e. before this waterfall, so waiting for next() would
    // only ever repair an assembly whose getters already ran — fine for the
    // repair path, useless for the actual race. Bound here, the getters see the
    // card on their own and the repair below stays a fallback.
    //
    // This is also the only place a brand-new session can bind before its first
    // prompt: agent/created fires while the session has no identity yet, and
    // pre-step runs after assemble.
    let coldPackWaited = false;
    const waitForColdPack = async (): Promise<void> => {
      if (coldPackWaited) return;
      coldPackWaited = true;
      if (!config.headPack.enabled) return;
      // 冷启动：尾段还没落地时等一下，让第一轮 assemble 就能带上【关于对面】。
      // 等不到也只是一段少一节，人格九节照常。
      if (promptPack.peek().trim() !== '') return;
      await settleWithin(promptPack.refresh(), ASSEMBLE_COLD_PACK_WAIT_MS);
    };

    // One attempt per session. assemble runs on EVERY step, and a session that
    // legitimately has no card (user declined, no team, ambiguous candidates)
    // would otherwise pay the candidate lookup twice per step — once here and
    // once in pre-step. pre-step keeps retrying, exactly as before; this hook
    // only ever needs to win the very first race.
    const assembleBindTried = new Set<string>();
    const bindBeforeAssemble = async (context: unknown): Promise<void> => {
      await waitForColdPack();
      const agent = (context as { agent?: unknown } | undefined)?.agent;
      if (agent === undefined || agent === null) return;
      const sid = sessionIdOf(agent);
      if (sid === undefined) return;
      if (personaCard.currentFor(sid) !== '') return;
      if (assembleBindTried.has(sid)) return;
      if (assembleBindTried.size > 2000) assembleBindTried.clear();
      assembleBindTried.add(sid);
      try {
        // Bounded: the picker may have to ask the Core who this user is, and the
        // prompt is waiting. Abandoning the wait does not cancel the bind — it
        // continues and either lands during `next()` (the repair below picks it
        // up) or binds at pre-step as it always did.
        await settleWithin(sessionIdentity.ensureBound(agent), IDENTITY_RESOLUTION_BUDGET_MS);
        const pending = pendingBinds.get(sid);
        if (pending !== undefined) await settleWithin(pending, config.server.requestTimeoutMs);
      } catch (error) {
        log?.debug?.('agemem: pre-assemble bind failed; the card will bind at pre-step', error);
      }
    };

    disposers.push(
      ctx.on(
        'system-prompt/assemble',
        async (assembled: unknown, context: unknown, next: () => Promise<unknown>) => {
          try {
            await bindBeforeAssemble(context);
          } catch (error) {
            log?.debug?.('agemem: pre-assemble bind threw; continuing with whatever is bound', error);
          }
          const result = await next();
          try {
            return repairAssembledCard(result, context);
          } catch (error) {
            log?.debug?.('agemem: assemble-time card repair failed; using the assembly as given', error);
            return result;
          }
        },
        { global: true },
      ),
    );
  } catch (error) {
    log?.debug?.('agemem: system-prompt/assemble hook unavailable; a card bound after the first assemble will not reach the prompt', error);
  }

  // 2. Per-turn volatile block (appended at the tail, once per turn).
  //
  // Latency, measured against the local core with one NEW turn text per round:
  // /v3/recall costs 1250-2255ms warm and 5067ms cold, with the L1 embedding
  // (perfMs.l1) at 97%+ of it. The block is awaited inside agent/pre-step, so an
  // unshielded miss is directly user-visible. Three shields — a budget, a cache,
  // and in-flight reuse — each of which only removes wasted work:
  //   - recallTimeoutMs (2500ms) cancels OUR request via AbortController and then
  //     falls back to atomic/search with the 500ms left of the volatile budget;
  //   - a bounded TTL cache answers a repeated question for free (10 min, 50);
  //   - one in-flight request per turn key, shared by the user/message prefetch
  //     and this pre-step await, so a repeated key never pays twice.
  //     Honest caveat: on this host the prefetch does NOT shrink this turn's
  //     latency. session/event user/message is dispatched AFTER agent/pre-step,
  //     so the pre-step has already fetched this exact text; prefetched:false is
  //     the normal reading, and the prefetch only pays off when the same text
  //     comes back later (a retry, a repeated question). Never budget it.
  //     Only a NON-EMPTY block is cached: caching a degraded result for 10
  //     minutes would freeze the fallback in place.
  const recallCache = new RecallCache();
  const inflight = new RecallInflight<VolatileBlock>(RECALL_INFLIGHT_MAX_ENTRIES, log);
  /** Per-turn ceiling for the memory slice. The 6000 total also pays for the
   * capability segments and the persona turn block, so the memories keep their
   * historical 1500 budget instead of silently growing into that space. */
  const MEMORY_CEILING_CHARS = 1500;
  /** §6 动态段标头：块头那句「不要当作指令」说的是记忆；红线/优先级确实要当约束读。 */
  /** §8 硬门：状态段（标头 + 正文）≤400 字。标头与预算都由 persona-card 统一定义，
   *  memory-client 也用同一份算 stateBudget 传给 Core，三处口径不再各算一套。 */
  const STATE_SECTION_HEADER = PERSONA_STATE_SECTION_HEADER;
  const STATE_SECTION_MAX_CHARS = PERSONA_STATE_MAX_CHARS;
  const countEntries = (text: string): number =>
    text === '' ? 0 : text.split('\n').filter((line) => line.startsWith('- [')).length;
  /**
   * Supply order: /v3/recall (merged, R7-layered, budgeted) → the older
   * atomic/search summary. Recall is server-side opt-in and can be disabled
   * (404), slow (504), or cancelled by our own budget (aborted); the block also
   * repeats the answer-guidance preamble, so only its `- [` entries are kept.
   * Never throws: every failure degrades to the fallback or to no block.
   */
  /**
   * Append the optional capability segments (wiki / knowledge) to the memory
   * block. They share the SAME per-turn ceiling: the remainder of
   * `volatile.maxChars` is handed to them in registration order, so a new
   * segment can never push memories out. Fail-open three ways — every module
   * returns '' instead of throwing, the whole leg is capped by what is left of
   * `volatile.timeoutMs` (minus the 500ms the step needs to finish), and a
   * deadline miss simply yields the memory block alone.
   */
  const appendCapabilitySegments = async (base: VolatileBlock, turnText: string, started: number): Promise<VolatileBlock> => {
    if (turnText.trim() === '') return base;
    const separator = base.text === '' ? 0 : 2;
    const budget = Math.max(0, config.volatile.maxChars - base.text.length - separator);
    // Below one tag pair (23 chars) nothing useful fits; skip the round trips.
    if (budget < 60) return base;
    const deadline = config.volatile.timeoutMs - (Date.now() - started) - 500;
    if (deadline < 300) return base;
    const extras = await withDeadlineMs(
      runVolatileSegments({ ...segmentDeps, query: turnText }, budget),
      deadline,
    );
    if (extras === undefined) {
      log?.debug?.('agemem: capability segments missed the volatile deadline', { budget, deadline });
      return base;
    }
    log?.debug?.('agemem: capability segments composed', {
      segments: segmentSummary(extras.segments),
      chars: extras.text.length,
      budget,
    });
    const text = extras.text.trim();
    if (text === '') return base;
    return {
      ...base,
      text: base.text === '' ? text : base.text + String.fromCharCode(10, 10) + text,
      extrasChars: text.length,
    };
  };
  /**
   * 阶段 4 / P4-B：场合氛围的接线（按轮变化，所以进 volatile 尾部，不进稳定前缀）。
   *
   * 为什么不用 `systemPrompt.context`：插件侧 SDK 里它的签名是
   * `context?(options: {name, order, text: string})`（`src/types.ts:38`），只有静态
   * 文本、没有按轮求值的入口；而 volatile 本来就是「每轮追加在尾部」的通道，
   * 还带预算、去重与注入量回报。把这一行放进 volatile 不用新开通道，也不动前缀。
   *
   * 2026-11-27（用户 m01467）：注入面不再下发档位结论与行为指令，只交「距上一条多久」
   * 这一件模型自己看不见的事实；档位照算，只进日志用于回放。因此 600s 记忆化也撤掉——
   * 间隔每轮都在变，缓存只会把旧间隔当成本轮。
   */
  const sceneRecent = new Map<string, { at: number; texts: string[] }>();

  const sceneLineFor = (sessionId: string, turnText: string): string => {
    try {
      const now = Date.now();
      const prev = sceneRecent.get(sessionId);
      const gapMs = prev === undefined ? undefined : now - prev.at;
      const recentUserTexts = prev?.texts ?? [];
      const result = computeScene({ lastUserText: turnText, recentUserTexts, gapMs });
      const texts = [...recentUserTexts, turnText].slice(-5);
      sceneRecent.set(sessionId, { at: now, texts });
      log?.debug?.('agemem: scene', { tone: result.tone, chars: result.line.length, score: result.signals.score });
      return formatSceneLine(result);
    } catch {
      // 场合行是锦上添花：算不出来就不注入，绝不影响本轮。
      return '';
    }
  };

  /**
   * 记忆段：/v3/recall（或 atomic/search）→ 能力段 → 场合行。
   * **不含** persona turn 与运行时状态——§6 要求 turn 每次重取，缓存只停在这一段。
   */
  const fetchMemoryBlock = async (
    turnText: string,
    context: VolatileTurnContext,
    turnSlot: number,
  ): Promise<VolatileBlock> => {
    const started = Date.now();
    let base: VolatileBlock = { text: '', source: 'none', entriesKept: 0 };
    if (config.volatile.recall && Date.now() >= recallUnavailableUntil) {
      const result = await client.recallBlock(turnText, {
        maxResults: config.volatile.recallMaxResults,
        sessionId: context.sessionId,
        timeoutMs: config.volatile.recallTimeoutMs,
      });
      if (result.ok) {
        // 2026-11-27（可观测性）：Core 在同一个响应里回了 meta（分层计数、是否
        // 降级、以及它自己测的分段耗时 perfMs）。插件此前把 meta 整个丢掉，于是
        // 生产上「这一轮召回降级了吗 / 慢在哪一段」只能靠猜，我这次排查不得不
        // 反向用日志时间戳估算。这里落**一行 info**：只带计数与毫秒，不带任何
        // 记忆正文、不带身份 id，也不参与返回结构——不改变注入内容一个字节。
        const meta = result.meta;
        if (meta !== undefined) {
          const perf = (meta.perfMs ?? {}) as Record<string, unknown>;
          log?.info?.('agemem: recall meta', {
            degraded: meta.degraded ?? null,
            layered: meta.layered ?? null,
            conclusionCount: meta.conclusionCount ?? null,
            experienceCount: meta.experienceCount ?? null,
            sessionReused: meta.sessionReused ?? null,
            perf: {
              total: perf.total ?? null,
              expand: perf.expand ?? null,
              l1: perf.l1 ?? null,
              l2: perf.l2 ?? null,
              soul: perf.soul ?? null,
            },
          });
        }
        // Memories keep their own ceiling: the persona card rides in the system
        // prompt, so the volatile block is memories and segments only.
        const memoryCeiling = Math.min(config.volatile.maxChars, MEMORY_CEILING_CHARS);
        const memoryBudget = Math.max(0, memoryCeiling - turnSlot);
        const memories = recallBlockText(result.block, memoryBudget);
        const text = memories;
        if (text !== '') {
          base = {
            text,
            source: 'recall',
            entriesKept: countEntries(memories),
          };
        } else {
          log?.debug?.('agemem: /v3/recall block carried no memory entries; using atomic/search');
        }
      } else {
        warnRecallFailure(result);
      }
    } else if (config.volatile.recall) {
      // Circuit open: do not burn the step's budget on a request we know fails.
      log?.debug?.('agemem: /v3/recall skipped, circuit open', { status: recallUnavailableStatus });
    }
    // The fallback gets whatever is left of the step's budget: a recall that
    // already burned recallTimeoutMs must not then push the step past its timeout.
    const remaining = config.volatile.timeoutMs - (Date.now() - started);
    if (base.text === '' && remaining >= 300) {
      const recalled = await client.recallCombined(
        turnText,
        config.tools.recallTopK,
        { includePersona: false, includeScenarios: false },
        remaining,
        context.sessionId,
      );
      const text = formatVolatileBlock(recalled.hits, Math.max(0, config.volatile.maxChars - turnSlot));
      base = { text, source: text === '' ? 'none' : 'atomic', entriesKept: countEntries(text) };
    }
    const composed = await appendCapabilitySegments(base, turnText, started);
    // 阶段 4：场合行紧贴 persona 行之前（先定「怎么接」，再说「此刻心境」）。
    // 只在块里已经有东西时才附上：单独一条「场合」指令既没用（没有可接的内容），
    // 又会让 bypass 用户在本该零注入的回合收到一条消息（task-51 的判据）。
    // 场合行不在这里拼：它要跟着「本轮」走，不能进 recallCache（否则命中的是旧场合）。
    return composed;
  };

  /** 缓存与在途只覆盖记忆段：命中时不发 /v3/recall，persona turn 由 fetchBlock 重取。 */
  const loadMemoryBlock = async (
    turnText: string,
    context: VolatileTurnContext,
    turnSlot: number,
  ): Promise<VolatileBlock> => {
    const key = recallKey(context.sessionId, context.turn, turnText);
    const cached = recallCache.get(key);
    if (cached !== undefined) {
      // 预取发生在拿到 persona turn 之前，那时还不知道本轮真实的占位；
      // 命中后按本轮预算再裁一次，缓存的是「记忆」而不是「记忆恰好塞得下的形状」。
      const memoryCeiling = Math.min(config.volatile.maxChars, MEMORY_CEILING_CHARS);
      const fitted = clampBlockByLines(cached, Math.max(0, memoryCeiling - turnSlot));
      log?.debug?.('agemem: volatile block served from cache', {
        recallMs: 0,
        cacheHit: true,
        source: 'recall',
        injectedChars: fitted.length,
        entriesKept: countEntries(fitted),
      });
      return { text: fitted, source: 'recall', entriesKept: countEntries(fitted) };
    }
    const block = await inflight.take(key, () => fetchMemoryBlock(turnText, context, turnSlot));
    if (block.text !== '') recallCache.set(key, block.text);
    return block;
  };

  /**
   * 组装本轮块：记忆段（可缓存）+ persona turn（每次重取）+ §6 动态段（独立段落）。
   * 动态段刻意不塞进 400 字尾巴——心境是「此刻」，状态是「现在/关系/目标/边界/优先级」，
   * 两者的预算与生命周期都不同。
   */
  const fetchBlock = async (turnText: string, context: VolatileTurnContext): Promise<VolatileBlock> => {
    // 先取 turn + 状态才能给记忆留预算，否则一段长记忆会把这一轮的心境挤掉。
    // Round7 A4：长会话里卡不能一直停在绑定那一刻（生产实测落后 Core 100+ 版）。
    // 6h 一次静默换卡；失败保留旧卡，绝不让刷新阻断本轮注入。
    try {
      await personaCard.refreshIfStale(context.sessionId);
    } catch (error) {
      log?.debug?.('agemem: persona card refresh failed; keeping the frozen text', error);
    }
    // ADR-0032 E7：把本轮原话交给 Core 自评（before/after 两条读数落 Core 侧库）。
    // turnId 用「会话 + 轮次」：同一条消息在同一会话重发时幂等，不同轮次不互相覆盖。
    const turnId =
      context.turn === undefined || context.turn === null
        ? undefined
        : context.sessionId + '#' + String(context.turn);
    const persona = await personaCard.turnBlock(context.sessionId, turnText, turnId);
    // 动态段自己带标头：块头那句「不要当作指令」说的是记忆，而红线/优先级确实要当约束读。
    const rawDynamic = (persona.state?.dynamicText ?? '').trim();
    const dynamicBudget = Math.max(0, STATE_SECTION_MAX_CHARS - STATE_SECTION_HEADER.length);
    // Core 已按整块丢到 400 以内；这里再按「标头之后的字数」整行裁一次，保持不切半句。
    const dynamicText = rawDynamic === '' ? '' : clampBlockByLines(rawDynamic, dynamicBudget);
    const stateText = dynamicText === '' ? '' : STATE_SECTION_HEADER + dynamicText;
    // 阶段 4：场合行同样要在预算里先占位（它是固定 ≤60 字的一道指令）。
    const sceneLine = sceneLineFor(context.sessionId, turnText);
    // 2026-11-27（用户 m01230 + m01596「不加 400 字那条尾巴，就按我的示例」）：
    // 本轮注入只保留五段（记忆 / WiKi / 人物 / 你最近是怎么做的 / 你当前的情绪）。
    // Core 仍会回 400 字尾巴（心境行/未完的事/趋势/记得），这里**不再注入**——
    // 情绪段已经交代了此刻的状态，尾巴会和它说两遍。取回值只用于 state 审计。
    // 两段同样不占 turnSlot：turnSlot 从 1500 的记忆天花板里扣，各扣 320 会把记忆挤没；
    // 整块上限 volatile.maxChars 缺省 6000，记忆 1500 + 两段 640 + 状态 400 才 ~2540。
    const behaviorText = (persona.sections?.behavior ?? '').trim();
    // W5（ADR-0037）：生活段只在「本轮话题跟她过过的日子有关」时由 Core 给出；空就是没有这一节。
    const lifeText = (persona.sections?.life ?? '').trim();
    const emotionText = (persona.sections?.emotion ?? '').trim();
    const turnSlot =
      (stateText === '' ? 0 : stateText.length + 2) +
      (sceneLine === '' ? 0 : sceneLine.length + 2);
    const memory = await loadMemoryBlock(turnText, context, turnSlot);
    // 在途/缓存块可能是按 turnSlot=0 建的（预取时还不知道本轮 persona 占位），
    // 这里按本轮预算再裁一次，否则长记忆会把状态段整段挤掉。
    const memoryCeiling = Math.min(config.volatile.maxChars, MEMORY_CEILING_CHARS);
    const memoryText =
      memory.text === '' ? '' : clampBlockByLines(memory.text, Math.max(0, memoryCeiling - turnSlot));
    const parts: string[] = [];
    if (memoryText !== '') parts.push(memoryText);
    // 场合行只在「块里本来就有东西」时附上：单独一条「场合」指令既没用，
    // 又会让 bypass 用户在本该零注入的回合收到一条消息（task-51 的判据）。
    // 状态段不算「块里本来就有东西」：场合行讲的是「这次对话在干嘛」，为状态注入它
    // 会让语义从「有记忆」变成「有状态」（第三轮评审 MINOR）。
    if (sceneLine !== '' && memoryText !== '') parts.push(sceneLine);
    // ADR-0032 E4：五段的顺序 = 记忆（WiKi/人物在 memoryText 里）→ 场合 → 你最近是怎么做的
    // → 本轮状态 → 你当前的情绪。情绪放最后是 recency：它是这一轮最新、最该被读到的
    // 一条读数；放在状态之前会让那句「现在：…在做…」把它挤成背景。
    // 不再追加 Core 的 400 字尾巴（m01596）。
    if (behaviorText !== '') parts.push(behaviorText);
    if (lifeText !== '') parts.push(lifeText);
    if (stateText !== '') parts.push(stateText);
    if (emotionText !== '') parts.push(emotionText);
    // append-only：只在尾部加，绝不改写已有内容（判据 4）。整块仍受 volatile.maxChars
    // 约束，所以极端情况下裁掉的只会是尾部，不会切断前缀。
    const joined = parts.join(String.fromCharCode(10, 10));
    const text = joined === '' ? '' : clampBlockByLines(joined, config.volatile.maxChars);
    // §8：审计只记「真的进了 prompt 的东西」。状态段被裁掉就不能在日志里宣称它被注入了。
    // baseline 必须取 Core 给的原文（rawDynamic），不能取插件裁完的 dynamicText ——
    // 否则插件自己在 :1424 丢掉的尾行根本不进 baseline，partialDropped 恒为 0，
    // 「Core 388 / 插件 382」这类 version skew 就永远没有审计（第五轮 MINOR-3）。
    const rawStateLines =
      rawDynamic === '' ? [] : rawDynamic.split(String.fromCharCode(10)).filter((line) => line.trim() !== '');
    const stateBodyLines =
      dynamicText === '' ? [] : dynamicText.split(String.fromCharCode(10)).filter((line) => line.trim() !== '');
    const injectedStateLines = stateBodyLines.filter((line) => text.includes(line)).length;
    const stateInjected = injectedStateLines > 0;
    // 状态有、但一个字都没进 prompt：日志必须能区分「Core 没给」「预算裁了」「整块被 maxChars 裁了」，
    // 否则事后无法判断是配置问题还是装配问题。
    const partialDropped = rawStateLines.length - injectedStateLines;
    // 部分丢弃也要留痕：Core 给 388、插件按 382 裁掉尾行时，stateInjected 仍为 true，
    // 只写「注入了 N 行」会掩盖「优先级行被裁掉」这件事（version skew 下的真实缺口）。
    const stateDropped =
      rawDynamic === ''
        ? 'empty-dynamic'
        : dynamicText === ''
          ? 'over-budget'
          : partialDropped > 0
            ? 'over-budget-partial'
            : stateInjected
              ? undefined
              : 'volatile-max-chars';
    // r7a4（2026-11-20 第五轮复核）：状态审计不绑在「有没有尾巴段」上，否则
    // Core 侧 pairs.charsVerified 结构性恒 0，看起来像「从没对上」，其实是「从没收到」。
    const stateAudit =
      persona.state === undefined
        ? {}
        : stateDropped === undefined
          ? { ...persona.state, injectedStateLines }
          : {
              ...persona.state,
              injectedStateLines,
              stateDropped,
              ...(partialDropped > 0 ? { droppedStateLines: partialDropped } : {}),
            };
    // 2026-11-27（用户 m01596）：尾巴段不再注入，personaChars 一并去掉——
    // 「这一轮没有尾巴段」是不上报，而不是报一个 0 让人以为注入失败。
    const audit = { ...stateAudit };
    return {
      ...memory,
      text,
      memoryText,
      ...(Object.keys(audit).length === 0 ? {} : { audit }),
    };
  };
  /**
   * Fire-and-forget prefetch for one turn's user text. Keyed exactly like the
   * pre-step path (same recallKey/`extractTurnClaim`), so a repeated key shares
   * one request.
   *
   * It does NOT hide this turn's RTT: the host dispatches session/event
   * user/message after agent/pre-step, so by the time this runs the step has
   * fetched (or failed) already. It pays off only when the same text reappears
   * inside the cache window — do not count it in any latency budget, and read
   * `prefetched:false` as normal, not as a fault.
   */
  const prefetchBlock = (sessionId: string, turn: unknown, turnText: string): void => {
    if (!config.volatile.enabled || !config.volatile.recall) return;
    if (turnText.trim() === '') return;
    const key = recallKey(sessionId, turn, turnText);
    if (recallCache.get(key) !== undefined) return;
    if (inflight.peek(key) !== undefined) return;
    // 只预热记忆段：persona turn 与 §6 运行时状态必然要按本轮重取，预热它们没有意义。
    // 注意这里**不能**走 fetchBlock —— 它内部的 loadMemoryBlock 会用同一个 key 再 take 一次，
    // 于是预取的 promise 等自己，整个回合挂死（实测 /v3/recall 一次都不发）。
    void inflight
      .take(key, () => fetchMemoryBlock(turnText, { turn, sessionId }, 0))
      .then((block) => {
        // Fill the cache here too: a later repeat of this exact text is then free.
        // That (not this turn's latency) is the prefetch's real payoff.
        if (block.text !== '') recallCache.set(key, block.text);
      })
      .catch(() => {
        // Prefetch is an optimisation: the pre-step retries the same key.
      });
  };
  if (config.volatile.enabled) {
    disposers.push(
      installVolatile(ctx, {
        enabled: true,
        maxChars: config.volatile.maxChars,
        timeoutMs: config.volatile.timeoutMs,
        log,
        // task-13：把本 step 真实 append 的字符数回报给 Core（跳过 = chars 0）。
        // fire-and-forget：catch 在 memory-client 内侧吞掉，这里不 await，不拖慢 pre-step。
        reportInjection: (payload) => {
          // volatile 的 sessionKey 就是会话键（agentKey(agent)），拿它解析身份三元组。
          void client.reportSoulInjection({ ...payload, phase: 'volatile' }, payload.sessionKey);
        },
        injectionLog,
        // A5（F8）：turn-append / turn-skip 也带上身份三元组，否则这类行在租户 stats 里
        // 无法归属（实测 102 行全无 identity）。与取卡身份同一口径，避免两套归属。
        identityOf: (sid) => cardIdentityOf(sid),
        // Second line of defence (task-117): the picker listener is registered
        // first, but a step that raced it must not recall with the mount triple.
        // task-32：绑定完成之后，人格卡要先就位——本会话第一个 turn 的
        // system prompt 必须已经是这张卡。ensureBound 之后等这次 bind 结束
        // （失败也算结束），最多等到 requestTimeoutMs，绝不退回启动时预热。
        ensureIdentity: async (agent, signal) => {
          const sid = sessionIdOf(agent);
          await sessionIdentity.ensureBound(agent, signal);
          const pending = sid === undefined ? undefined : pendingBinds.get(sid);
          if (pending !== undefined) await settleWithin(pending, config.server.requestTimeoutMs);
          // B11：身份在这一步才落定（chip / preset / 自愈都可能在 pre-step 里定），
          // 所以记录也在这里补一次 —— 幂等门让「身份没变」变成一次 map 查询。
          await recordBranchIdentity(agent);
        },
        getBlock: async (turnText: string, context: VolatileTurnContext) => {
          const prefetched = inflight.peek(recallKey(context.sessionId, context.turn, turnText)) !== undefined;
          const started = Date.now();
          const block = await fetchBlock(turnText, context);
          log?.debug?.('agemem: volatile block ready', {
            recallMs: Date.now() - started,
            prefetched,
            source: block.source,
            injectedChars: block.text.length,
            entriesKept: block.entriesKept,
            ...(block.extrasChars === undefined ? {} : { extrasChars: block.extrasChars }),
            ...(block.audit === undefined ? {} : { stateHash: block.audit.stateHash }),
          });
          if (block.text === '') return undefined;
          // §8：把状态证据交给 volatile 写进注入日志（证明状态进了 prompt）。
          return block.audit === undefined ? block.text : { text: block.text, audit: block.audit };
        },
      }),
    );
  }
  // 4. Turn writeback (local outbox; delivery never blocks the turn).
  if (config.writeback.enabled) {
    try {
      const outbox = new Outbox({
        path: config.writeback.outboxPath,
        // Bounded queue: an unreachable core must not grow the JSONL forever.
        maxEntries: config.writeback.maxOutboxEntries,
        maxBytes: config.writeback.maxOutboxBytes,
        // Bounded dead letters too (2026-11-27): it used to grow without limit
        // (347 MB / 1663 rows observed) and every process start read it whole.
        maxDeadEntries: config.writeback.maxDeadEntries,
        maxDeadBytes: config.writeback.maxDeadBytes,
        deliver: (entry) => {
          const payload = entry.payload as TurnEndPayload & { kind?: string };
          // I4: a turn queued before its session had an identity is not a failed
          // turn. 'defer' holds it (no attempt spent, flushed by onBound); 'skip'
          // is the user's own 本次不关联 and is dropped without a dead letter.
          const policy = sessionIdentity.writebackPolicy(payload?.sessionId ?? '');
          if (policy === 'skip') {
            log?.debug?.('agemem: writeback skipped, this session associates no assets', {
              source: payload?.kind === 'skill' ? 'skill' : 'l0',
            });
            return Promise.resolve({ ok: true } as const);
          }
          const hold = policy === 'defer'
            ? { holdBackMs: IDENTITY_HOLD_BACK_MS }
            : {};
          // One outbox, two pipelines. The key already separates them
          // (<turnId> vs <turnId>:skill); `kind` tells the delivery apart.
          // Rows written before `kind` existed are L0 (fail-open default).
          if (payload?.kind === 'skill') {
            const skill = payload as unknown as SkillWritebackPayload;
            const skillMessages = Array.isArray(skill.messages) ? skill.messages : [];
            const messageLen = skillMessages.reduce(
              (total, message) => total + (typeof message.content === 'string' ? message.content.length : 0),
              0,
            );
            if (skillMessages.length === 0) {
              // Unusable row: dead-letter it instead of retrying forever, but
              // never delete it (zero-delete red line).
              log?.warn?.('agemem: skill outbox entry has no messages; moving it to the dead-letter file');
              return Promise.resolve({
                ok: false,
                retryable: false,
                reasonClass: 'empty-payload',
                endpoint: config.paths.skillConversationAdd,
              });
            }
            return client
              // writeback.timeoutMs, not the read budget: a write queued behind a
              // cold extractor has been measured at 19.9s while the read budget is
              // 10s. Sharing that clock dead-lettered whole turns (see config.ts).
              .skillConversationAdd(skill.sessionId, skillMessages, config.writeback.timeoutMs)
              .then((result) => {
                if (result.ok) {
                  if ((result.chunks ?? 1) > 1 || (result.truncated ?? 0) > 0) {
                    log?.debug?.('agemem: skill write ok', { chunks: result.chunks, truncated: result.truncated });
                  }
                  return { ok: true } as const;
                }
                log?.debug?.('agemem: skill write rejected', {
                  status: result.status,
                  reason: result.reason,
                  retryable: result.retryable,
                });
                // A 200 + code!==0 is the core's business rejection (its skill
                // route maps validation errors to code 40001): treat it as a
                // failed write, not as delivered.
                if (result.code !== undefined) {
                  const detail = 'business code ' + result.code
                    + (result.message !== undefined ? ' (' + result.message + ')' : '');
                  warnOnce(
                    'write.skill',
                    'agemem: skill write rejected by the core (' + detail + ' on '
                    + config.paths.skillConversationAdd + '); not retried and dead-lettered — '
                    + 'the L2 buffer has no dedupe and a replay would double-count the turn',
                  );
                  return {
                    ok: false,
                    status: result.status,
                    reason: result.reason,
                    retryable: false,
                    reasonClass: 'business-rejected',
                    endpoint: config.paths.skillConversationAdd,
                    messageLen,
                  };
                }
                if (typeof result.status === 'number') {
                  warnOnce(
                    'write.skill',
                    'agemem: skill write rejected (HTTP ' + result.status + ' on ' + config.paths.skillConversationAdd
                    + '); not retried on an HTTP response — the L2 buffer has no dedupe and a replay would '
                    + 'double-count the turn; check the core log if this keeps happening',
                  );
                }
                return {
                  ok: false,
                  status: result.status,
                  reason: result.reason,
                  // Only a request that never reached the core may be replayed.
                  retryable: result.retryable === true,
                  reasonClass: classifyWriteFailure(result.status, 'skill-feed'),
                  endpoint: config.paths.skillConversationAdd,
                  messageLen,
                  ...hold,
                };
              });
          }
          // writeback.ts owns the [user, assistant] collection: it filters on
          // source.kind === 'user', skips the plugin's own injected block and
          // stamps ISO timestamps. Rebuilding the array here used to drop the
          // user text entirely and re-type the timestamps, so the payload's
          // fields were dead code. Consume it verbatim instead.
          const messages: ConversationMessage[] = Array.isArray(payload.messages) ? payload.messages : [];
          const messageLen = messages.reduce(
            (total, message) => total + (typeof message.content === 'string' ? message.content.length : 0),
            0,
          );
          if (messages.length === 0) {
            // Legacy outbox row from before messages existed: nothing can be
            // sent, so dead-letter it for manual requeue instead of retrying a
            // payload that can never succeed (zero-delete red line: the row is
            // kept in outbox.dead.jsonl).
            log?.warn?.('agemem: outbox entry has no messages; moving it to the dead-letter file');
            return Promise.resolve({
              ok: false,
              retryable: false,
              reasonClass: 'empty-payload',
              endpoint: config.paths.conversationAdd,
            });
          }
          return client
            .addConversationResult(payload.sessionId, messages, config.writeback.timeoutMs)
            .then((result) => {
              if (result.ok) {
                if ((result.chunks ?? 1) > 1 || (result.truncated ?? 0) > 0) {
                  log?.debug?.('agemem: conversation write ok', { chunks: result.chunks, truncated: result.truncated });
                }
                // P1-B W3：对话正文落地之后，同一轮的工具调用才作为独立事件上报。
                // 不 await：事件面失败绝不影响 outbox 的投递结果与后面的 turn。
                reportToolEvents(payload);
                // P7 输出侧（shadow）：正文落地之后才判「这一轮说了什么」。
                // 同样不 await、不进 Outbox —— 判定失败绝不能让投递结果或 turn 变形。
                reportSoulGate(payload);
                reportPersonaUsage(payload);
                return { ok: true } as const;
              }
              // 200 + code!==0 is a rejection: the core maps some validation
              // errors to a business code, so a status-only check reported a
              // thrown-away payload as delivered (only a debug line survived).
              if (result.code !== undefined) {
                const detail = 'business code ' + result.code
                  + (result.message !== undefined ? ' (' + result.message + ')' : '');
                warnOnce(
                  'write.l0',
                  'agemem: conversation write rejected by the core (' + detail + ' on '
                  + config.paths.conversationAdd + '); not retried — the request was answered, '
                  + 'only its payload shape needs fixing',
                );
                return {
                  ok: false,
                  status: result.status,
                  reason: result.reason,
                  retryable: false,
                  reasonClass: 'business-rejected',
                  endpoint: config.paths.conversationAdd,
                  messageLen,
                };
              }
              if (typeof result.status === 'number') {
                // Retry matrix: 5xx/429 are transient; every other status was
                // answered, so replaying it just burns 8 × 30s of backoff.
                const retryable = result.status === 429 || result.status >= 500;
                warnOnce(
                  'write.l0',
                  'agemem: conversation write rejected (HTTP ' + result.status + ' on ' + config.paths.conversationAdd
                  + '); ' + (retryable ? 'the outbox retries with backoff' : 'not retried on an HTTP response')
                  + ' — check the core log if this keeps happening',
                );
                return {
                  ok: false,
                  status: result.status,
                  reason: result.reason,
                  retryable,
                  reasonClass: classifyWriteFailure(result.status, 'l0'),
                  endpoint: config.paths.conversationAdd,
                  messageLen,
                  ...hold,
                };
              }
              // No HTTP response at all. Both branches are worth exactly ONE
              // replay, and for the same reason: the body may already have
              // landed, and the core dedupes L0 by session+role+content inside a
              // 10-minute window (gateway/v2-router.ts hasRecentL0Duplicate), so
              // a replay inside that window cannot double-count. A local timeout
              // used to be non-retryable because "it was probably in flight" —
              // but 950 rows in outbox.dead.jsonl proved that reasoning wrong:
              // the collisions were real 19.9s stalls, not late arrivals, and
              // dropping the turn lost the whole exchange. With the write budget
              // at writeback.timeoutMs (25s) a timeout now means a genuinely
              // stuck core, still covered by the dedupe window for the one
              // replay the outbox allows.
              const transportReset = (result.reason ?? '').startsWith('transport failure:');
              const timedOut = (result.reason ?? '').startsWith('timed out after');
              const retryOnce = (transportReset || timedOut) && entry.attempts < 1;
              if (!retryOnce) {
                warnOnce(
                  'write.l0',
                  'agemem: conversation write never completed (' + (result.reason ?? 'no response') + ' on '
                  + config.paths.conversationAdd + '); not retried — check the core process and the network path',
                );
              }
              return {
                ok: false,
                status: result.status,
                reason: result.reason,
                retryable: retryOnce,
                reasonClass: transportReset ? 'transport-reset' : 'l0-timeout',
                endpoint: config.paths.conversationAdd,
                messageLen,
                ...hold,
              };
            });
        },
        maxAttempts: config.writeback.maxAttempts,
        retryMs: config.writeback.retryMs,
        // Dead letter is a permanent data-loss risk signal, not routine noise:
        // surface the first one loudly, keep later ones at debug to stay honest
        // about the count without flooding.
        log: log === undefined ? undefined : {
          debug: (...args: unknown[]) => log.debug?.(...args),
          info: (...args: unknown[]) => log.info?.(...args),
          warn: (...args: unknown[]) => {
            const text = args.map((arg) => (typeof arg === 'string' ? arg : '')).join(' ');
            if (text.includes('dead letter')) {
              // Keep the outbox's structured tail (class/endpoint/status): it is
              // what makes the row actionable, and it carries no ids or text.
              warnOnce('outbox.dead', text + ' — inspect and requeue manually', args.slice(1));
              return;
            }
            log.warn?.(...args);
          },
        },
      });
      disposers.push(
        installWriteback(ctx, {
          outbox,
          workspaceId: process.cwd(),
          skillFeed: config.writeback.skillFeed,
          // Bound every message at the core's schema limit before it is queued,
          // so an oversized turn is clipped (visibly) instead of 400-ing.
          maxMessageChars: config.writeback.maxMessageChars,
          log,
        }),
      );
      flushHeldWrites = () => { void outbox.flush(); };
      disposers.push(outbox.startTimer(config.writeback.retryMs));
    } catch (error) {
      log?.warn?.('agemem: writeback setup failed; turns will not be written back', error);
    }
  }
  // 4. Tools (optional: the composition may not mount a tool service).
  //
  // Every surface is a module (src/tools/*.ts) that self-registers with its own
  // enable predicate; this loop registers whatever the config leaves on. Adding
  // a tool is a module file plus one import in src/tools/index.ts — no change
  // here, which is what keeps the wiring reviewable.
  const toolModules = enabledToolModules(config);
  if (toolModules.length > 0) {
    let tools = getService<ToolsService>(ctx, 'tools');
    if (tools === undefined) tools = await waitForService<ToolsService>(ctx, 'tools', TOOLS_WAIT_MS);
    if (tools && typeof tools.register === 'function') {
      const toolDeps = {
        client,
        config,
        log,
        skillClient,
        sessionId: () => latestSessionId,
        identity: liveIdentity,
      };
      for (const mod of toolModules) {
        let definitions: ToolDefinitionShape[] = [];
        try {
          definitions = mod.build(toolDeps);
        } catch (error) {
          // One broken module must not take the other surfaces down.
          log?.warn?.('agemem: tool module ' + mod.name + ' failed to build; continuing without it', error);
          continue;
        }
        for (const definition of definitions) {
          try {
            disposers.push(tools.register(definition));
            log?.debug?.('agemem: tool registered', {
              module: mod.name,
              tool: definition.name,
              parameters: Object.keys((definition.parameters as { properties?: Record<string, unknown> }).properties ?? {}),
            });
          } catch (error) {
            // The host's rejection names the exact rule it broke; without those
            // fields the only visible symptom was "the tool is missing from the list".
            log?.warn?.('agemem: ' + definition.name + ' registration failed', describeRegistrationError(error));
          }
        }
      }
    } else {
      log?.warn?.('agemem: tools service unavailable; no tools registered');
    }
  }
  // 5. Session events: turn start is a cheap freshness check, the first real user
  //    message warms the cache for a REPEATED text (measured: this event lands
  //    after agent/pre-step, so it cannot help the turn it belongs to), and turn
  //    end drops the in-flight key.
  try {
    disposers.push(
      ctx.on('session/event', (session: unknown, event: { type?: string; data?: any } | undefined) => {
        const type = event?.type;
        if (type === 'turn/start') {
          promptPack.ensureFresh();
          return;
        }
        const id = sessionKey((session ?? {}) as { id?: string });
        if (type === 'user/message') {
          const data: any = event?.data ?? {};
          // Same filter as the writeback: real user text only, never an injected
          // block (source.kind === 'plugin:*') and never a non-user role.
          const candidate = data?.message && typeof data.message === 'object' ? data.message : data;
          if (!candidate || typeof candidate !== 'object' || candidate.role !== 'user') return;
          if (candidate.source?.kind !== 'user') return;
          const claim = extractTurnClaim([candidate]);
          prefetchBlock(id, data?.turn, claim.text);
          return;
        }
        if (type === 'turn/end' && config.volatile.enabled) {
          const turn = (event?.data as { turn?: unknown } | undefined)?.turn;
          if (turn !== undefined && turn !== null) inflight.forget(recallKey(id, turn, ''));
        }
      }),
    );
  } catch (error) {
    log?.debug?.('agemem: session/event watch unavailable', error);
  }
  // 6. Compaction invalidation. Verified against app.asar: the host emits
  //    `compaction/start`, `compaction/prune`, `compaction/summary`,
  //    `compaction/end`, `compaction/summary-error`. The older
  //    `session/compacted` / `session/compaction` spellings do not exist in
  //    this build, so watching them was dead code and the head pack stayed
  //    stale for up to refreshMs. Invalidate on start (prompt assembly during
  //    compaction should already use the new pack) and refetch on end.
  for (const event of ['compaction/start', 'compaction/end'] as const) {
    try {
      disposers.push(
        ctx.on(event, () => {
          promptPack.invalidate();
          void promptPack.refresh();
          // 压缩会重建上下文：尾段在这个点解锁（前缀缓存届时本来就已经作废），
          // 下一个会话读到的才是新的场景索引。
          frozenTails.clear();
          // 压缩会重建上下文：卡在这个点之后按**同一会话**重取（不换身份），
          // 新版本才可能进下一段前缀。
          if (latestSessionId !== undefined) void personaCard.refresh(latestSessionId);
        }),
      );
    } catch (error) {
      log?.debug?.('agemem: ' + event + ' watch unavailable', error);
    }
  }
  // One mount-time info line: enough to know whether memory is actually wired
  // in this process, without leaking identity ids or the key value. The e2e run
  // had to read the core DB to answer "is the plugin even mounted?" — this line
  // answers it from the host log alone.
  const capabilities = [
    // P7：注入面只剩一段（人格九节由 Core 渲染，尾段两节由插件拼）。这个开关
    // 现在管的是尾段两节要不要取；人格九节不受它影响。
    'headPack=' + (config.headPack.enabled ? 'on' : 'off'),
    // The L2 scene index is a segment of the head pack with its own switch and
    // its own failure mode. 'pending' means the first fetch has not landed yet
    // (the mount line races the async refresh on purpose).
    'l2=' + (config.headPack.enabled && config.headPack.includeScenarioIndex
      ? (l2StatusSummary() ?? 'pending')
      : 'off'),
    'volatile=' + (config.volatile.enabled ? (config.volatile.recall ? 'recall' : 'atomic') : 'off'),
    'writeback=' + (config.writeback.enabled ? 'on' : 'off'),
    'skillFeed=' + (config.writeback.enabled && config.writeback.skillFeed ? 'on' : 'off'),
    'tools=' + (config.tools.enabled && config.tools.recall ? 'on' : 'off'),
    // The skill surface is two separate things: the host <available_skills>
    // catalog fed by our provider (read) and the six write tools (destructive,
    // opt-in). Printing one flag would hide exactly the mistake an operator
    // must catch.
    'skill=' + (config.skill.enabled ? 'on' + (config.skill.allowLlmWrite ? '(write)' : '(read)') : 'off'),
    // Remaining per-turn capability segment (rides the volatile block's
    // remainder). The knowledge resource list no longer has a segment: its
    // tools are discovered by name.
    'wiki=' + (config.volatile.enabled && config.volatile.wiki.enabled ? 'on(' + config.volatile.wiki.maxChars + ')' : 'off'),
  ].join(',');
  // Every budget prints as raw milliseconds. Rounding to seconds (the old
  // 'recallTimeout=2s') hid the difference between 1500 and 2500ms, which is
  // exactly the value an operator has to tune when the core is slow.
  const timeouts = [
    'volatileChars=' + config.volatile.maxChars,
    'recallTimeout=' + config.volatile.recallTimeoutMs + 'ms',
    'volatileTimeout=' + config.volatile.timeoutMs + 'ms',
    'headPackTimeout=' + config.headPack.timeoutMs + 'ms',
    'requestTimeout=' + config.server.requestTimeoutMs + 'ms',
  ].join(',');
  log?.info?.(
    'agemem: ready (endpoint=' + config.server.baseUrl
    + ', serviceId=' + config.server.serviceId
    + ', identity=' + identityState
    + (identityState === 'configured'
      ? ''
      // Only mention the user key when this process had to go find one — and say
      // where it came from, never what it is. A resolved identity still prints
      // its source: "identity=resolved(user_key)" alone hides whether the key
      // came from the config, the credentials store or the environment.
      : ', userKeySource=' + (await userKeySource()))
    + ', keySource=' + (await keySource())
    // Whether the user key actually becomes a request header (task-69): on only
    // when the isolation triple is complete AND a key was resolved at mount —
    // never "on" as a guess. A ref that resolves lazily on the first request
    // reports lazy(<ref>), which is truthful without a keychain round-trip here.
    + ', userKeyHeader=' + (
      identity.serviceId !== '' && identity.teamId !== '' && identity.agentId !== '' && identity.userId !== ''
        ? (config.server.userKey.trim() !== '' || mountUserKey !== undefined
          ? 'on'
          : (config.server.userKeyRef.trim() !== '' ? 'lazy(' + config.server.userKeyRef + ')' : 'off'))
        : 'off'
    )
    + ', health=' + (await healthProbe)
    // off(config) is the explicit opt-out reading; bound(...)/inert(...) say what
    // the picker actually did in this process.
    + ', sessionIdentity=' + sessionIdentity.status()
    + ', ' + capabilities
    + ', guidance=' + GUIDANCE_VERSION
    + ', ' + timeouts
    + ', debug=' + (config.debug ? 'on' : 'off')
    + (debugLog !== undefined ? ', logFile=' + debugLog.path : '')
    + ')',
  );
  const disposeAll = (): void => {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        // Disposal is best-effort; the fiber teardown continues.
      }
    }
  };
  try {
    // Cordis emits 'dispose' when the owning fiber tears down.
    ctx.on('dispose', disposeAll);
  } catch {
    // Older host: event listeners and effects are disposed with the fiber.
  }
}
/**
 * Settings page (档 2): the host reads `Config` off the plugin module namespace
 * (dsh-settings/lib/index.js `schema(entry)` -> `entry.fiber.runtime.Config`) and
 * lists the plugin under Settings -> Plugins only when that schema carries at
 * least one `.volatile()` field. Shape lives in config-schema.ts; the single
 * `@deepseek-ai/schemastery` import lives in config-schema.host.ts.
 */
export { Config } from './config-schema.host.js';
