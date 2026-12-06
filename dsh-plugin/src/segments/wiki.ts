/**
 * `<team-wiki>` volatile segment (task-74 wiring).
 *
 * The search + rendering logic lives in `src/wiki-segment.ts` (owned by the
 * module that measured it); this file only adapts it to the volatile seam:
 * turn text in, characters out, zero characters on every failure.
 *
 * Default is now ON (`config.volatile.wiki.enabled = true`, 2026-11-26): the
 * core answers `/v3/wiki/search`, so the 404-per-turn reason for the old OFF
 * default no longer holds. Fail-open is total — one failed turn costs a debug
 * line, never the block.
 */
import { registerVolatileSegment, type SegmentDeps, type SegmentResult } from './registry.js';
import { createSegmentHealth } from '../segment-health.js';
import { registerVolatileWikiSegment, type WikiSegmentHandle } from '../wiki-segment.js';

let cached: { key: string; deps: SegmentDeps; handle: WikiSegmentHandle } | undefined;

/**
 * One handle per (config, deps) pair: the handle owns the breaker state
 * (task-98), which is worthless if it is rebuilt every turn.
 *
 * The key used to carry `config.server.teamId/userId`, which was wrong in two
 * ways after 2026-11-27: those fields are no longer the identity source (the
 * handle now reads `deps.identity` on every call), and keying on mount config
 * let two sessions share a handle whose identity was baked in. The deps
 * reference is compared directly instead, so a test's fresh deps never reuses
 * another one's closure.
 */
function handleFor(deps: SegmentDeps): WikiSegmentHandle {
  const key = JSON.stringify([deps.config.volatile.wiki]);
  if (cached !== undefined && cached.key === key && cached.deps === deps) return cached.handle;
  const handle = registerVolatileWikiSegment({
    call: (path, body, options) => deps.client.v3(path, body, options),
    // 身份必须跟会话走（2026-11-27 用户 m01874）：原来这里是
    // `() => ({ teamId: deps.config.server.teamId, ... })` —— 只认挂载配置，
    // 会话已经绑到 team-2k12lgb650 时它返回空串，wiki 搜的是「无租户」。
    // 现在统一走 SegmentDeps.identity（= index.ts 的 identityOf）。
    identity: () => {
      const live = deps.identity?.(deps.sessionId?.());
      const teamId = typeof live?.teamId === 'string' ? live.teamId.trim() : '';
      // 拿不到租户就明说「没有身份」，段会按 no_identity 跳过（而不是拿空串去搜）。
      if (teamId === '') return undefined;
      const userId = typeof live?.userId === 'string' ? live.userId.trim() : '';
      return { teamId, ...(userId !== '' ? { userId } : {}) };
    },
    config: deps.config.volatile.wiki,
    ...(deps.log !== undefined ? { logger: deps.log } : {}),
    // Breaker belongs to the handle, so it must live as long as the memoized
    // handle: rebuilding it every turn would reset the failure count to zero.
    health: createSegmentHealth({
      name: 'wiki',
      ...(deps.log !== undefined ? { logger: deps.log } : {}),
    }),
  });
  cached = { key, deps, handle };
  return handle;
}

/** Test hook: drop the memoized handle so a test's config/identity takes effect. */
export function resetWikiSegmentForTests(): void {
  cached = undefined;
}

registerVolatileSegment({
  name: 'wiki',
  // After the memory block, before knowledge (task-97 declares order 60).
  order: 50,
  cap: 800,
  enabled: (config) => config.volatile.enabled && config.volatile.wiki.enabled,
  fetch: async (deps): Promise<SegmentResult | null> => {
    const query = (deps.query ?? '').trim();
    if (query === '') return null;
    const wiki = handleFor(deps);
    const result = await wiki.retrieve(query, { maxChars: wiki.config.maxChars });
    // One diagnostic line per turn, same shape the module uses everywhere:
    // `wiki=on entries=3 chars=412 ms=37 fail=-`.
    deps.log?.debug?.('agemem: ' + wiki.describe(result));
    const text = result.text.trim();
    if (text === '') {
      const reason = result.diagnostic.reason;
      // `no_hits` / `empty_query` are normal answers, not capability failures:
      // they must not be reported as `failed` (different operator action).
      const normal = reason === undefined || reason === 'no_hits' || reason === 'empty_query';
      return { text: '', chars: 0, failed: result.diagnostic.ok !== true && !normal };
    }
    return {
      text,
      chars: text.length,
      truncated: result.diagnostic.deadlineHit === true,
    };
  },
});
