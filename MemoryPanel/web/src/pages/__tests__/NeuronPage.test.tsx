// @vitest-environment jsdom
/**
 * pages/__tests__/NeuronPage.test.tsx — NeuronPage「身份解析 + 记忆块解析」的回归护栏。
 *
 * 被测行为分两层：
 *  1. 身份解析必须与星图壳同口径：teamId 取 URL 或 useTeams().activeTeamId；agentId 取 URL 或
 *     localStorage，但两者都不在 useAgents() 列表里时，自动落到「当前登录用户自己的 agent」
 *     （owner_user_id === auth.user_id），没有匹配才用 agents[0]；blockId 取 URL / localStorage，
 *     缺失时按 agentFixed → teamAssets → updated_at_ms 最新 解析。
 *  2. 解析纪律：无 teamId 零请求、有 blockId 零请求、有 teamId 最多 2 个请求、失败只告警一行不白屏、
 *     解析结果不写回 localStorage（写回权在星图壳）。
 *
 * 这里把 neuron/App 整块换成「记录 props 的空组件」，避免把 canvas / sigma 拉进测试；
 * chat-memory API、services 门面与 auth store 都打桩，测试不触网。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface AppProps {
  teamId?: string;
  agentId?: string;
  blockId?: string;
}

const AGENT_KEY = 'tdai-memory.starmap.agent';
const BLOCK_KEY = 'tdai-memory.starmap.block';

const h = vi.hoisted(() => ({
  appProps: [] as { teamId?: string; agentId?: string; blockId?: string }[],
  backend: { activeTeamId: null as string | null },
  agents: [] as { agent_id: string; owner_user_id?: string }[],
  agentsLoading: false,
  auth: null as null | undefined | { user_id?: string },
  agentFixed: vi.fn(),
  teamAssets: vi.fn(),
}));

// 注意：vi.mock 的路径相对本测试文件解析，所以是 ../../neuron/App（不是 ../neuron/App）。
vi.mock('../../neuron/App', () => ({
  default: (props: AppProps) => {
    h.appProps.push(props);
    return null;
  },
}));

// services 门面：只替换 NeuronPage 用到的两个 hook，activeTeamId 由用例驱动。
vi.mock('@/services', () => ({
  useTeams: () => ({
    teams: [],
    activeTeamId: h.backend.activeTeamId,
    activeTeam: null,
    loading: false,
  }),
  useAgents: () => ({ agents: h.agents, loading: h.agentsLoading }),
}));

// auth store：真实实现是 zustand，这里只要 selector({ auth }) 的返回形状对得上即可。
vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: { auth: unknown }) => unknown) => selector({ auth: h.auth }),
}));

vi.mock('@/lib/api/chat-memory', () => ({
  chatMemoryApi: { agentFixed: h.agentFixed, teamAssets: h.teamAssets },
}));

import { NeuronPage } from '../NeuronPage';

function lastProps(): AppProps | undefined {
  return h.appProps[h.appProps.length - 1];
}

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/neuron${search}`]}>
      <NeuronPage />
    </MemoryRouter>,
  );
}

async function waitBlockId(expected: string | undefined) {
  await waitFor(() => {
    expect(lastProps()?.blockId).toBe(expected);
  });
}

/** 等一轮宏任务，用来断言「不该发生的请求确实没发生」（waitFor 对 not.toHaveBeenCalled 会立刻通过）。 */
async function flush() {
  await new Promise((r) => setTimeout(r, 20));
}

const mkBlock = (id: string, updated_at_ms: number) => ({ id, updated_at_ms, title: id });

beforeEach(() => {
  h.appProps.length = 0;
  h.backend.activeTeamId = null;
  h.agents.length = 0;
  h.agentsLoading = false;
  h.auth = null;
  h.agentFixed.mockReset();
  h.teamAssets.mockReset();
  // NeuronPage 用 window.localStorage 读智能体/记忆块，jsdom 下每个用例先清空，避免串味
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('NeuronPage 记忆块解析', () => {
  // a) 已有 blockId：零请求，原样透传
  it('URL 已带 blockId 时不发任何请求，直接渲染该块', async () => {
    h.backend.activeTeamId = 't1';
    renderPage('?teamId=t1&agentId=a1&blockId=blk-url');

    await waitBlockId('blk-url');
    expect(lastProps()?.teamId).toBe('t1');
    expect(lastProps()?.agentId).toBe('a1');
    expect(h.agentFixed).not.toHaveBeenCalled();
    expect(h.teamAssets).not.toHaveBeenCalled();
  });

  // b) 无 blockId + 有 agentId：只查 agentFixed，取 updated_at_ms 最大的那个
  it('无 blockId 时查 agentFixed，并取 updated_at_ms 最大的块', async () => {
    h.agentFixed.mockResolvedValue({
      items: [mkBlock('blk-old', 1000), mkBlock('blk-new', 9000)],
      total: 2,
    });

    renderPage('?teamId=t1&agentId=a1');

    await waitBlockId('blk-new');
    expect(h.agentFixed).toHaveBeenCalledTimes(1);
    expect(h.agentFixed).toHaveBeenCalledWith('a1');
    // 固定资产命中就不再退团队资产
    expect(h.teamAssets).not.toHaveBeenCalled();
  });

  // c) agentFixed 返回空数组：回落 teamAssets
  it('agentFixed 返回空数组时回落 teamAssets', async () => {
    h.agentFixed.mockResolvedValue({ items: [], total: 0 });
    h.teamAssets.mockResolvedValue({ items: [mkBlock('blk-team', 42)], total: 1 });

    renderPage('?teamId=t1&agentId=a1');

    await waitBlockId('blk-team');
    expect(h.agentFixed).toHaveBeenCalledWith('a1');
    expect(h.teamAssets).toHaveBeenCalledTimes(1);
    expect(h.teamAssets).toHaveBeenCalledWith('t1');
  });

  // d) 接口抛错：只 warn 一行，回落 undefined，页面照常渲染
  it('接口抛错时不崩、不白屏，回落 undefined 并只告警一行', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.agentFixed.mockRejectedValue(new Error('boom'));

    const { container } = renderPage('?teamId=t1&agentId=a1');

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    });
    await waitBlockId(undefined);
    // 壳层容器仍在（没有白屏），且告警只打一行
    expect(container.querySelector('.neural-root')).not.toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain('[NeuronPage]');
    warnSpy.mockRestore();
  });

  // e) 连 teamId 都没有：无从解析，一个请求都不发
  it('无 teamId 时不发任何请求，blockId 保持 undefined', async () => {
    renderPage();

    await waitBlockId(undefined);
    expect(h.agentFixed).not.toHaveBeenCalled();
    expect(h.teamAssets).not.toHaveBeenCalled();
  });
});

describe('NeuronPage 身份解析（与星图壳同口径）', () => {
  // 无 URL 参数时：teamId 来自 useTeams().activeTeamId，agentId 自动落到「自己的 agent」
  it('无 URL 参数时用 activeTeamId，并只对当前用户自己的 agent 查固定资产', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push(
      { agent_id: 'a-other', owner_user_id: 'u-other' },
      { agent_id: 'a-me', owner_user_id: 'u-me' },
    );
    h.agentFixed.mockResolvedValue({ items: [mkBlock('blk-mine', 7)], total: 1 });

    renderPage();

    await waitBlockId('blk-mine');
    expect(lastProps()?.teamId).toBe('t1');
    expect(lastProps()?.agentId).toBe('a-me');
    expect(h.agentFixed).toHaveBeenCalledTimes(1);
    expect(h.agentFixed).toHaveBeenCalledWith('a-me');
    expect(h.agentFixed).not.toHaveBeenCalledWith('a-other');
    expect(h.teamAssets).not.toHaveBeenCalled();
  });

  // 列表里没有 owner 匹配：退回 agents[0]，不报错、不留空
  it('列表里没有自己的 agent 时退回 agents[0]', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push({ agent_id: 'a-other', owner_user_id: 'u-other' });
    h.agentFixed.mockResolvedValue({ items: [mkBlock('blk-first', 5)], total: 1 });

    renderPage();

    await waitBlockId('blk-first');
    expect(lastProps()?.agentId).toBe('a-other');
    expect(h.agentFixed).toHaveBeenCalledWith('a-other');
  });

  // URL 传来的 agentId 不在列表里（换团队/失效 id）：同样校正到自己的 agent
  it('URL 的 agentId 不在列表里时校正到自己的 agent', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push(
      { agent_id: 'a-other', owner_user_id: 'u-other' },
      { agent_id: 'a-me', owner_user_id: 'u-me' },
    );
    h.agentFixed.mockResolvedValue({ items: [mkBlock('blk-mine', 9)], total: 1 });

    renderPage('?agentId=a-ghost');

    await waitBlockId('blk-mine');
    expect(lastProps()?.agentId).toBe('a-me');
    expect(h.agentFixed).toHaveBeenCalledWith('a-me');
    expect(h.agentFixed).not.toHaveBeenCalledWith('a-ghost');
  });

  // 自动选中的 agent 也没有固定资产：回落 teamAssets（不重复打 agentFixed）
  it('自动选中的 agent 没有固定资产时回落 teamAssets', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push({ agent_id: 'a-me', owner_user_id: 'u-me' });
    h.agentFixed.mockResolvedValue({ items: [], total: 0 });
    h.teamAssets.mockResolvedValue({ items: [mkBlock('blk-team', 42)], total: 1 });

    renderPage();

    await waitBlockId('blk-team');
    expect(h.agentFixed).toHaveBeenCalledTimes(1);
    expect(h.agentFixed).toHaveBeenCalledWith('a-me');
    expect(h.teamAssets).toHaveBeenCalledTimes(1);
    expect(h.teamAssets).toHaveBeenCalledWith('t1');
  });

  // 失败路径同样只告警一行，壳层容器不丢
  it('无 URL 参数时 agentFixed 抛错也只告警一次且不白屏', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push({ agent_id: 'a-me', owner_user_id: 'u-me' });
    h.agentFixed.mockRejectedValue(new Error('boom'));

    const { container } = renderPage();

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    });
    await waitBlockId(undefined);
    expect(container.querySelector('.neural-root')).not.toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  // localStorage 只作「上次选择的记忆」：已有 blockId 时零请求
  it('localStorage 里已有上次选择的 blockId 时零请求', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push({ agent_id: 'a-me', owner_user_id: 'u-me' });
    window.localStorage.setItem(AGENT_KEY, 'a-me');
    window.localStorage.setItem(BLOCK_KEY, 'blk-last');

    renderPage();

    await waitBlockId('blk-last');
    await flush();
    expect(h.agentFixed).not.toHaveBeenCalled();
    expect(h.teamAssets).not.toHaveBeenCalled();
  });

  // 写回权仍在星图壳：解析出的 agentId / blockId 不能落回 localStorage
  it('解析结果不写回 localStorage（写回权在星图壳）', async () => {
    h.backend.activeTeamId = 't1';
    h.auth = { user_id: 'u-me' };
    h.agents.push({ agent_id: 'a-me', owner_user_id: 'u-me' });
    h.agentFixed.mockResolvedValue({ items: [mkBlock('blk-mine', 3)], total: 1 });

    renderPage();

    await waitBlockId('blk-mine');
    await flush();
    expect(window.localStorage.getItem(BLOCK_KEY)).toBeNull();
    expect(window.localStorage.getItem(AGENT_KEY)).toBeNull();
  });

  // 有 teamId 但 agent 列表为空：不调 agentFixed，直接走 teamAssets，不报错
  it('有 teamId 但 agent 列表为空时直接走 teamAssets，不报错', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.backend.activeTeamId = 't1';
    h.teamAssets.mockResolvedValue({ items: [mkBlock('blk-team', 1)], total: 1 });

    renderPage();

    await waitBlockId('blk-team');
    expect(h.agentFixed).not.toHaveBeenCalled();
    expect(h.teamAssets).toHaveBeenCalledTimes(1);
    expect(h.teamAssets).toHaveBeenCalledWith('t1');
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
