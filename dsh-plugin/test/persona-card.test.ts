import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

import {
  PERSONA_CARD_SECTION_NAME,
  PERSONA_IDENTITY_ORDER,
  PERSONA_PROMPT_SECTION_NAME,
  PERSONA_SECTION_MAX_CHARS,
  PERSONA_STABLE_SECTION_MAX_CHARS,
  PERSONA_TURN_MAX_CHARS,
  createPersonaCard,
  type PersonaCardFailure,
  type PersonaCardHandle,
  type PersonaCardRead,
  type PersonaCardSession,
  type PersonaCardSnapshot,
} from '../src/persona-card.js';
import type { InjectionLog, InjectionLogEvent } from '../src/injection-log.js';
import { createFakeContext } from './helpers/fake-ctx.js';

/**
 * task-32：人格卡按会话持有、绑定即取卡、无缓存、无「最近会话」兜底。
 *
 * 用户原话：`User said (m06421): 「改吧，还有就是每次选择agent绑定后应该是覆盖卡，一个会话不一定只有一个卡」`
 * 与 `User said (m06442): 「绑定取卡时都调接口读，不要有缓存」`；追加约束
 * `User said (m06501): 「也有可能多个会话同时用一个人设，各种场景都需要考虑」`。
 *
 * 会话键的宿主依据（lead 从 `D:/DSH/resources/app.asar` 解出）：
 * `@deepseek-ai/dsh-agent/lib/types/index.js:242-245` 的 `AgentRegistry.enter()`
 * 里 `agent.id !== agent.session.id` 直接 throw，且 section getter 拿到的是
 * `{ agent, scope: agent, signal }`，所以 `agent.id === sessionId`。
 */

/** 宿主给 section getter 的 context，形状与 assembleContextFor 一致。 */
const SESSION = (id: string) => ({ agent: { id, session: { id } }, scope: undefined, signal: undefined });

/**
 * P7：注入面只剩 prompt 一段（Core 渲染的九节 MD）。这里把卡正文塞进 prompt，
 * 让早期用例继续按「getter 返回卡正文」写；没有 prompt 的卡 = 不注入人格。
 */
function snapshot(text: string, version = 1): PersonaCardSnapshot {
  return {
    version,
    hash: `h${String(version)}`,
    textHash: 'x'.repeat(64),
    text,
    chars: text.length,
    dirty: false,
    prompt: { text },
  };
}

/**
 * 旧 Core 形态（P1-2）：整卡 + identity/anchor 两段。
 *
 * P7 起插件只认 prompt 段，这里把 identity/anchor 拼成 prompt 正文，
 * 保持这些用例对「卡正文是什么」的断言不变（诊断字段照旧带上）。
 */
function segmented(
  identityText: string,
  anchorText: string,
  text = `整卡标题\n${identityText}\n${anchorText}`,
  version = 1,
): PersonaCardSnapshot {
  const promptText = [identityText, anchorText].filter((piece) => piece !== '').join('\n\n');
  return {
    ...snapshot(text, version),
    prompt: { text: promptText },
    identity: { text: identityText },
    anchor: { text: anchorText },
  };
}

/** 新 Core 形态（P6/P7）：整卡 + 一段 prompt（P7 九节 MD；self 只剩诊断）。 */
function selfCard(selfText: string, text = `整卡标题\n${selfText}`, version = 1): PersonaCardSnapshot {
  return { ...snapshot(text, version), prompt: { text: selfText }, self: { text: selfText } };
}

/** 与插件/Core 同算法，用来断言 section-read 的 hash 就是该段的 sha256。 */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 尾部 section 的 order（installSection 的第二个参数）。 */
const ANCHOR_ORDER = 10303;

function memoryLog(events: InjectionLogEvent[]): InjectionLog {
  return {
    path: '(test)',
    record: (event: InjectionLogEvent) => { events.push(event); },
    failed: () => false,
  };
}

interface Harness {
  handle: PersonaCardHandle;
  events: InjectionLogEvent[];
  /** A5（F1）：回给 Core 的失败行（failReason / failStatus / failDetail）。 */
  reports: Array<{ card?: unknown; failReason?: string; failStatus?: number; failDetail?: string; sessionId?: string }>;
  calls: Array<string | undefined>;
  fake: ReturnType<typeof createFakeContext>;
  /** P7：注入面只剩 prompt 一段，getter 就是它（没有 prompt 的卡返回空串）。 */
  getter: (context?: unknown) => string;
  self: (context?: unknown) => string;
}

function sectionTextOf(fake: ReturnType<typeof createFakeContext>, name: string): (context?: unknown) => string {
  const section = fake.sections.find((entry) => entry.name === name);
  if (section === undefined) throw new Error(`section ${name} not installed`);
  return section.text as (context?: unknown) => string;
}

function harness(read: (sessionId?: string) => Promise<PersonaCardRead>, extra: {
  resolveSession?: (context: unknown) => PersonaCardSession | undefined;
  timeoutMs?: number;
  log?: { debug?: (...args: unknown[]) => void; info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void };
  /** A4r3：轻量版本探针（缺省不提供 = 回落到卡龄判据，旧用例行为不变）。 */
  fetchCardMeta?: (sessionId?: string) => Promise<{ version: number; hash: string; chars: number } | undefined>;
} = {}): Harness {
  const events: InjectionLogEvent[] = [];
  const reports: Harness['reports'] = [];
  const calls: Array<string | undefined> = [];
  const fake = createFakeContext();
  const handle = createPersonaCard({
    enabled: true,
    fetchCard: async (sessionId?: string) => {
      calls.push(sessionId);
      return read(sessionId);
    },
    fetchTurn: async () => ({ text: '', openLoops: [] }),
    ...(extra.fetchCardMeta === undefined ? {} : { fetchCardMeta: extra.fetchCardMeta }),
    timeoutMs: extra.timeoutMs ?? 50,
    injectionLog: memoryLog(events),
    reportInjection: (payload) => { reports.push(payload); },
    log: extra.log,
    resolveSession: extra.resolveSession ?? ((context: unknown) => {
      const id = (context as { agent?: { id?: string } } | undefined)?.agent?.id ?? '';
      if (id === '') return undefined;
      return { sessionId: id, source: 'context-agent', field: 'agent.id' };
    }),
  });
  handle.installSection(fake.ctx, ANCHOR_ORDER);
  const self = sectionTextOf(fake, PERSONA_PROMPT_SECTION_NAME);
  return { handle, events, reports, calls, fake, getter: self, self };
}

describe('人格卡 · 按会话绑定（task-32）', () => {
  it('① 单会话单 agent：bind 后该会话拿到该卡', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('s1', 'team/user/agentA');
    expect(h.getter(SESSION('s1'))).toBe('卡A');
    expect(h.calls).toEqual(['s1']);
  });

  it('② 单会话切 agent：第二次 bind 覆盖，旧卡不再出现', async () => {
    let text = '卡A';
    const h = harness(async () => snapshot(text));
    await h.handle.bind('s1', 'team/user/agentA');
    expect(h.getter(SESSION('s1'))).toBe('卡A');
    text = '卡B';
    await h.handle.bind('s1', 'team/user/agentB');
    expect(h.getter(SESSION('s1'))).toBe('卡B');
    expect(h.calls).toEqual(['s1', 's1']);
    // 同一会话两次覆盖各记一行 card-bound，identity 可区分。
    const bounds = h.events.filter((e) => e.event === 'card-bound');
    expect(bounds.map((e) => e.identity)).toEqual(['team/user/agentA', 'team/user/agentB']);
  });

  it('③ 两会话同 agent：各自取卡，两份独立副本', async () => {
    const h = harness(async () => snapshot('同一个人设'));
    await h.handle.bind('a1', 'team/user/agentA');
    await h.handle.bind('a2', 'team/user/agentA');
    expect(h.getter(SESSION('a1'))).toBe('同一个人设');
    expect(h.getter(SESSION('a2'))).toBe('同一个人设');
    expect(h.calls).toEqual(['a1', 'a2']);
    expect(h.handle.boundSessions()).toBe(2);
    expect(h.handle.snapshot('a1')).not.toBe(h.handle.snapshot('a2'));
    // 覆盖其中一个不改变另一个。
    await h.handle.bind('a1', 'team/user/agentB');
    expect(h.getter(SESSION('a2'))).toBe('同一个人设');
  });

  it('④ 两会话不同 agent：各自只返回自己的卡，互不串', async () => {
    const h = harness(async (sessionId) => snapshot(sessionId === 'a1' ? '审墨' : '别的人设'));
    await h.handle.bind('a1', 'team/user/审墨');
    await h.handle.bind('a2', 'team/user/别的');
    expect(h.getter(SESSION('a1'))).toBe('审墨');
    expect(h.getter(SESSION('a2'))).toBe('别的人设');
  });

  it('⑤ 两会话同 agent，其一 rebind 到别的 agent：只有它变', async () => {
    let a1Text = '原卡';
    const h = harness(async (sessionId) => snapshot(sessionId === 'a1' ? a1Text : '原卡'));
    await h.handle.bind('a1', 'team/user/agentA');
    await h.handle.bind('a2', 'team/user/agentA');
    expect(h.getter(SESSION('a2'))).toBe('原卡');
    a1Text = '换后';
    await h.handle.bind('a1', 'team/user/agentB');
    expect(h.getter(SESSION('a1'))).toBe('换后');
    expect(h.getter(SESSION('a2'))).toBe('原卡');
  });

  it('⑥b 卡 TTL：超过 PERSONA_REFRESH_MS 才重取，失败保留旧卡（A4 Round7）', async () => {
    let text = '旧卡';
    let fail = false;
    const h = harness(async () => {
      if (fail) throw new Error('boom');
      return snapshot(text, 2);
    });
    await h.handle.bind('s1', 'team/user/agentA');
    expect(h.calls).toEqual(['s1']);
    // 未到期：不取卡，返回 false。
    expect(await h.handle.refreshIfStale('s1', 6 * 60 * 60 * 1000, Date.now())).toBe(false);
    expect(h.calls).toEqual(['s1']);
    // 到期：重取一次，段文本换成新卡。
    text = '新卡';
    expect(await h.handle.refreshIfStale('s1', 1000, Date.now() + 5000)).toBe(true);
    expect(h.calls).toEqual(['s1', 's1']);
    expect(h.getter(SESSION('s1'))).toBe('新卡');
    // 取卡失败：返回 false，旧卡继续服务（fail-open 不回退成空段）。
    fail = true;
    expect(await h.handle.refreshIfStale('s1', 1000, Date.now() + 10_000)).toBe(false);
    expect(h.getter(SESSION('s1'))).toBe('新卡');
  });
  it('⑥c 卡版本判据：Core 版本没变就不换卡（用久了不算理由，A4r3）', async () => {
    let text = '旧卡';
    let coreVersion = 7;
    const h = harness(
      async () => snapshot(text, 7),
      { fetchCardMeta: async () => ({ version: coreVersion, hash: 'h7', chars: 3 }) },
    );
    await h.handle.bind('s1', 'team/user/agentA');
    expect(h.getter(SESSION('s1'))).toBe('旧卡');
    // 卡龄早就过了 6h 的兜底线，但 Core 版本没动 → 不换卡、不重取。
    text = '不该进的新卡';
    expect(await h.handle.refreshIfStale('s1', 1000, Date.now() + 90 * 60 * 60 * 1000)).toBe(false);
    expect(h.calls).toEqual(['s1']);
    expect(h.getter(SESSION('s1'))).toBe('旧卡');
    // Core 版本变了 → 立刻换，哪怕卡龄只有 1ms。
    coreVersion = 8;
    text = 'Core 新卡';
    expect(await h.handle.refreshIfStale('s1', 6 * 60 * 60 * 1000, Date.now())).toBe(true);
    expect(h.calls).toEqual(['s1', 's1']);
    expect(h.getter(SESSION('s1'))).toBe('Core 新卡');
  });

  it('⑥d 探不到版本（探针抛错/返回 undefined）→ 回落到卡龄判据，不清卡（A4r3）', async () => {
    const h = harness(
      async () => snapshot('旧卡', 3),
      { fetchCardMeta: async () => { throw new Error('probe down'); } },
    );
    await h.handle.bind('s1', 'team/user/agentA');
    // 探针炸了但没到期：不换卡。
    expect(await h.handle.refreshIfStale('s1', 6 * 60 * 60 * 1000, Date.now())).toBe(false);
    expect(h.getter(SESSION('s1'))).toBe('旧卡');
    // 探针炸了且到期：按卡龄重取，旧路径照旧生效。
    expect(await h.handle.refreshIfStale('s1', 1000, Date.now() + 5000)).toBe(true);
    expect(h.calls).toEqual(['s1', 's1']);

    const h2 = harness(
      async () => snapshot('旧卡', 3),
      { fetchCardMeta: async () => undefined },
    );
    await h2.handle.bind('s1', 'team/user/agentA');
    expect(await h2.handle.refreshIfStale('s1', 1000, Date.now() + 5000)).toBe(true);
  });

  it('⑥ 会话恢复（进程内无绑定）：不读缓存，仍调 fetchCard 并覆盖', async () => {
    const h = harness(async () => snapshot('从 Core 现取'));
    expect(h.handle.boundSessions()).toBe(0);
    await h.handle.bind('restored', 'team/user/agentA');
    expect(h.calls).toEqual(['restored']);
    expect(h.getter(SESSION('restored'))).toBe('从 Core 现取');
    // 再绑一次也不走缓存：每次都打接口。
    await h.handle.bind('restored', 'team/user/agentA');
    expect(h.calls).toEqual(['restored', 'restored']);
  });

  it('⑦ bind 失败且该会话无旧卡：section 返回空串，不借别人的卡', async () => {
    const h = harness(async (sessionId) => {
      if (sessionId === 'a2') return { reason: 'timeout' } satisfies PersonaCardFailure;
      return snapshot('别的会话的卡');
    });
    await h.handle.bind('a1', 'team/user/agentA');
    await h.handle.bind('a2', 'team/user/agentA');
    expect(h.getter(SESSION('a2'))).toBe('');
    expect(h.getter(SESSION('a1'))).toBe('别的会话的卡');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ sessionId: 'a2', reason: 'timeout', chars: 0, identity: 'team/user/agentA' });
    expect(failed[0].keptVersion).toBeUndefined();
  });

  it('A4：parse 失败重试一次——抖一次不该丢掉整轮人格', async () => {
    // 生产实测同一会话连出 11 次 parse，全落在同一次投递上：Core 重启/半关 socket
    // 这类瞬时抖动，重试一次就回来了。只重试 parse（http_status/empty 重试同结果，
    // timeout 重试会让一回合等两倍超时）。
    let n = 0;
    const h = harness(async () => {
      n += 1;
      return n === 1 ? ({ reason: 'parse', detail: 'bad_json' } satisfies PersonaCardFailure) : segmented('身份段', '锚段');
    });
    await h.handle.bind('a1', 'team/user/agentA');
    // 卡到手了：重试救回了这一轮。旧 Core 没有 self 段，回退成「身份段 + 末尾锚」。
    expect(h.self(SESSION('a1'))).toBe('身份段\n\n锚段');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    // 第一次的原始失败串必须留痕，否则只会看到一条 card-bound，读不出「抖过一次」。
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ reason: 'parse', attempt: 1, rawReason: 'bad_json' });
  });

  it('A4：重试仍失败时记两行（attempt 1 与 2），不把两次尝试糊成一次', async () => {
    const h = harness(async () => ({ reason: 'parse', detail: 'response was not an envelope' } satisfies PersonaCardFailure));
    await h.handle.bind('a1', 'team/user/agentA');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    expect(failed.map((e) => e.attempt)).toEqual([1, 2]);
    expect(failed.every((e) => e.rawReason === 'response was not an envelope')).toBe(true);
    // 只重试一次：不能变成无限重试把一回合拖死。
    expect(h.calls.filter((s) => s === 'a1')).toHaveLength(2);
  });

  it('A1：no-card 的 section-read 必须带原因（还在绑 / 用户不关联 / 没身份 / 取卡失败）', async () => {
    // 生产实测：section-read chars=0 reason=no-card 共 2536 行、跨 168 个会话，
    // 但只凭这一行分不出「用户选了否」「子会话没继承身份」「取卡失败在重试」
    // 三种完全不同的局面——只能去 join 一条一次性 bind-probe，长会话里就丢了。
    const h = harness(async (sessionId) => (
      sessionId === 'failing' ? ({ reason: 'parse', detail: 'bad_json' } satisfies PersonaCardFailure) : segmented('身份段', '锚段')
    ));
    // 还没绑过：首次 assemble 的正常窗口。
    h.self(SESSION('fresh'));
    // 用户选了「不关联」。
    await h.handle.bind('declined', '', 'declined');
    h.self(SESSION('declined'));
    // 配置里根本没有身份。
    await h.handle.bind('unconfigured', '', 'unconfigured');
    h.self(SESSION('unconfigured'));
    // 取卡失败，下一轮还会重试。
    await h.handle.bind('failing', 'team/user/agentA');
    h.self(SESSION('failing'));

    const miss = (sid: string) => h.events
      .filter((e) => e.event === 'section-read' && e.sessionId === sid && e.reason === 'no-card')
      .map((e) => e.holdReason);

    expect(miss('fresh')).toEqual(['binding']);
    expect(miss('declined')).toEqual(['unassociated']);
    expect(miss('unconfigured')).toEqual(['unconfigured']);
    expect(miss('failing')).toEqual(['bind-failed:parse']);
  });

  it('A1：拿到卡之后旧理由作废——空段归因不能挂在已经有卡的会话上', async () => {
    // 先失败留下 bind-failed，再成功绑定：这时的 miss（若发生）只能是「还在绑」，
    // 不能带着上一轮的失败原因误导排障。
    let fail = true;
    const h = harness(async () => (fail ? ({ reason: 'timeout' } satisfies PersonaCardFailure) : segmented('身份段', '锚段')));
    await h.handle.bind('a1', 'team/user/agentA');
    h.self(SESSION('a1'));
    fail = false;
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.self(SESSION('a1'))).toBe('身份段\n\n锚段');
    // 卡已在手（回退拼出的 self 段非空），不该再有 no-card 行。
    h.self(SESSION('a1'));
    const misses = h.events.filter((e) => e.event === 'section-read' && e.sessionId === 'a1' && e.reason === 'no-card');
    expect(misses.map((e) => e.holdReason)).toEqual(['bind-failed:timeout']);
  });

  it('A5-F1：card-bound-failed 带原始失败串，parse 桶也能归因', async () => {
    // 生产实测：47 条 card-bound-failed 的 reason 全是 parse，四类桶看不出
    // 「Core 回的 JSON 坏了」与「请求没到」的区别；rawReason 是唯一留下的原始串。
    const h = harness(async (sessionId) => (
      sessionId === 'bad-json'
        ? ({ reason: 'parse', detail: 'bad_json' } satisfies PersonaCardFailure)
        : ({ reason: 'http_status', status: 500, detail: 'HTTP 500' } satisfies PersonaCardFailure)
    ));
    await h.handle.bind('bad-json', 'team/user/agentA');
    await h.handle.bind('http', 'team/user/agentA');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    // parse 现在会重试一次（A4），所以 bad-json 会话留下 attempt:1 与 attempt:2 两行；
    // http_status 不重试，只有一行。rawReason 两行都必须是原始串，不能退化成桶名。
    expect(failed.map((e) => (e as { rawReason?: string }).rawReason)).toEqual(['bad_json', 'bad_json', 'HTTP 500']);
    // Core 侧只收终态（重试成功/终判失败的那一次），中间那次不进 byRawReason。
    expect(h.reports.map((r) => r.failDetail)).toEqual(['bad_json', 'HTTP 500']);
  });

  it('A5-F1：取卡超时要带超时阈值，而不是一句无因的 timeout', async () => {
    const h = harness(async () => new Promise<never>(() => {}), { timeoutMs: 20 });
    await h.handle.bind('slow', 'team/user/agentA');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    expect(failed).toHaveLength(1);
    expect(String((failed[0] as { rawReason?: string }).rawReason)).toContain('timeout after 20ms');
  });

  it('⑧ bind 失败但有旧卡：保留旧卡，记 card-bound-failed + keptVersion', async () => {
    let broken = false;
    const h = harness(async () => (broken
      ? { reason: 'http_status', status: 503 } satisfies PersonaCardFailure
      : snapshot('旧卡', 3)));
    await h.handle.bind('a1', 'team/user/agentA');
    broken = true;
    await h.handle.bind('a1', 'team/user/agentB');
    expect(h.getter(SESSION('a1'))).toBe('旧卡');
    const failed = h.events.filter((e) => e.event === 'card-bound-failed');
    expect(failed).toHaveLength(1);
    // identity 是「这次尝试绑定的身份」，keptVersion 是「实际保留的那份」——两者不同才是失败留因的意义。
    expect(failed[0]).toMatchObject({ sessionId: 'a1', reason: 'http_status', keptVersion: 3, identity: 'team/user/agentB' });
    expect(h.handle.boundSessions()).toBe(1);
  });

  it('⑨「本次不关联」绑定：只清该会话的卡，记 card-cleared 而不是零字节 card-bound', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('a1', 'team/user/agentA');
    await h.handle.bind('a2', 'team/user/agentA');
    await h.handle.bind('a1', undefined);
    expect(h.getter(SESSION('a1'))).toBe('');
    expect(h.getter(SESSION('a2'))).toBe('卡A');
    // Round26：用户主动「不关联」是决定，不是取卡失败——旧实现记 card-bound chars 0，
    // 于是 stats 的 cardBoundEmpty 把主动退出算成注入故障。
    const cleared = h.events.filter((e) => e.event === 'card-cleared');
    expect(cleared.map((e) => e.sessionId)).toEqual(['a1']);
    expect(cleared[0]).toMatchObject({ chars: 0, reason: 'unassociated' });
    expect(h.events.filter((e) => e.event === 'card-bound' && e.chars === 0)).toHaveLength(0);
  });

  it('⑨c 清卡归因：用户拒绝与被清空身份分开记（r26d-a1）', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('declined1', undefined, 'declined');
    await h.handle.bind('unconf1', undefined, 'unconfigured');
    // 旧实现把 null（用户选否）与 undefined（没装配身份）塌成同一个事件，
    // 面板于是把「配置缺口」说成「用户主动不关联」。
    const cleared = h.events.filter((e) => e.event === 'card-cleared');
    expect(cleared.map((e) => [e.sessionId, e.reason, e.source])).toEqual([
      ['declined1', 'unassociated', 'declined'],
      ['unconf1', 'unconfigured', 'unconfigured'],
    ]);
  });

  it('⑨d 刷新路径不再凭空造清卡记录（r26e-a5；有牙的只有第 ① 条）', async () => {
    const h = harness(async () => snapshot('卡A'));
    // 生产 08:16:13Z 那一条没有 source 的 card-cleared 就是这条路径造出来的：
    // refresh 只传 identity、不传归因，alreadyUnbound 为假时落一行「不知道为什么」。
    // ① 有牙：没卡也没身份的会话被 refresh 时，什么都不该发生。删掉 refresh 里的早退
    //    （persona-card.ts 的 knownIdentity/cards 判空）这条立刻红——round26 复核实测
    //    旧写法在这里产出 ["card-cleared","never-bound","unassociated",null]。
    await h.handle.refresh('never-bound');
    expect(h.events.filter((e) => e.event === 'card-cleared')).toHaveLength(0);
    // ② 观测性断言（不是保护）：已按用户拒绝清卡的会话再 refresh，不会多出事件——
    //    这条在删掉早退后仍然绿（alreadyUnbound 为真），只用来固定「清卡是一次性的」。
    await h.handle.bind('declined2', undefined, 'declined');
    await h.handle.refresh('declined2');
    expect(h.events.filter((e) => e.event === 'card-cleared').map((e) => [e.sessionId, e.reason, e.source]))
      .toEqual([['declined2', 'unassociated', 'declined']]);
    // ③ 观测性断言：身份回来后旧归因不残留，再清一次由调用方重新给原因。
    await h.handle.bind('declined2', 'team/user/agentX');
    await h.handle.bind('declined2', undefined, 'unconfigured');
    expect(h.events.filter((e) => e.event === 'card-cleared' && e.sessionId === 'declined2').map((e) => [e.reason, e.source]))
      .toEqual([['unassociated', 'declined'], ['unconfigured', 'unconfigured']]);
  });

  it('⑨b 不关联会话被反复绑定：只记一行 card-cleared（旧实现每 pre-step 刷一行）', async () => {
    const h = harness(async () => snapshot('卡A'));
    // 没有卡的会话每个 pre-step 都会再 bind 一次；这里模拟 50 步。
    for (let i = 0; i < 50; i += 1) await h.handle.bind('a1', undefined);
    const cleared = h.events.filter((e) => e.event === 'card-cleared');
    expect(cleared).toHaveLength(1);
    expect(h.events.filter((e) => e.event === 'card-bound')).toHaveLength(0);
  });

  it('⑩ 并发 assemble：两个会话交替取文本，中途 rebind 不影响另一会话', async () => {
    const h = harness(async (sessionId) => snapshot(sessionId === 'a1' ? '会话一的卡' : '会话二的卡'));
    await h.handle.bind('a1', 'team/user/agentA');
    await h.handle.bind('a2', 'team/user/agentB');
    const even: string[] = [];
    const odd: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      even.push(h.getter(SESSION('a1')));
      if (i === 4) await h.handle.bind('a1', 'team/user/agentA');
      odd.push(h.getter(SESSION('a2')));
    }
    expect(even).toEqual(new Array(10).fill('会话一的卡'));
    expect(odd).toEqual(new Array(10).fill('会话二的卡'));
  });

  it('§ 没有会话键：section 返回空串，记 sidSource=none，无「最近绑定」兜底', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.getter()).toBe('');
    expect(h.getter({})).toBe('');
    expect(h.getter({ agent: {} })).toBe('');
    // 末尾锚段同样不兜底（两段各判各的会话键）。
    expect(h.self()).toBe('');
    // 空 context 不会退回去用已绑定的会话。
    expect(h.getter(SESSION('a1'))).toBe('卡A');
    const none = h.events.filter((e) => e.event === 'section-read' && e.sidSource === 'none');
    // P6 注入面只剩 self 一段走卡 getter，所以每个会话只记一行。
    expect(none.map((e) => e.section)).toEqual(['prompt']);
    expect(none.map((e) => e.chars)).toEqual([0]);
  });

  it('§ 宿主换 API（无 agent.id）只 warn 一次，不刷屏', async () => {
    const warn = vi.fn();
    const h = harness(async () => snapshot('卡A'), { log: { debug: () => {}, info: () => {}, warn } });
    h.getter({});
    h.getter({});
    h.getter({ agent: {} });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('got no session id from the host context');
  });

  it('§ section-read 带 sessionId + identity + section + sidSource=context-agent', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.getter(SESSION('a1'))).toBe('卡A');
    const read = h.events.find((e) => e.event === 'section-read');
    expect(read).toMatchObject({
      event: 'section-read',
      section: 'prompt',
      sessionId: 'a1',
      identity: 'team/user/agentA',
      version: 1,
      chars: 2,
      hash: sha256('卡A'),
      sidSource: 'context-agent',
      sidField: 'agent.id',
    });
  });

  it('§ fetchCard 真抛错：fail-open，归 http_status，日志不带错误本体', async () => {
    const warn = vi.fn();
    const fake = createFakeContext();
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => { throw new Error('boom token=secret'); },
      fetchTurn: async () => ({ text: '', openLoops: [] }),
      timeoutMs: 50,
      resolveSession: () => ({ sessionId: 'a1', source: 'context-agent', field: 'agent.id' }),
      log: { debug: () => {}, info: () => {}, warn },
    });
    handle.installSection(fake.ctx, 10303);
    await handle.bind('a1', 'team/user/agentA');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('persona card bind failed'),
      expect.objectContaining({ reason: 'http_status' }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    expect(handle.currentFor('a1')).toBe('');
  });

  it('§ 同会话并发 bind 折成一次取卡', async () => {
    let release: ((value: PersonaCardRead) => void) | undefined;
    const h = harness(() => new Promise<PersonaCardRead>((resolve) => { release = resolve; }));
    const first = h.handle.bind('a1', 'team/user/agentA');
    const second = h.handle.bind('a1', 'team/user/agentA');
    await Promise.resolve();
    expect(h.calls).toEqual(['a1']);
    release?.(snapshot('卡A'));
    await Promise.all([first, second]);
    expect(h.getter(SESSION('a1'))).toBe('卡A');
  });

  it('§ 通道 B：裁到 400 字符', async () => {
    const fake = createFakeContext();
    const long = '心境'.repeat(320);
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: long, openLoops: ['还要取证'] }),
      timeoutMs: 50,
    });
    handle.installSection(fake.ctx, 10303);
    const text = await handle.turnText('a1');
    expect(PERSONA_TURN_MAX_CHARS).toBe(400);
    expect(text).toHaveLength(400);
    expect(text).toBe(long.slice(0, 400));
  });

  it('§6：turn 文本为空时状态仍返回（text 与 state 解耦）', async () => {
    const fake = createFakeContext();
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: '', openLoops: [], state: { dynamicText: '现在：接线' } } as any),
      timeoutMs: 50,
    });
    handle.installSection(fake.ctx, 10303);
    const block = await handle.turnBlock('a1');
    expect(block.text).toBe('');
    expect(block.state?.dynamicText).toBe('现在：接线');
  });

  /**
   * 2026-11-27（用户 m01230「要每轮实时」）：第四、五段不再住在冻结卡里，
   * 由 Core 每轮现渲染、插件逐段透传并各自封顶。
   */
  it('§ 每轮实时：sections 逐段透传，且各段独立封顶', async () => {
    const fake = createFakeContext();
    const character = `## 【我的性格】\n- 严谨（认死理）：0.61`;
    const emotion = `## 【我当前的情绪】\n- 此刻：踏实（强度 0.25）`;
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: '', openLoops: [], sections: { behavior: character, emotion } }),
      timeoutMs: 50,
    });
    handle.installSection(fake.ctx, 10303);
    const block = await handle.turnBlock('a1');
    expect(block.sections).toEqual({ behavior: character, emotion });

    const long = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({
        text: '',
        openLoops: [],
        sections: { behavior: '性'.repeat(PERSONA_SECTION_MAX_CHARS + 200), emotion: '' },
      }),
      timeoutMs: 50,
    });
    long.installSection(fake.ctx, 10303);
    const clamped = await long.turnBlock('a1');
    expect(PERSONA_SECTION_MAX_CHARS).toBe(1000);
    // 单行超预算：整行塞不下，退回硬切——绝不返回空串。
    expect(clamped.sections?.behavior).toHaveLength(PERSONA_SECTION_MAX_CHARS);
    expect(clamped.sections?.emotion).toBe('');
  });

  it('§ 每轮实时：超预算按整行收口，不切半句', async () => {
    const fake = createFakeContext();
    const line = (i: number): string => `- 第${i}条：这是一条足够长的读数行，用来把预算撑爆；`;
    const character = ['## 【我的性格】', ...Array.from({ length: 60 }, (_, i) => line(i))].join('\n');
    expect(character.length).toBeGreaterThan(PERSONA_SECTION_MAX_CHARS);
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: '', openLoops: [], sections: { behavior: character, emotion: '' } }),
      timeoutMs: 50,
    });
    handle.installSection(fake.ctx, 10303);
    const block = await handle.turnBlock('a1');
    const got = block.sections?.behavior ?? '';
    expect(got.length).toBeLessThanOrEqual(PERSONA_SECTION_MAX_CHARS);
    // 收口落在整行边界：最后一行必须与原文某一行逐字相同，且是完整的那一行。
    const kept = got.split('\n');
    expect(character.split('\n').slice(0, kept.length)).toEqual(kept);
    expect(kept[kept.length - 1].endsWith('；')).toBe(true);
  });

  it('§ 每轮实时：两段都空时不给 sections（调用方按旧路径走）', async () => {
    const fake = createFakeContext();
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: '', openLoops: [], sections: { behavior: '', emotion: '  ' } }),
      timeoutMs: 50,
    });
    handle.installSection(fake.ctx, 10303);
    const block = await handle.turnBlock('a1');
    expect(block.sections).toBeUndefined();
  });

  it('§ 前缀保留性格/情绪两节（用户 m01598：系统提示词和每轮都要给）', async () => {
    const prompt = [
      '## 【关于我】',
      '我叫阿枢。',
      '## 【我的性格】',
      '- 严谨（认死理）：0.61',
      '## 【说话习惯】',
      '- 短句。',
      '## 【我当前的情绪】',
      '- 此刻：踏实（强度 0.25）',
      '## 【最后自检】',
      '像一个真人随手打的。',
    ].join('\n');
    const h = harness(async () => snapshot(prompt));
    await h.handle.bind('a1', 'team/user/agentA');
    const injected = h.self(SESSION('a1'));
    // 前缀逐字保留整张卡，含这两节——每轮尾巴另有实时读数，两处并存是设计要求。
    expect(injected).toContain('## 【我的性格】');
    expect(injected).toContain('## 【我当前的情绪】');
    expect(injected).toBe(prompt);
  });
});

/**
 * P7：人格卡注入面只剩一段。
 *
 * - `tdb-agemem:persona-prompt`：Core 渲染的九节 MD（身份/样子/性格/说话习惯/
 *   绝对禁止/情绪/生活/记忆/自检），插件再拼【关于对面】【工具注入】两节，固定
 *   order 1。**没有回退**：Core 不回 prompt 段，就一个字节都不注入人格。
 * - 旧的 persona-self / format-contract / answer-guidance / head-pack 四段全部
 *   退场；契约那两句（不写 Markdown、不用「首先其次」）已进 Core【绝对禁止】。
 */
const SELF_TEXT = '我是大肥鱼。蓝色的长卷发，发尾渐成浅海蓝。\n\n我说话会把话放软一点，多给一条别的路。';

describe('人格卡 · 单段注入（P7）', () => {
  it('① Core 回的 prompt 段原样进唯一段', async () => {
    const h = harness(async () => snapshot('整卡正文'));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.self(SESSION('a1'))).toBe('整卡正文');
    const reads = h.events.filter((e) => e.event === 'section-read' && e.sessionId === 'a1');
    // 注入面只剩一段走卡 getter，所以一个会话只该有一行 section-read。
    expect(reads.map((e) => e.section)).toEqual(['prompt']);
    expect(reads[0]).toMatchObject({ section: 'prompt', chars: 4, hash: sha256('整卡正文') });
  });

  it('② 只有 prompt 段进提示词，整卡标题与中段块都不进', async () => {
    const h = harness(async () => selfCard(SELF_TEXT));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.self(SESSION('a1'))).toBe(SELF_TEXT);
    expect(h.self(SESSION('a1'))).not.toContain('整卡标题');
    const reads = h.events.filter((e) => e.event === 'section-read' && e.sessionId === 'a1');
    expect(reads.map((e) => e.section)).toEqual(['prompt']);
    expect(reads[0]).toMatchObject({ hash: sha256(SELF_TEXT), chars: SELF_TEXT.length });
  });

  it('③ 没有 prompt 段就一个字节都不注入（不回退到身份段/整卡）', async () => {
    const legacy = harness(async () => ({ ...snapshot('整卡正文'), prompt: undefined }));
    const outcome = await legacy.handle.bind('a1', 'team/user/agentA');
    expect(legacy.self(SESSION('a1'))).toBe('');
    expect(outcome.ok).toBe(true);
    expect(legacy.handle.boundSessions()).toBe(0);
    expect(legacy.events.some((e) => e.event === 'card-empty')).toBe(true);
  });

  it('④ 两段都空 = 这个 agent 没卡：不绑定，getter 空串，记 no-card', async () => {
    const h = harness(async () => segmented('', '', ''));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.handle.boundSessions()).toBe(0);
    expect(h.self(SESSION('a1'))).toBe('');
    const reads = h.events.filter((e) => e.event === 'section-read' && e.sessionId === 'a1');
    expect(reads.map((e) => e.section)).toEqual(['prompt']);
    expect(reads[0]).toMatchObject({ chars: 0, reason: 'no-card' });
  });

  it('⑤ 心跳去重：同一会话反复取只留一行 section-read', async () => {
    const h = harness(async () => selfCard('自身段'));
    await h.handle.bind('a1', 'team/user/agentA');
    for (let i = 0; i < 5; i += 1) h.self(SESSION('a1'));
    const a1 = h.events.filter((e) => e.event === 'section-read' && e.sessionId === 'a1');
    expect(a1.map((e) => e.section)).toEqual(['prompt']);
    expect(a1.map((e) => e.chars)).toEqual([3]);
    expect(a1.map((e) => e.hash)).toEqual([sha256('自身段')]);
  });

  it('⑥ 段注册：只注册 persona-prompt 一段，固定 order 1', async () => {
    const h = harness(async () => snapshot('卡A'));
    const byName = (name: string) => h.fake.sections.find((entry) => entry.name === name);
    expect(PERSONA_IDENTITY_ORDER).toBe(1);
    expect(byName(PERSONA_PROMPT_SECTION_NAME)).toMatchObject({ order: 1, interpolate: false });
    // 单段：旧段名一律不再注册。
    expect(h.fake.sections.map((entry) => entry.name)).toEqual([PERSONA_PROMPT_SECTION_NAME]);
    expect(h.fake.sections.some((entry) => entry.name === PERSONA_CARD_SECTION_NAME)).toBe(false);
  });

  it('⑥b installSection 返回 disposer：摘掉这一段', async () => {
    const fake = createFakeContext();
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => snapshot('卡A'),
      fetchTurn: async () => ({ text: '', openLoops: [] }),
      timeoutMs: 50,
    });
    const dispose = handle.installSection(fake.ctx, ANCHOR_ORDER);
    expect(fake.sections.map((entry) => entry.name)).toEqual([PERSONA_PROMPT_SECTION_NAME]);
    dispose();
    expect(fake.sections).toHaveLength(0);
  });

  it('⑦ 取卡失败时把 failReason 回报 Core（stats 才看得到取卡失败）', async () => {
    const h = harness(async () => ({ reason: 'http_status', status: 503 }));
    const outcome = await h.handle.bind('a1', 'team/user/agentA');
    expect(outcome.ok).toBe(false);
    // 只带原因与会话键，不带卡正文；Core 侧据此写一行 phase=card 的失败行。
    expect(h.reports).toEqual([{ failReason: 'http_status', failStatus: 503, sessionId: 'a1' }]);
  });

  it('⑧ 回报 chars = self 段实际注入量，不是整卡长度', async () => {
    const h = harness(async () => selfCard('自身段'));
    await h.handle.bind('a1', 'team/user/agentA');
    // 会话键必须一起报：Core 的 /v3/soul/injection 只从请求头取身份三元组，
    // 少了它就会退回挂载三元组（桌面端为空），整条记账被 422 静默吞掉。
    expect(h.reports).toEqual([{ card: { version: 1, hash: 'x'.repeat(64), chars: 3 }, sessionId: 'a1' }]);
    expect(h.events.find((e) => e.event === 'card-bound')?.chars).toBe(3);
  });

  it('⑨ 段注册成功时只多一条 card-bound，无 install 失败', async () => {
    const fake = createFakeContext();
    const events: InjectionLogEvent[] = [];
    const reports: Array<{ card?: { chars: number }; failReason?: string; sessionId?: string }> = [];
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => selfCard('自身段'),
      fetchTurn: async () => ({ text: '', openLoops: [] }),
      timeoutMs: 50,
      injectionLog: memoryLog(events),
      reportInjection: (payload) => { reports.push(payload); },
    });
    handle.installSection(fake.ctx, ANCHOR_ORDER);
    await handle.bind('a1', 'team/user/agentA');
    expect(events.some((e) => e.event === 'section-install-failed')).toBe(false);
    expect(reports).toEqual([{ card: { version: 1, hash: 'x'.repeat(64), chars: 3 }, sessionId: 'a1' }]);
  });

  it('⑩ 段注册失败不冒充注入：改报 failReason，不记 card-bound', async () => {
    const fake = createFakeContext();
    const real = fake.ctx.systemPrompt.section.bind(fake.ctx.systemPrompt);
    fake.ctx.systemPrompt.section = ((options: Parameters<typeof real>[0]) => {
      if (options.name === PERSONA_PROMPT_SECTION_NAME) throw new Error('host refused');
      return real(options);
    }) as typeof fake.ctx.systemPrompt.section;
    const events: InjectionLogEvent[] = [];
    const reports: Array<{ card?: unknown; failReason?: string; sessionId?: string }> = [];
    const handle = createPersonaCard({
      enabled: true,
      fetchCard: async () => selfCard('自身段'),
      fetchTurn: async () => ({ text: '', openLoops: [] }),
      timeoutMs: 50,
      injectionLog: memoryLog(events),
      reportInjection: (payload) => { reports.push(payload); },
    });
    handle.installSection(fake.ctx, ANCHOR_ORDER);
    await handle.bind('a1', 'team/user/agentA');
    expect(events.some((e) => e.event === 'section-install-failed' && e.section === 'prompt')).toBe(true);
    expect(reports).toEqual([
      { failReason: 'section_install_failed' },
      { failReason: 'section_install_failed', sessionId: 'a1' },
    ]);
    // 人格字数按真实注册算：段没装进去，chars 就是 0。
    expect(events.find((e) => e.event === 'card-bound')?.chars).toBe(0);
  });

  it('⑪ 空卡：不记 card-bound，改报 failReason=empty', async () => {
    // 生产 3543 条 card-bound 里 3343 条 chars=0：Core 回空串时旧实现仍上报「绑定成功」，
    // stats 的 cardBound 因此把「什么都没进提示词」算成注入成功。
    const h = harness(async () => segmented('', '', ''));
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.reports).toEqual([{ failReason: 'empty', failDetail: 'no card', sessionId: 'a1' }]);
    expect(h.events.some((e) => e.event === 'card-empty')).toBe(true);
    expect(h.events.some((e) => e.event === 'card-bound')).toBe(false);
  });
});
/**
 * 绑定结果契约（m08038 的冷启动重试依赖它）。
 *
 * 生产证据：宿主重启后插件 `apply 01:59:55`、Core healthy 约 `02:00:2x`，
 * 对恢复中的会话 `card-bound-failed reason:"parse"` → 首次 assemble
 * `section-read reason=no-card`（`persona-injection.jsonl` 02:00:41.902）。
 * 修法不是让 getter 兜底，而是让调用方**能判**「这是上游没准备好，还是这个
 * agent 真没卡」，从而在首次 assemble 之前把这段时间等掉。所以 bind 必须回话。
 */
describe('人格卡 · 分支继承（同一段对话一个人设）', () => {
  it('父会话有卡时：子会话拿到逐字节相同的卡，且不再取一次', async () => {
    const h = harness(async () => snapshot('审墨的卡正文'));
    await h.handle.bind('parent', 'team/user/agtA');
    const before = h.calls.length;
    expect(h.handle.inheritFrom('parent', 'child')).toBe(true);
    expect(h.getter(SESSION('child'))).toBe('审墨的卡正文');
    expect(h.calls.length).toBe(before); // 零网络：没有第二次 fetchCard
    const inherited = h.events.filter((e) => e.event === 'card-inherited');
    expect(inherited).toHaveLength(1);
    expect(inherited[0]?.parentSessionId).toBe('parent');
    expect(inherited[0]?.chars).toBe(h.handle.currentFor('parent').length);
  });

  it('父会话没有卡时返回 false，调用方据此回落到「按父身份重取」', async () => {
    const h = harness(async () => snapshot('x'));
    expect(h.handle.inheritFrom('parent', 'child')).toBe(false);
    expect(h.getter(SESSION('child'))).toBe('');
    expect(h.events.filter((e) => e.event === 'card-inherited')).toHaveLength(0);
  });

  it('父子同一个会话键 / 空键：不复制，避免自指与空键污染', async () => {
    const h = harness(async () => snapshot('卡'));
    await h.handle.bind('s1', 'team/user/agtA');
    expect(h.handle.inheritFrom('s1', 's1')).toBe(false);
    expect(h.handle.inheritFrom('', 's1')).toBe(false);
    expect(h.handle.inheritFrom('s1', '')).toBe(false);
    expect(h.handle.boundSessions()).toBe(1);
  });

  it('分支继承之后再 bind 新卡：覆盖只影响子会话，父会话不变', async () => {
    let text = '审墨';
    const h = harness(async () => snapshot(text));
    await h.handle.bind('parent', 'team/user/agtA');
    h.handle.inheritFrom('parent', 'child');
    text = '小满';
    await h.handle.bind('child', 'team/user/agtB');
    expect(h.handle.currentFor('child')).toBe('小满');
    expect(h.handle.currentFor('parent')).toBe('审墨');
  });
});
describe('人格卡 · 绑定结果（重试的判据来源）', () => {
  it('上游失败回 ok:false + reason，且不覆盖该会话已有的卡', async () => {
    let failing = false;
    const h = harness(async () => (failing ? { reason: 'http_status', status: 503 } : snapshot('卡A')));
    expect(await h.handle.bind('s1', 'team/user/agentA')).toEqual({ ok: true });
    expect(h.getter(SESSION('s1'))).toBe('卡A');

    failing = true;
    expect(await h.handle.bind('s1', 'team/user/agentA')).toEqual({ ok: false, reason: 'http_status' });
    // 失败保留上一份：宁可让这个会话继续用旧卡，也不能把它清成无卡。
    expect(h.getter(SESSION('s1'))).toBe('卡A');
    expect(h.events.filter((e) => e.event === 'card-bound-failed')).toHaveLength(1);
  });

  it('这个 agent 本来没卡（empty）算成功，调用方不该重试', async () => {
    const h = harness(async () => undefined);
    expect(await h.handle.bind('s1', 'team/user/agentA')).toEqual({ ok: true });
    expect(h.getter(SESSION('s1'))).toBe('');
    // A4 Round13：空卡不再写 card-bound（那会把「什么都没注入」记成成功），改记 card-empty。
    expect(h.events.filter((e) => e.event === 'card-empty')).toHaveLength(1);
    expect(h.events.filter((e) => e.event === 'card-bound')).toHaveLength(0);
  });

  it('绑定到「不关联」也算成功（清卡不是故障）', async () => {
    const h = harness(async () => snapshot('卡A'));
    await h.handle.bind('s1', 'team/user/agentA');
    expect(await h.handle.bind('s1', undefined)).toEqual({ ok: true });
    expect(h.getter(SESSION('s1'))).toBe('');
  });

  it('A4（Round5）：usageProbe 用 4-gram 覆盖测「注入的人格原文有没有出现在回复里」', async () => {
    const h = harness(async () => segmented('身份：我宁可慢一点，也不交付没验证过的东西。\n说话直接，先给结论。', '底色：遇到分歧先核对证据。'));
    await h.handle.bind('s1', 'team/user/agentA');
    const hit = h.handle.usageProbe('s1', '先给结论：我宁可慢一点，也不交付没验证过的东西。遇到分歧先核对证据。');
    expect(hit.totalLines).toBeGreaterThan(0);
    expect(hit.matchedLines).toBeGreaterThan(0);
    expect(hit.overlapPct).toBeGreaterThan(0);
    const miss = h.handle.usageProbe('s1', '今天上海有雨，记得带伞。');
    expect(miss.matchedLines).toBe(0);
    expect(miss.overlapPct).toBe(0);
    // 没有卡的会话：不编造写照。
    expect(h.handle.usageProbe('unknown', '我宁可慢一点，也不交付没验证过的东西。')).toEqual({ matchedLines: 0, totalLines: 0, overlapPct: 0 });
  });
});

/**
 * W6：稳定段的插件侧兜底上限（`PERSONA_STABLE_SECTION_MAX_CHARS`）。
 *
 * 为什么要这一条：稳定段的裁剪职责在 Core（SOUL_PROMPT_MAX_CHARS=2400，按优先级整行裁），
 * 插件只是第二道闸——它只在「Core 没做预算 / 将来把预算调大」时才起作用。正常路径永不触发，
 * 所以没有这条用例，这个分支就是一行没人跑过的代码（dead-but-not-dead）。
 *
 * 两个口径：
 * 1. 上限必须 **>= Core 总预算**：要么在这里再切一刀（1000 那种），Core 算出来的优先级
 *    裁剪会被本地二次截断覆盖——红线可能整条消失。断言常量 >= 2400 就是钉这件事。
 * 2. 兜底也只整行裁：输出必须逐行等于原文前缀，最后一行是完整那一行（不切半句）。
 */
describe('人格卡 · 稳定段兜底上限（W6）', () => {
  it('① 常量不小于 Core 总预算：插件侧不许在 2400 之内做二次截断', () => {
    // Core 的 SOUL_PROMPT_MAX_CHARS = 2400（MemoryCore/src/core/soul/soul-prompt.ts）。
    // 这里只钉「不低于」，允许将来一起调大，但不许调小到把 Core 的裁剪盖掉。
    expect(PERSONA_STABLE_SECTION_MAX_CHARS).toBeGreaterThanOrEqual(2400);
    // 每轮 volatile 段的 1000 是另一件事，别混用：它比稳定段预算小，拿它切稳定段就是坑。
    expect(PERSONA_SECTION_MAX_CHARS).toBeLessThan(PERSONA_STABLE_SECTION_MAX_CHARS);
  });

  it('② 旧 Core 送来 3000+ 字稳定段：整行兜底到上限内，且只 warn 一次', async () => {
    const warn = vi.fn();
    const rows = Array.from({ length: 120 }, (_, i) => `- 第 ${String(i + 1)} 条：他把第 ${String(i + 1)} 件事记在本子上，睡前再看一眼。`);
    const prompt = ['## 【关于对面】', ...rows, '## 【最后自检】', '像一个真人随手打的。'].join('\n');
    expect(prompt.length).toBeGreaterThan(PERSONA_STABLE_SECTION_MAX_CHARS);

    const h = harness(async () => snapshot(prompt), { log: { debug: () => {}, info: () => {}, warn } });
    await h.handle.bind('a1', 'team/user/agentA');
    const injected = h.self(SESSION('a1'));

    expect(injected.length).toBeLessThanOrEqual(PERSONA_STABLE_SECTION_MAX_CHARS);
    // 整行边界：保留部分逐行等于原文前缀（不是 slice 出来的半句）。
    const kept = injected.split('\n');
    expect(prompt.split('\n').slice(0, kept.length)).toEqual(kept);
    expect(kept[kept.length - 1].endsWith('。')).toBe(true);
    // 只 warn 一次：getter 每次注入都会走一遍，不设闸就会刷屏。
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('PERSONA_STABLE_SECTION_MAX_CHARS');
  });

  it('③ 未超上限时逐字原样注入、不 warn（正常路径不受影响）', async () => {
    const warn = vi.fn();
    const prompt = '## 【你的身份】\n你是「小鲸」。';
    const h = harness(async () => snapshot(prompt), { log: { debug: () => {}, info: () => {}, warn } });
    await h.handle.bind('a1', 'team/user/agentA');
    expect(h.self(SESSION('a1'))).toBe(prompt);
    expect(warn).not.toHaveBeenCalled();
  });
});
