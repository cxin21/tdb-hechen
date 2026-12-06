/**
 * Append-only evidence log for what the plugin actually put into the prompt.
 *
 * Why this is separate from `debug-log.ts`:
 * - `debug.log` is opt-in (config.debug), human prose, and rotates at 5 MB.
 *   It answers "what happened" for a developer.
 * - this file is always on, one JSON object per line, and answers exactly one
 *   question: **did the persona card / turn block reach the model's prompt, and
 *   how many characters of it**. That is the L2 evidence our review keeps
 *   marking as 未采集, and it must not depend on a debug switch being flipped.
 *
 * What each event proves:
 * - `section-read`  the host called the systemPrompt section getter; `chars` and
 *                   `hash` are the exact bytes handed over. `hash` is SHA-256 of
 *                   those bytes. P1-2 之后人格卡是 identity / anchor 两个 section，
 *                   所以每行带 `section` 区分，`hash`/`chars` 都是**该段**的口径：
 *                   与 `GET /v3/soul/card` 的 `identity.hash` / `anchor.hash`
 *                   （同为 sha256(段文本)）直接对账；旧行没有 `section`，`hash`
 *                   对的是整卡 `textHash`。
 * - `turn-append`   the per-turn block was appended; `chars` is the clamped
 *                   length actually injected.
 * - `turn-skip`     dedupe skipped this turn; `chars` is 0 on purpose (the old
 *                   bug was logging the would-be length, which made skips look
 *                   identical to injections).
 *
 * Rules:
 * - FAIL-OPEN: any filesystem error stops further writes and is reported once
 *   through the host logger. Never throws into the turn path.
 * - Rotation: 2 MB then `<path>.1`, same helper as the debug log (one generation
 *   is enough — this is evidence for the last few days, not an archive).
 * - No card text and no user text: only lengths, hashes, session key, turn.
 */

import { createFileSink, type DebugLogSink } from './debug-log.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Rotate earlier than the debug log: one line per turn adds up. */
export const INJECTION_LOG_MAX_BYTES = 2 * 1024 * 1024;

export type InjectionEventKind =
  | 'section-read'
  | 'turn-append'
  | 'turn-skip'
  /** 会话绑定 agent 时取到（或清空）了卡；覆盖语义见 persona-card.ts。 */
  | 'card-bound'
  /** 绑定取卡失败，该会话保留上一份（冷启动就是没有卡）。 */
  | 'card-bound-failed'
  /**
   * A4 Round10（CP1）：两段 system prompt section 注册失败（宿主拒绝）。
   * 这一行是「人格根本没进提示词」的独立证据——没有它，段注册失败会被
   * card-bound 的 chars>0 记成注入成功。
   */
  | 'section-install-failed'
  // A4 Round13：Core 回空卡/空段时单独记一条，不再写 card-bound chars=0。
  | 'card-empty'
  /**
   * 会话开始时用户选了「本次不关联」（绑定三元组为空）——清卡是一次**决定**，不是故障。
   * 只在状态从「有卡/未知」变「不关联」时记一行；重复绑定不再写（否则一个不关联的会话
   * 每 pre-step 刷一行 chars=0 的 card-bound，stats 的 cardBoundEmpty 会被灌满）。
   */
  | 'card-cleared'
  /**
   * 分支（fork/压缩）继承了父会话的冻结卡：同一对象、字节相同、零网络。
   * `parentSessionId` 记父会话键，`hash`/`chars` 与父会话第一次 section-read 相等即证明
   * 「同一段对话只有一个人设」。
   */
  | 'card-inherited'
  /**
   * 探针：`agent/created` 里尝试解析身份并取卡。它回答一个纯事实问题 ——
   * 宿主的提问服务在 turn 之外能不能弹窗。`reason` 为 'ok' 表示代码走完且
   * 没有抛错（未必取到卡：`chars` 才是结果），'threw:<msg>' 表示宿主拒绝。
   */
  | 'bind-probe'
  /**
   * 2026-11-27（用户 m01704 报障 / m01874 授权）：这一轮**本来该注入却什么都没注入**。
   *
   * 此前 volatile 装配的四个失败出口（没有 turnText / 块为空 / 裁完为空 / 抛错超时）
   * 全部静默 return——不写 turn-append，也不写任何别的行。结果是「根本没走到」和
   * 「走到了但每次都失败」在日志里长得一模一样，这次故障因此排查了十几轮。
   * 现在每个出口都落一行 `turn-drop`，`reason` 说清是哪一个：
   * `no-turn-text` / `empty-block` / `empty-after-clamp` / `threw`。
   */
  | 'turn-drop';

export interface InjectionLogEvent {
  event: InjectionEventKind;
  /**
   * `section-read` 才有的段标记（P1-2）：人格卡拆成 identity（前置）/ anchor
   * （末尾锚）两个 section，两段各自记一行。`hash` 是该段文本的 SHA-256、`chars`
   * 是该段长度；不带这个字段的旧行 = 拆分前的整卡 section。
   *
   * ADR-0030 D7 追加 `contract`：格式契约固定段（不随卡变化、不计入人格字数）。
   * 它只在 `section-install-failed` 里出现——静态文本不走卡 getter，没有
   * `section-read` 行；它进了提示词这件事由「注册成功」本身证明。
   */
  section?: 'prompt' | 'self' | 'identity' | 'anchor' | 'redline' | 'contract';
  /** Session scope (the agentKey the recall/identity calls use). */
  sessionId?: string;
  /** Host turn number when known; null is allowed (Core merges by session key). */
  turn?: number | null;
  /** Card version, `section-read` only. */
  version?: number;
  /**
   * `section-read` only（Round28 / r28c-a4）：这一行所属**整卡**的 sha256，
   * 与 Core 快照的 content_hash / 插件绑定回写的 card.hash 同定义。
   * `hash` 是段口径，两者不要混用。旧行没有这个字段。
   */
  cardHash?: string;
  /** Content hash of the exact injected bytes (SHA-256, same as the report; fnv1a is only used for volatile blocks). */
  hash?: string;
  /** Bound identity triple team/user/agent (task-32). */
  identity?: string;
  /** card-bound-failed only: the version this session keeps after the failure. */
  keptVersion?: number;
  /** Characters actually injected (0 for `turn-skip` / cleared card). */
  chars: number;
  /**
   * §8：`turn-append`/`turn-skip` 才有的运行时状态证据 —— 证明这一轮的状态真的进了
   * prompt（不是只进了卡）。只记结构与时刻，不记正文。
   */
  state?: unknown;
  flags?: unknown;
  asOf?: string;
  stateHash?: string;
  /** 动态段原文与实注入行数（§9 第 10 条）。 */
  dynamicText?: string;
  injectedStateLines?: number;
  /** 状态没进 prompt（或只进了一部分）的原因。 */
  stateDropped?: string;
  /** 状态里被裁掉的行数（部分丢弃时才有）。 */
  droppedStateLines?: number;
  /** §9 第 10 条：为什么这么裁决（仲裁链 + 逐项 flag），有就记，不猜。 */
  flagTrace?: unknown;
  /** 这一轮状态引用的证据 id（只记 id，不记正文）。 */
  evidenceIds?: unknown;
  /** Failure reason for `card-bound-failed` / `turn-skip` (http_status / timeout / empty / parse). */
  reason?: string;
  /** `card-bound-failed` only: HTTP status when the failure was an HTTP response (401/500…), so local logs can tell them apart. */
  failStatus?: number;
  /**
   * A5（F1）：`card-bound-failed` only: the ORIGINAL failure string, before it was
   * folded into the four human-facing buckets. `reason` = 'parse' alone cannot tell
   * "Core returned bad JSON" apart from "the request never arrived"; that distinction
   * only survives here (bad_json / too_large / transport failure / response was not an
   * envelope / code 500: ...). Metadata only — never card text.
   */
  rawReason?: string;
  /**
   * `card-bound-failed` only: 这是第几次取卡尝试（1 = 第一次失败、2 = 重试后仍失败）。
   * 只重试 parse 这一类桶；不带这个字段的旧行 = 唯一一次尝试。
   */
  attempt?: number;
  /**
   * `section-read` only: where the session key came from — the host's agent
   * context, the last completed bind, or nothing at all (section returned '').
   */
  sidSource?: 'context-agent' | 'none';
  /** `section-read` only: which agent field matched (agent.session.id / agent.id / …). */
  sidField?: string;
  /** Writer pid — two plugin instances would both write here; this tells them apart. */
  pid?: number;
  /**
   * A1：`section-read` miss only: WHY this session still has no card —
   * `binding` (still being resolved; the normal first-turn window),
   * `unassociated` (the user chose "don't associate"), `unconfigured` (no
   * identity available at all), `card-empty` (the agent has no injectable
   * segment), or `bind-failed:<reason>` (the fetch failed and will retry).
   *
   * Without it every miss is one indistinguishable `chars:0 reason:"no-card"`
   * line: production had 2536 of them across 168 sessions, and telling "user
   * declined" apart from "subagent never inherited an identity" required
   * joining a one-shot bind-probe row that long sessions lose.
   */
  holdReason?: string;
  /** `section-read` miss only: how many sessions currently hold a card. */
  boundCount?: number;
  /** `section-read` miss only: first few bound session keys, to expose a key mismatch. */
  knownSessions?: string;
  /**
   * `section-read` only: which path put the card into this assembly.
   *
   * - `getter` — the section getter found a bound card when the host evaluated it.
   * - `assemble-hook` — the getter came up empty (the host assembles BEFORE
   *   `agent/pre-step` binds the identity, measured 209ms apart on 2026-11-22),
   *   so `system-prompt/assemble` patched the text in afterwards. It reappeared
   *   in this round after being retired by task-34: read both spellings as live,
   *   and `via=assemble-hook` as "the getter missed, the hook recovered it".
   */
  via?: 'getter' | 'assemble-hook';
  /** `bind-probe` only: how long the identity+card attempt took, in ms. */
  ms?: number;
  /** `card-inherited` only: the parent session this card came from. */
  parentSessionId?: string;
}

export interface InjectionLog {
  readonly path: string;
  record(event: InjectionLogEvent): void;
  /** True once a write failed; the log went silent instead of throwing. */
  failed(): boolean;
}

/**
 * `TDB_PERSONA_LOG` wins verbatim; otherwise `$TDB_DATA_DIR/logs/…`, defaulting
 * to D:/TDB/data — the same tree the supervisor and Core already write to, so
 * one `ls` shows the whole chain. Kept pure for tests.
 */
export function resolveInjectionLogPath(env: Record<string, string | undefined> = process.env): string {
  const explicit = typeof env.TDB_PERSONA_LOG === 'string' ? env.TDB_PERSONA_LOG.trim() : '';
  if (explicit !== '') return explicit;
  const rawDir = typeof env.TDB_DATA_DIR === 'string' && env.TDB_DATA_DIR.trim() !== ''
    ? env.TDB_DATA_DIR.trim()
    : join('D:', 'TDB', 'data');
  return join(rawDir, 'logs', 'persona-injection.jsonl');
}

export interface CreateInjectionLogOptions {
  path?: string;
  sink?: DebugLogSink;
  maxBytes?: number;
  env?: Record<string, string | undefined>;
  /** Called once, the first time a write fails. */
  onError?: (error: unknown) => void;
}

export function createInjectionLog(options: CreateInjectionLogOptions = {}): InjectionLog {
  const path = options.path ?? resolveInjectionLogPath(options.env);
  const sink = options.sink ?? createFileSink(path);
  const maxBytes = options.maxBytes ?? INJECTION_LOG_MAX_BYTES;
  let failed = false;

  const record = (event: InjectionLogEvent): void => {
    if (failed) return;
    try {
      const line = JSON.stringify({ ts: new Date().toISOString(), pid: process.pid, ...event }) + '\n';
      if (sink.size() + line.length > maxBytes) sink.rotate();
      sink.append(line);
    } catch (error) {
      failed = true;
      options.onError?.(error);
    }
  };

  return { path, record, failed: () => failed };
}

/** No-op used where the log is not wired (tests, or a host without a data dir). */
export const NOOP_INJECTION_LOG: InjectionLog = {
  path: '',
  record: () => {},
  failed: () => false,
};

/**
 * Defensive wrapper for call sites on the turn path: `createInjectionLog` already
 * catches, but a test double or a future sink must not be able to break injection
 * by throwing. Everything here is fail-open by contract.
 */
export function recordInjection(log: InjectionLog | undefined, event: InjectionLogEvent): void {
  try {
    log?.record(event);
  } catch {
    // 证据日志失败绝不能影响注入。
  }
}
