/**
 * 直接对真实的 groupByAttribute 测事件循环最长停顿（生产口径）。
 * 跑法：npx tsx scripts/probe-real-lag.ts --pool=600
 */
import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { groupByAttribute } from '../src/core/lifecycle/consolidation/grouping.js';
import type { MemoryRecord } from '../src/core/types.js';

function arg(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const poolSize = Number(arg('pool', '600'));
const raw = JSON.parse(readFileSync('D:/TDB/data/run/real-vec.json', 'utf8')) as Array<{ id: string; e: number[] }>;
const n = Math.min(poolSize, raw.length);
const vectors = new Map<string, Float32Array>();
const memories: MemoryRecord[] = [];
for (let i = 0; i < n; i++) {
  vectors.set(raw[i].id, Float32Array.from(raw[i].e));
  memories.push({ id: raw[i].id, content: 'probe ' + i, type: 'event', sessionKey: 's', sessionId: 'sess', teamId: 't1', userId: 'u1', agentId: 'a1' } as unknown as MemoryRecord);
}
const hist = monitorEventLoopDelay({ resolution: 10 });
hist.enable();
const t0 = performance.now();
const groups = await groupByAttribute(memories, { enabled: true, minCount: 1, minSpanDays: 0, maxPerRun: 100000 } as never, { warn: () => {} }, { minCos: 0.82, vectors });
const ms = performance.now() - t0;
hist.disable();
console.log('pool=' + n + ' groups=' + groups.length + ' elapsed=' + Math.round(ms) + ' ms');
console.log('LAG p50=' + (hist.percentile(50) / 1e6).toFixed(1) + ' p99=' + (hist.percentile(99) / 1e6).toFixed(1) + ' MAX=' + (hist.max / 1e6).toFixed(1) + ' ms');
