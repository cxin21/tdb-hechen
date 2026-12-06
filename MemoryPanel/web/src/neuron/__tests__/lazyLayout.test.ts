/**
 * 缺陷 A 的契约测试：加载期间不许跑全量力导向布局。
 *
 * 背景：forceLayout（graph.js:224）是 520 次迭代 × O(N²) 的同步双循环，
 * 10× 数据（L1 600 / L0 200 / persons 23，实测 1020 节点）单遍约 19s。
 * 改前每收到一个 chunk 就整图重算一次，整轮 250s+；改后三次改动各自可断言：
 *   a) shouldForceLayout —— 只有数据流结束（done）才为 true，五个中间阶段全为 false
 *   b) createChunkBuffer —— 同一窗口内的多片合并成一次 setRemote（少重建几次 graph）
 *   c) 源码契约 —— App.jsx 里 forceLayout 只在 layoutMode === 'force' 分支出现，且全文件只有这一处调用
 *   d) forceItersFor —— 终态那唯一一次力导向按节点数降迭代（小图仍取满 520，坐标逐位不变）
 * 终态完整性另有一条：done 之后 forceLayout(graph) 必须给每个节点都算出坐标
 * （radialLayout 也是全覆盖的，画布 NetworkCanvas:32 直接按 id 取坐标，缺键会抛 TypeError）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';

// @ts-expect-error App.jsx 无类型声明，allowJs 关闭时 TS 解析不到该模块
import { shouldForceLayout, createChunkBuffer, CHUNK_FLUSH_MS, forceItersFor, FORCE_FULL_ITERS, FORCE_ITER_BUDGET } from '../App.jsx';
// @ts-expect-error graph.js 无类型声明，allowJs 关闭时 TS 解析不到该模块
import { buildGraph, forceLayout, radialLayout } from '../graph.js';
// @ts-expect-error sample.js 无类型声明，allowJs 关闭时 TS 解析不到该模块
import { seedIdeas, seedDrafts } from '../data/sample.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const loadingStages = ['L3', 'L2', 'L1', 'L0', 'persons'];

describe('a) shouldForceLayout：只有数据流结束才算力导向', () => {
  it('五个中间阶段（含已到 team-assets 但流未结束）一律不跑', () => {
    for (const stage of loadingStages) {
      expect(shouldForceLayout({ stage, loaded: 300, total: 600, done: false, failed: false })).toBe(false);
    }
    // team-assets 阶段已经发片，但适配层还在收尾（done 未置位）——仍不算终态。
    expect(shouldForceLayout({ stage: 'team-assets', loaded: 2, total: 2, done: false })).toBe(false);
  });

  it('done 之后（成功 / 失败 / 空后端都算收尾）返回 true', () => {
    expect(shouldForceLayout({ stage: 'team-assets', loaded: 2, total: 2, done: true })).toBe(true);
    // 失败路径 App.jsx 直接置 done=true + failed=true，仍要给出完整坐标，否则画布缺键报错。
    expect(shouldForceLayout({ stage: null, loaded: 0, total: null, done: true, failed: true })).toBe(true);
  });

  it('空值 / 非对象入参不抛异常且不跑力导向', () => {
    expect(shouldForceLayout(null)).toBe(false);
    expect(shouldForceLayout(undefined)).toBe(false);
    expect(shouldForceLayout({})).toBe(false);
  });
});

describe('b) createChunkBuffer：同一窗口的多片合并成一次落盘', () => {
  it('默认窗口是 120ms', () => {
    expect(CHUNK_FLUSH_MS).toBe(120);
  });

  it('6 片在窗口内连发 → 只有 1 次 flush，且数据按 id 去重合并', () => {
    vi.useFakeTimers();
    try {
      const flushes: any[] = [];
      const buf = createChunkBuffer((p: any) => flushes.push(p));
      for (let i = 0; i < 6; i++) {
        buf.push({ posts: [{ id: 'p' + i, title: 't' + i }], concepts: [], notes: [] });
      }
      expect(flushes.length).toBe(0); // 窗口未到，一次都没落
      vi.advanceTimersByTime(CHUNK_FLUSH_MS);
      expect(flushes.length).toBe(1);
      // 合并后是累积快照：6 条 post 都在，不是最后一片覆盖前一片。
      expect(flushes[0].posts.map((p: any) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
      // 同一 id 重复到达不会重复计入（mergeChunk 的去重语义）。
      buf.push({ posts: [{ id: 'p0', title: 'again' }] });
      buf.flush();
      expect(flushes.length).toBe(2);
      expect(flushes[1].posts.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flush() 立即落盘（流结束时不必等窗口），cancel() 丢弃未落的分片', () => {
    vi.useFakeTimers();
    try {
      const flushes: any[] = [];
      const buf = createChunkBuffer((p: any) => flushes.push(p));
      buf.push({ notes: [{ id: 'n1' }] });
      buf.flush();
      expect(flushes.length).toBe(1);
      expect(flushes[0].notes.length).toBe(1);

      buf.push({ notes: [{ id: 'n2' }] });
      buf.cancel();
      vi.advanceTimersByTime(CHUNK_FLUSH_MS * 4);
      expect(flushes.length).toBe(1); // 卸载后不再 setState
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('c) 源码契约：forceLayout 只挂在终态分支上', () => {
  const app = read('../App.jsx');

  it('布局门控按 shouldForceLayout 二选一（radialLayout 占位 / forceLayout 终态）', () => {
    // 终态两道闸：数据流结束 + useDeferredValue 的 drafts 已追平（否则终态会连跑两遍力导向）。
    // 同一道闸改成在 useMemo 内部判定（加载期还要按 MAX_LAYOUT_NODES 切片，不能只算两个名字）。
    expect(app).toContain('const full = shouldForceLayout(loaded) && slowDrafts === drafts;');
    expect(app).toContain('const MAX_LAYOUT_NODES = 1200;');
    // 终态那次调用带上按节点数算出的迭代数；graph.js:241 读 graph.__iters（缺省 520）。
    expect(app).toContain('forceLayout({...graph, __iters: forceItersFor(graph.nodes.length)})');
  });

  it('App.jsx 全文只有 1 处 forceLayout( 调用 —— 不许在 onChunk 路径上再长出一处', () => {
    // 只数调用，不数 import 名：import {buildGraph, forceLayout, radialLayout, ...} 不含 "forceLayout("。
    const calls = app.match(/forceLayout\(/g) || [];
    expect(calls.length).toBe(1);
  });

  it('onChunk 走的是缓冲（chunks.push）而不是直接 setRemote', () => {
    expect(app).toContain('chunks.push(partial);');
    // 改回「onChunk 里直接 setRemote(prev => mergeChunk(prev, partial))」会让这条变红。
    expect(app).not.toMatch(/onChunk: partial => \{[\s\S]{0,200}setRemote\(prev => mergeChunk\(prev, partial\)\)/);
  });

  it('先跑 radialLayout 再跑 forceLayout，坐标与直接跑 forceLayout 完全一致（占位布局不留残差）', () => {
    const input = {
      ideas: seedIdeas,
      drafts: seedDrafts,
      posts: [{ id: 'r1', title: '甲', date: '2026-01-05', views: 1, saves: 0, follows: 0 }],
      notes: [{ id: 'n2', title: '场景乙', path: '05-方法库 methods/场景/场景乙.md', body: '正文' }],
      concepts: [['人物乙', ['人物乙']]],
      content: [{ id: 'r1', title: '甲', body: '人物乙提到记忆', tags: [], media: 'images' }],
    };
    // forceLayout（graph.js:224）每次调用都先重置全部 x/y/vx/vy 再做 520 轮迭代，
    // 所以加载期用 radialLayout 占位、终态再算一次，与「上来就算一次」结果逐点相同。
    const graphA = buildGraph(input);
    radialLayout(graphA);
    const afterRadial = forceLayout(graphA);
    const graphB = buildGraph(input);
    const direct = forceLayout(graphB);

    expect(Object.keys(afterRadial).sort()).toEqual(Object.keys(direct).sort());
    for (const id of Object.keys(direct)) {
      expect(afterRadial[id]).toEqual(direct[id]);
    }
  });

  it('forceLayout 是全文件唯一的力导向调用点，__iters 只在那一处传', () => {
    // graph.js 里 __iters 只被读一次（const ITERS = graph.__iters ?? 520），App.jsx 只写一次。
    const graphSrc = read('../graph.js');
    expect((graphSrc.match(/graph\.__iters/g) || []).length).toBe(1);
    expect(graphSrc).toContain('const ITERS = graph.__iters ?? 520;');
    expect((app.match(/__iters:/g) || []).length).toBe(1);
  });

  it('终态力导向算出的坐标覆盖全部节点；radialLayout 同样全覆盖', () => {
    const graph = buildGraph({
      ideas: seedIdeas,
      drafts: seedDrafts,
      posts: [{ id: 'r1', title: '甲', date: '2026-01-05', views: 1, saves: 0, follows: 0 }],
      notes: [{ id: 'n1', title: '场景甲', path: '05-方法库 methods/场景/场景甲.md', body: '正文' }],
      concepts: [['人物甲', ['人物甲']]],
      content: [{ id: 'r1', title: '甲', body: '人物甲提到记忆', tags: [], media: 'images' }],
    });
    const ids = graph.nodes.map((n: any) => n.id);
    const forced = forceLayout(graph);
    const radial = radialLayout(graph);
    expect(Object.keys(forced).length).toBe(ids.length);
    expect(Object.keys(radial).length).toBe(ids.length);
    for (const id of ids) {
      expect(Array.isArray(forced[id])).toBe(true);
      expect(Number.isFinite(forced[id][0])).toBe(true);
      expect(Number.isFinite(forced[id][1])).toBe(true);
      expect(Array.isArray(radial[id])).toBe(true);
    }
  });
});

describe('d) forceItersFor：终态力导向按节点数降迭代，小图保持逐位不变', () => {
  const smallGraph = () => buildGraph({
    ideas: seedIdeas,
    drafts: seedDrafts,
    posts: [{ id: 'r1', title: '甲', date: '2026-01-05', views: 1, saves: 0, follows: 0 }],
    notes: [{ id: 'n1', title: '场景甲', path: '05-方法库 methods/场景/场景甲.md', body: '正文' }],
    concepts: [['人物甲', ['人物甲']]],
    content: [{ id: 'r1', title: '甲', body: '人物甲提到记忆', tags: [], media: 'images' }],
  });

  it('小图（参考仓 52 节点 / 1× 数据 210 节点）仍取满 520 轮', () => {
    expect(FORCE_FULL_ITERS).toBe(520);
    expect(FORCE_ITER_BUDGET).toBe(300);
    expect(forceItersFor(52)).toBe(520);
    expect(forceItersFor(210)).toBe(520);
    // 预算上限本身、以及更小的图都不降。
    expect(forceItersFor(300)).toBe(520);
    expect(forceItersFor(1)).toBe(520);
    expect(forceItersFor(0)).toBe(520);
  });

  it('10× 数据（1020 节点）降到 200 轮以内的下限区间', () => {
    const it300 = forceItersFor(1020);
    expect(it300).toBeLessThan(200);
    expect(it300).toBeGreaterThanOrEqual(80);
    // 520 * 300 / 1020 ≈ 152.9 → 153。
    expect(it300).toBe(153);
    // 节点越多轮数越少，且永不低于下限 80。
    expect(forceItersFor(5000)).toBe(80);
    expect(forceItersFor(1e9)).toBe(80);
  });

  it('非数值入参退回满轮（不降迭代，不产生 NaN 轮数）', () => {
    expect(forceItersFor(NaN)).toBe(520);
    expect(forceItersFor(undefined as any)).toBe(520);
    expect(forceItersFor(null as any)).toBe(520);
    expect(forceItersFor('1020' as any)).toBe(520);
    expect(forceItersFor(Infinity)).toBe(520);
  });

  it('缺省兼容：forceLayout(graph) 与 forceLayout({...graph, __iters: 520}) 逐节点相等', () => {
    // graph.js:241 从 graph.__iters 读迭代数，缺省 520 ⇒ 不传 __iters 的老路径行为逐位不变
    // （galaxy / 既有布局调用方都不传）。
    const a = forceLayout(smallGraph());
    const b = forceLayout({...smallGraph(), __iters: FORCE_FULL_ITERS});
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    for (const id of Object.keys(a)) {
      expect(Math.abs(a[id][0] - b[id][0])).toBeLessThan(1e-9);
      expect(Math.abs(a[id][1] - b[id][1])).toBeLessThan(1e-9);
    }
  });

  it('降迭代后仍是有限坐标且全覆盖 —— 只是收敛更早，不是算不出来', () => {
    const graph = smallGraph();
    const ids = graph.nodes.map((n: any) => n.id);
    const few = forceLayout({...graph, __iters: 80});
    expect(Object.keys(few).length).toBe(ids.length);
    for (const id of ids) {
      expect(Array.isArray(few[id])).toBe(true);
      expect(Number.isFinite(few[id][0])).toBe(true);
      expect(Number.isFinite(few[id][1])).toBe(true);
    }
  });
});
