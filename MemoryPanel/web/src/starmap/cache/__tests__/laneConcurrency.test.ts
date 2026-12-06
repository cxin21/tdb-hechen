import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ResourceStore } from '../resources';

/**
 * 并发车道收口：星图读写缓存把 read 车道从 4 收到 2（设计 §4「并发 <= 2」口径）。
 *
 * 两段断言：
 *   1. 源码契约：apiCache.ts 的 starmapStore 显式声明 laneLimit read 2、soul 仍 1（不连带放宽串行）；
 *   2. 行为验证：ResourceStore 在 read 车道上限 2 时，第 3 个请求排队而不是直接起飞。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const cachePath = path.resolve(here, '..', 'apiCache.ts');
const source = fs
  .readFileSync(cachePath, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

function readLaneLimit(): { soul: number; read: number } {
  const m = /new ResourceStore\(\{[^}]*laneLimit:\s*\{\s*soul:\s*(\d+),\s*read:\s*(\d+)\s*\}/.exec(
    source,
  );
  expect(m, 'apiCache.ts 必须显式声明 laneLimit { soul, read }').not.toBeNull();
  return { soul: Number(m![1]), read: Number(m![2]) };
}

describe('apiCache 并发车道', () => {
  it('read 车道上限为 2', () => {
    expect(readLaneLimit().read, 'read 车道必须是 2').toBe(2);
  });

  it('soul 车道仍为 1（分层读串行，不随 read 一起放宽）', () => {
    expect(readLaneLimit().soul, 'soul 车道必须保持 1').toBe(1);
  });

  it('read 车道为 2 时第 3 个请求排队，收工后 active 归零', async () => {
    const store = new ResourceStore({ now: () => 0, laneLimit: { soul: 1, read: 2 } });
    const gates: Array<() => void> = [];
    const load = (key: string) =>
      store.load(key, () => new Promise<string>((resolve) => gates.push(() => resolve(key))), {
        ttl: 1_000,
        lane: 'read',
      });

    const pending = [load('a'), load('b'), load('c')];
    expect(store.snapshot().lanes.read.active, '同时在飞必须被压在 2').toBe(2);
    expect(store.snapshot().lanes.read.queued, '第 3 个请求必须排队').toBe(1);

    // 逐个放行：每放一个，排队中的下一个才会起飞并挂上自己的 gate。
    let guard = 0;
    while (gates.length > 0 && guard < 10) {
      guard += 1;
      gates.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await Promise.all(pending);
    expect(store.snapshot().lanes.read.active).toBe(0);
    expect(store.snapshot().lanes.read.queued).toBe(0);
  });
});
