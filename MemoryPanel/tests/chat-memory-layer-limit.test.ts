/**
 * t5：/chat-memory/layer 的 limit 上下限对齐内核 paginationSchema。
 *
 * 内核约束（MemoryCore/src/gateway/generated/schemas.ts:41-44）：
 *   paginationSchema = { limit: z.int().min(1).max(100).default(20) }
 * 本路由原先「>0 且 <=200 才采用，否则回落 50」——上限 200 与内核 100 不符，
 * 且超限静默回落 50，前端要 1200 只拿到 50 却无从知晓。
 *
 * 现行契约：
 *   - 超上限截断为 100（不是回落默认）
 *   - 非正数 / 非数字 / 非有限数 回落默认 50
 *   - 小数按 Math.floor 取整（z.int() 只接受整数）
 *   - 响应体每个分支都带 applied_limit = 真正生效的 limit
 *
 * 构造方式照抄 tests/chat-memory-archive.test.ts（fetch 已 mock，不触达真实网关）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { PanelDeps } from '../src/panel/panel-deps.js';
import { registerChatMemoryRoutes } from '../src/panel/http/routes/chat-memory.js';
import { FetchKernelHttpAdapter } from '../src/panel/kernel/adapters/fetch-kernel-http-adapter.js';

const CORE_BASE = 'http://core-test:2';
const BLOCK_ID = 'chat_memory-t1-agt-1';

interface InvokeEnvelope {
  code: number;
  message: string;
  request_id: string;
  data: unknown;
}

interface LayerEnvelope extends InvokeEnvelope {
  data: {
    layer: string;
    items: unknown[];
    total: number;
    limit: number;
    offset: number;
    applied_limit: number;
  };
}

function okEnvelope(data: unknown): InvokeEnvelope {
  return { code: 0, message: 'ok', request_id: 'test-req', data };
}

function makeDeps(): PanelDeps {
  const invoke = vi.fn(async (action: string): Promise<InvokeEnvelope> => {
    if (action === 'auth/verify') {
      return okEnvelope({ valid: true, user: { user_id: 'u1', user_type: 'member' } });
    }
    if (action === 'asset/get') {
      return okEnvelope({
        asset_id: BLOCK_ID,
        team_id: 't1',
        asset_type: 'chat_memory',
        name: 'mem',
        owner_user_id: 'u1',
        visibility: 'private',
        status: 'ready',
      });
    }
    if (action === 'team-member/get') {
      return okEnvelope({ team_id: 't1', user_id: 'u1' });
    }
    return okEnvelope(null);
  });
  return {
    config: {
      knowledge: { baseUrl: 'http://ks-test:1', authToken: 'ks-tok', timeoutMs: 1000 },
      metadataRemoteTimeoutMs: 1000,
    },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    instanceRegistry: {
      resolve: () => ({
        instance_id: 'inst-1',
        gateway_endpoint: CORE_BASE,
        api_key: 'core-key',
      }),
    },
    metaKernel: { invoke },
    kernelHttp: new FetchKernelHttpAdapter(),
    ingestProgressStore: { get: () => null },
  } as unknown as PanelDeps;
}

function buildApp(deps: PanelDeps): Hono {
  const app = new Hono();
  const api = new Hono();
  registerChatMemoryRoutes(api, deps);
  app.route('/api/v1', api);
  return app;
}

let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  vi.restoreAllMocks();
});

function mockKernelFetch(
  body: unknown = { code: 0, message: 'ok', data: {} },
): void {
  fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as typeof fetch);
}

async function callLayer(
  deps: PanelDeps,
  body: Record<string, unknown>,
): Promise<Response> {
  const app = buildApp(deps);
  return app.request('/api/v1/chat-memory/layer', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tdai-service-id': 'inst-1',
      'x-tdai-user-key': 'uk-1',
    },
    body: JSON.stringify(body),
  });
}

/** 最近一次内核调用的 URL + 请求体 */
function lastKernelCall(): { url: string; sent: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls.at(-1)! as [string, RequestInit];
  return { url, sent: JSON.parse(init.body as string) as Record<string, unknown> };
}

async function layerData(res: Response): Promise<LayerEnvelope['data']> {
  const body = (await res.json()) as LayerEnvelope;
  expect(body.code).toBe(0);
  return body.data;
}

// ── L1：上限截断 / 默认回落 / 小数取整 ─────────────────────────

describe('POST /chat-memory/layer — limit 对齐内核上限 100', () => {
  it('L1 limit=1200 截断为 100（不再静默回落 50），并透出 applied_limit', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { items: [], total: 0 } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L1', limit: 1200 });
    expect(res.status).toBe(200);

    const { url, sent } = lastKernelCall();
    expect(url).toBe(`${CORE_BASE}/v3/atomic/query`);
    expect(sent.limit).toBe(100);

    const data = await layerData(res);
    expect(data.limit).toBe(100);
    expect(data.applied_limit).toBe(100);
  });

  it('L1 不传 limit 回落默认 50，applied_limit=50', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { items: [], total: 0 } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L1' });

    expect(lastKernelCall().sent.limit).toBe(50);
    const data = await layerData(res);
    expect(data.applied_limit).toBe(50);
  });

  it('L1 limit=0 / 负数 / 非数字 一律回落 50（z.int().min(1) 不接受）', async () => {
    for (const raw of [0, -5, '80', null]) {
      const deps = makeDeps();
      mockKernelFetch({ code: 0, message: 'ok', data: { items: [], total: 0 } });
      const res = await callLayer(deps, {
        block_id: BLOCK_ID,
        layer: 'L1',
        limit: raw as unknown,
      });
      expect(lastKernelCall().sent.limit, `limit=${String(raw)}`).toBe(50);
      expect((await layerData(res)).applied_limit).toBe(50);
    }
  });

  it('L1 limit 小数按 Math.floor 取整（内核 z.int() 只收整数）', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { items: [], total: 0 } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L1', limit: 12.7 });

    expect(lastKernelCall().sent.limit).toBe(12);
    expect((await layerData(res)).applied_limit).toBe(12);
  });

  it('L1 limit=100 原样透传（边界值本身就是内核上限）', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { items: [], total: 0 } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L1', limit: 100 });

    expect(lastKernelCall().sent.limit).toBe(100);
    expect((await layerData(res)).applied_limit).toBe(100);
  });
});

// ── 其余分支也必须带 applied_limit（否则前端只能猜） ────────────

describe('POST /chat-memory/layer — 每个分支都透出 applied_limit', () => {
  it('L0 走 conversation/query，limit=999 截断为 100', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { messages: [], total: 0 } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L0', limit: 999 });

    const { url, sent } = lastKernelCall();
    expect(url).toBe(`${CORE_BASE}/v3/conversation/query`);
    expect(sent.limit).toBe(100);
    expect((await layerData(res)).applied_limit).toBe(100);
  });

  it('L2 列表（无 path）limit=999 截断为 100', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { entries: [] } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L2', limit: 999 });

    expect(lastKernelCall().url).toBe(`${CORE_BASE}/v3/scenario/ls`);
    expect((await layerData(res)).applied_limit).toBe(100);
  });

  it('L2 单篇（带 path）恒为 1 条，applied_limit=1', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { content: '# 主题' } });
    const res = await callLayer(deps, {
      block_id: BLOCK_ID,
      layer: 'L2',
      path: 'memory/wing/topic.md',
      limit: 999,
    });

    expect(lastKernelCall().url).toBe(`${CORE_BASE}/v3/scenario/read`);
    const data = await layerData(res);
    expect(data.limit).toBe(1);
    expect(data.applied_limit).toBe(1);
  });

  it('L3 走 core/read，applied_limit 为截断后的 limit', async () => {
    const deps = makeDeps();
    mockKernelFetch({ code: 0, message: 'ok', data: { content: 'core' } });
    const res = await callLayer(deps, { block_id: BLOCK_ID, layer: 'L3', limit: 999 });

    expect(lastKernelCall().url).toBe(`${CORE_BASE}/v3/core/read`);
    expect((await layerData(res)).applied_limit).toBe(100);
  });

  it('用户自建 asset（block_id 无法反解 team/agent）的空结果也带 applied_limit', async () => {
    const deps = makeDeps();
    mockKernelFetch();
    const res = await callLayer(deps, {
      block_id: 'user-asset-1',
      layer: 'L1',
      limit: 1200,
    });

    const data = await layerData(res);
    expect(data.items).toEqual([]);
    expect(data.applied_limit).toBe(100);
  });
});
