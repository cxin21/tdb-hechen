/**
 * Seam-level tests for the per-turn capability segment still alive (task-74
 * wiki).
 *
 * The rendering/fetch logic belongs to `src/wiki-segment.ts` (tested where it
 * lives). What is asserted here is only the contract `src/index.ts` relies on:
 * wire path, budget, ordering, and fail-open (a dead capability costs zero
 * characters, never a broken turn).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeConfig } from '../src/config.js';
import {
  resetSegmentsForTests,
  runVolatileSegments,
  volatileSegmentSpecs,
} from '../src/segments/index.js';
import { resetWikiSegmentForTests } from '../src/segments/wiki.js';

const config = (patch: Record<string, unknown> = {}) => normalizeConfig(patch).config;

function deps(patch: Record<string, unknown> = {}, v3?: unknown, query?: string) {
  const client = { v3: v3 ?? vi.fn(async () => ({ ok: false, status: 404 })) };
  const normalized = config(patch);
  // 2026-11-27（用户 m01874 单一身份）：段不再读 config.server.teamId，改问
  // SegmentDeps.identity——生产里它就是 index.ts 的 identityOf。这里按同一份
  // 配置造一个等价解析器，让断言仍只落在「走不走线、裁到几个字」上。
  const identity = (_sessionId?: string) => {
    const teamId = normalized.server.teamId.trim();
    if (teamId === '') return undefined;
    const userId = normalized.server.userId.trim();
    return { teamId, ...(userId !== '' ? { userId } : {}) };
  };
  return {
    client,
    config: normalized,
    log: { debug: vi.fn(), warn: vi.fn() },
    identity,
    ...(query !== undefined ? { query } : {}),
  } as any;
}

const TEAM = { server: { teamId: 'team-1', serviceId: 'svc-1' } };
const WIKI_ON = { ...TEAM, volatile: { enabled: true, wiki: { enabled: true } } };

beforeEach(() => {
  // Start from the shipped segments only, then drop the memoized handles so
  // each case's config and identity actually take effect.
  resetSegmentsForTests();
  resetWikiSegmentForTests();
});
afterEach(() => resetSegmentsForTests());

describe('capability segments: registration and order', () => {
  it('ships wiki inside the volatile seam only', () => {
    const specs = volatileSegmentSpecs();
    const wiki = specs.find((spec) => spec.name === 'wiki');
    expect(wiki?.order).toBe(50);
    // 2026-11-26（用户 m00510 五段式）：wiki 缺省开。原来关着的理由是
    //「/v3/wiki/search 在 8420 上从没应答过」，实测已被否定（带 body 三元组回
    // code 0 且有 results）。段本身仍然完全 fail-open。
    expect(wiki?.enabled?.(config())).toBe(true);
    // The per-segment ceiling the seam clamps against.
    expect(wiki?.cap).toBe(800);
  });
});

describe('wiki segment', () => {
  it('never touches the wire when the turn text is empty', async () => {
    const v3 = vi.fn(async () => ({ ok: true, status: 200, data: {} }));

    await runVolatileSegments(deps(WIKI_ON, v3, '   '), 1500);

    // Nothing else injects per turn any more, so the wire must stay untouched.
    expect(v3.mock.calls.map((call: unknown[]) => String(call[0]))).not.toContain('/v3/wiki/search');
  });

  it('fails open (zero characters) when the route is missing', async () => {
    const v3 = vi.fn(async () => ({ ok: false, status: 404, reason: 'HTTP 404' }));
    const log = { debug: vi.fn(), warn: vi.fn() };

    const result = await runVolatileSegments({ ...deps(WIKI_ON, v3, '采购订单 行号'), log }, 1500);

    expect(result.text).toBe('');
    // http_404 is not a normal answer (no_hits / empty_query are): the segment
    // says "failed" so an operator flipping wiki on against a 404 core sees it.
    expect(result.segments.find((row) => row.name === 'wiki')).toMatchObject({ status: 'failed', chars: 0 });
    expect(v3).toHaveBeenCalledWith('/v3/wiki/search', expect.anything(), expect.anything());
  });
});
