import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply } from '../src/index.js';
import { callsTo, coreFixture, envelope } from './helpers/core-fixtures.js';
import { createFakeContext, runAssemble, runPreStep, type FakeContext } from './helpers/fake-ctx.js';
import { userMessage } from './helpers/messages.js';
import { PERSONA_PROMPT_SECTION_NAME } from '../src/persona-card.js';

/**
 * 2026-12-04 拍板（用户 m00125）："都改，不关联就是所有都不关联不注入"。
 *
 * 「本次不关联」此前只掐三条链（清卡 / 召回 / 写回）；技能目录与提示词尾段各有
 * 自己的开关（skill.enabled、prompt-pack 进程缓存），declined 会话照样注入。
 * 本文件钉住补上的三道闸：目录两腿（listSkills/listResources）、section getter
 * 的尾段（readFrozenTail）、assemble 补丁（repairAssembledCard）——判据统一走
 * isSessionDeclined（identityStore + isDeclinedBinding），与清卡/写回同口径。
 */

const tempDirs: string[] = [];
const LF = String.fromCharCode(10);

function tempOutbox(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'agemem-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'outbox.jsonl');
}

/** Test identity: the shipped defaults are empty on purpose (never the author's). */
const TEST_IDENTITY = { teamId: 'team-test', agentId: 'agt-test', userId: 'usr-test' };

interface IdentityRoute {
  path: string;
  handler: (req: unknown, res: unknown) => Promise<void>;
}

function installFetch(options?: Parameters<typeof coreFixture>[0]) {
  const fixture = coreFixture(options);
  vi.stubGlobal('fetch', vi.fn(fixture.fetchImpl));
  return fixture;
}

const applied: FakeContext[] = [];

async function startApp(
  config: Record<string, any> = {},
  options?: { services?: Record<string, unknown>; webServer?: { register: (route: unknown) => unknown } },
): Promise<FakeContext> {
  const fake = createFakeContext({ services: options?.services, webServer: options?.webServer });
  applied.push(fake);
  await apply(fake.ctx, {
    ...config,
    server: { ...TEST_IDENTITY, ...(config.server ?? {}) },
    writeback: { outboxPath: tempOutbox() },
  });
  return fake;
}

/** Drive the composer chip's POST /tdb-identity/choose the way the panel does. */
async function postChoose(routes: IdentityRoute[], body: Record<string, unknown>): Promise<{ status: number; body: string }> {
  const route = routes.find((candidate) => candidate.path.endsWith('/choose'));
  if (route === undefined) throw new Error('identity choose route was not registered');
  const req = new EventEmitter() as EventEmitter & { on: EventEmitter['on'] };
  queueMicrotask(() => {
    req.emit('data', Buffer.from(JSON.stringify(body)));
    req.emit('end');
  });
  let status = 0;
  let out = '';
  const res = {
    writeHead: (code: number) => {
      status = code;
    },
    end: (payload?: string) => {
      out = payload ?? '';
    },
  };
  await route.handler(req, res);
  return { status, body: out };
}

/**
 * Run one pre-step waterfall so the picker commits the staged chip choice into
 * the session store (bindNothing for declined, submit for a real pick).
 */
async function commitChoice(fake: FakeContext, sessionId: string, messages = [userMessage('pnpm 用什么?', 'u1')]): Promise<void> {
  const listener = fake.firstListener('agent/pre-step');
  if (listener === undefined) throw new Error('pre-step listener not installed');
  await runPreStep(listener, { agent: { session: { id: sessionId } }, turn: 1, step: 1 }, { kind: 'enter', messages });
}

afterEach(() => {
  vi.useRealTimers();
  for (const fake of applied.splice(0)) {
    fake.emit('dispose');
    fake.dispose();
  }
  vi.unstubAllGlobals();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('declined 会话零注入（2026-12-04 拍板）', () => {
  it('chip declined：技能目录 provider 两腿返回空，一次 /v3/skill/list 都不发', async () => {
    const fixture = installFetch();
    const routes: IdentityRoute[] = [];
    const fake = await startApp({ server: { userKey: 'uk-test' } }, {
      webServer: { register: (route: unknown) => void routes.push(route as IdentityRoute) },
    });
    expect(routes.some((route) => route.path.endsWith('/choose'))).toBe(true);

    const registered: Array<{ name: string; list: (options?: { signal?: AbortSignal }) => Promise<{ candidates: unknown[]; complete: boolean }> }> = [];
    const skillsService = {
      registerProvider: (create: (control: unknown) => { name: string; list: (options?: { signal?: AbortSignal }) => Promise<{ candidates: unknown[]; complete: boolean }> }) => {
        registered.push(create({ signal: undefined, invalidate: () => undefined }));
        return () => undefined;
      },
    };
    const agentWithSkills = (sid: string) => ({
      id: sid,
      session: { id: sid },
      ctx: { reflect: { get: (name: string) => (name === 'skills' ? skillsService : undefined) } },
    });

    // Chip 先 stage「本次不关联」，pre-step 把它 commit 成 declined 绑定。
    const chosen = await postChoose(routes, { sessionId: 's-cat', associate: false });
    expect(chosen.status).toBe(200);
    fake.emit('agent/created', { agent: agentWithSkills('s-cat') });
    expect(registered).toHaveLength(1);
    await commitChoice(fake, 's-cat');

    const provider = registered[0]!;
    const out = await provider.list();
    expect(out.candidates).toEqual([]);
    expect(out.complete).toBe(true);
    // provider.list() 一次摸底期间两条腿都短路：零 HTTP。
    // （commitChoice 的 waterfall 里 volatile 尾段刷新也会发 /v3/scenario/ls，
    // 那是团队级缓存的事，与目录无关——所以这里对 provider.list() 做 diff，
    // 而不是对整个测试进程断零。）
    const callsBefore = fixture.calls.length;
    await provider.list();
    expect(fixture.calls.slice(callsBefore).filter((call) => call.path.endsWith('/v3/skill/list') || call.path.endsWith('/v3/scenario/ls'))).toHaveLength(0);
  });

  it('负控：同一个 provider 在未 declined 的会话上照常拉技能清单', async () => {
    const fixture = installFetch();
    const registered: Array<{ name: string; list: (options?: { signal?: AbortSignal }) => Promise<{ candidates: unknown[]; complete: boolean }> }> = [];
    const skillsService = {
      registerProvider: (create: (control: unknown) => { name: string; list: (options?: { signal?: AbortSignal }) => Promise<{ candidates: unknown[]; complete: boolean }> }) => {
        registered.push(create({ signal: undefined, invalidate: () => undefined }));
        return () => undefined;
      },
    };
    const fake = await startApp();
    const agent = {
      id: 's-normal-cat',
      session: { id: 's-normal-cat' },
      ctx: { reflect: { get: (name: string) => (name === 'skills' ? skillsService : undefined) } },
    };
    fake.emit('agent/created', { agent });

    const provider = registered[0]!;
    const out = await provider.list();
    // 未 declined：两腿都真的跑（fixture 对 /v3/skill/list 的回答不参与断言，
    // 这里钉的是「没有 declined 就不短路」）。
    expect(callsTo(fixture.calls, '/v3/skill/list').length).toBeGreaterThanOrEqual(1);
    expect(out.complete).toBe(true);
  });

  it('chip declined：getter 与 assemble 补丁都不出尾段；未 declined 的会话照旧', async () => {
    installFetch();
    const routes: IdentityRoute[] = [];
    const fake = await startApp({ server: { userKey: 'uk-test' } }, {
      webServer: { register: (route: unknown) => void routes.push(route as IdentityRoute) },
    });
    // 尾段内容先落进 promptPack 缓存（mount 刷新，团队级），证明「有内容可注入」
    // 与「declined 拦住」是两件事。
    await vi.waitFor(() => expect(fake.sectionText()).toContain('## 长期记忆 · 场景索引（L2）'));

    expect((await postChoose(routes, { sessionId: 's-declined', associate: false })).status).toBe(200);
    const declinedAgent = { id: 's-declined', session: { id: 's-declined' } };
    await commitChoice(fake, 's-declined');

    const identitySection = fake.sections.find((candidate) => candidate.name === PERSONA_PROMPT_SECTION_NAME)!;
    // getter：declined 连尾段都不给（清卡 + readFrozenTail 闸）。
    expect((identitySection.text as (c?: unknown) => string)({ agent: declinedAgent })).toBe('');

    // assemble 补丁：declined 不补任何字节。
    const listener = fake.listeners.get('system-prompt/assemble')![0];
    const assembled = { sections: [{ name: PERSONA_PROMPT_SECTION_NAME, order: 1, interpolate: false, text: '' }] };
    const out = await runAssemble(listener, structuredClone(assembled), { agent: declinedAgent }) as typeof assembled;
    expect(out.sections[0].text).toBe('');

    // 负控：同一份 fixture，未 declined 的会话照常拿到团队级尾段。
    const normalAgent = { id: 's-normal-tail', session: { id: 's-normal-tail' } };
    expect((identitySection.text as (c?: unknown) => string)({ agent: normalAgent })).toContain('## 长期记忆 · 场景索引（L2）');
    const outNormal = await runAssemble(listener, structuredClone(assembled), { agent: normalAgent }) as typeof assembled;
    expect(outNormal.sections[0].text).toContain('## 长期记忆 · 场景索引（L2）');
  });

  it('declined 绑定确实落库（不是 chip 未 stage 的假阴性）', async () => {
    const fixture = installFetch({
      card: null,
    });
    const routes: IdentityRoute[] = [];
    const fake = await startApp({ server: { userKey: 'uk-test' } }, {
      webServer: { register: (route: unknown) => void routes.push(route as IdentityRoute) },
    });
    expect((await postChoose(routes, { sessionId: 's-proof', associate: false })).status).toBe(200);
    const declinedAgent = { id: 's-proof', session: { id: 's-proof' } };
    await commitChoice(fake, 's-proof');

    // declined 的记忆读面安静：getter 无卡、召回零请求（既有 skip 链 + 新闸同源）。
    await vi.waitFor(() => expect(fake.sectionText({ agent: declinedAgent })).toBe(''));
    expect(callsTo(fixture.calls, '/v3/recall').filter((call) => call.body.query !== 'warmup')).toHaveLength(0);
    // 判据行落库形态（session-identity.test.ts:457 同款）经由 commitChoice 验证：
    // 若 staged 没被 commit，getter 会拿到挂载三元组的卡并注入，上面的 === '' 会红。
  });

  it('接线守卫：三处消费点都过 isSessionDeclined，判据单一来源', () => {
    const src = readFileSync(path.join(process.cwd(), 'src', 'index.ts'), 'utf8');
    expect(src).toContain('const isSessionDeclined = (sessionId?: string): boolean');
    // 判据函数与 identityOf 同一数据源。
    expect(src).toContain('isDeclinedBinding(binding)');
    // 三个消费点：目录腿、尾段 getter、assemble 补丁。
    expect(src).toContain('isSessionDeclined(sid) ? [] : await catalogDeps.listSkills()');
    expect(src).toContain('if (isSessionDeclined(sessionId)) return \'\';');
    expect(src).toContain('if (isSessionDeclined(sid)) return assembled;');
    // LF/CRLF 混排护栏：本文件用 LF 断言，源文件是 LF。
    expect(src.split(LF).length).toBeGreaterThan(10);
  });
});
