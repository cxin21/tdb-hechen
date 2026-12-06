/**
 * 实测 clusterByEmbedding 的时间片让出效果。
 *
 * 为什么需要它：2026-11-26 17:22:53→17:26:00 的一次 tick 里，单链聚类在主线程连续
 * 跑了 187 s，期间 /health 连续 23 次 000（supervisor 判 fake-dead）。
 *
 * 两个读数：
 *   - MAX_SLICE_MS：两次 await 之间最长的一整段同步代码（这才是 /health 排不上队的直接原因）；
 *   - monitorEventLoopDelay 的 max：事件循环整体停顿（含 GC）。
 *
 * 跑法：npx tsx scripts/probe-cluster-lag.ts --pool=300
 */
import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setImmediate as yieldNow } from 'node:timers/promises';

function arg(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const poolSize = Number(arg('pool', '300'));
const vectorsPath = arg('vectors', 'D:/TDB/data/run/real-vec.json');

interface CachedVec { id: string; e: number[] }
const raw = JSON.parse(readFileSync(vectorsPath, 'utf8')) as CachedVec[];
const dim = raw[0]?.e?.length ?? 0;
const n = Math.min(poolSize, raw.length);
const ids: string[] = [];
const vecs: Float32Array[] = [];
for (let i = 0; i < n; i++) { ids.push(raw[i].id); vecs.push(Float32Array.from(raw[i].e)); }
console.log('vectors: ' + raw.length + ' x ' + dim + ' | pool = ' + n);

// --- 复刻 clusterByEmbedding，但把「每段同步代码的时长」记下来 ---
const CLUSTER_YIELD_MS = 16;
const clusters: Array<{ members: number[]; vecs: Float32Array[] }> = [];
const norms = new Map<Float32Array, number>();
const normOf = (v: Float32Array): number => {
  const c = norms.get(v);
  if (c !== undefined) return c;
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const r = Number.isFinite(s) && s > 0 ? Math.sqrt(s) : 0;
  norms.set(v, r);
  return r;
};

let maxSliceMs = 0;
let sliceStart = performance.now();
let dots = 0;
const yieldIfDue = async (): Promise<void> => {
  const spent = performance.now() - sliceStart;
  if (spent >= CLUSTER_YIELD_MS) {
    if (spent > maxSliceMs) maxSliceMs = spent;
    await yieldNow();
    sliceStart = performance.now();
  }
};

const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();
const started = performance.now();
for (let idx = 0; idx < n; idx++) {
  await yieldIfDue();
  const v = vecs[idx];
  const nv = normOf(v);
  const hits: number[] = [];
  for (let i = 0; i < clusters.length; i++) {
    await yieldIfDue();
    const c = clusters[i];
    if (nv === 0) break;
    let matched = false;
    for (const cv of c.vecs) {
      const ncv = normOf(cv);
      if (ncv === 0) continue;
      let dot = 0;
      for (let k = 0; k < cv.length; k++) dot += cv[k] * v[k];
      dots++;
      if (dot / (ncv * nv) >= 0.82) { matched = true; break; }
    }
    if (matched) hits.push(i);
  }
  if (hits.length === 0) { clusters.push({ members: [idx], vecs: [v] }); continue; }
  const target = clusters[hits[0]];
  target.members.push(idx);
  target.vecs.push(v);
  for (const i of hits.slice(1).reverse()) {
    const c = clusters[i];
    target.members.push(...c.members);
    target.vecs.push(...c.vecs);
    clusters.splice(i, 1);
  }
  void ids[idx];
}
const elapsed = performance.now() - started;
histogram.disable();

console.log('elapsed = ' + Math.round(elapsed) + ' ms | clusters = ' + clusters.length + ' | dots = ' + dots);
console.log('MAX_SLICE_MS = ' + maxSliceMs.toFixed(1) + '  (target <= ~' + (CLUSTER_YIELD_MS + 8) + ')');
console.log('event-loop delay p50=' + (histogram.percentile(50) / 1e6).toFixed(1) +
  ' p99=' + (histogram.percentile(99) / 1e6).toFixed(1) +
  ' MAX=' + (histogram.max / 1e6).toFixed(1) + ' ms');
console.log('ns per dot = ' + Math.round((elapsed * 1e6) / Math.max(1, dots)));
