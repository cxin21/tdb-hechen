/**
 * 神经元图谱的数据来源：buildGraph 的四个入参（posts / notes / concepts / content）
 * 必须能顶替模块级 sample，且在没传的时候与改动前完全等价。
 *
 * 这些用例锁的是「远端数据能不能真的喂进图和三个页签」这件事，
 * 所以除了纯函数断言，还有两条源码断言（App.jsx 的回落三元式、pages.jsx 的缺省 prop）——
 * 它们不挂载整个 App，只钉住那行不肯被悄悄改掉的契约。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

// @ts-expect-error graph.js 无类型声明，allowJs 关闭时 TS 解析不到该模块（同 NeuronPage.tsx:21）
import { buildGraph, postMedia, stats } from '../graph.js';
// @ts-expect-error works.js 无类型声明，allowJs 关闭时 TS 解析不到该模块
import { computeMonthPosts, posts as samplePosts, monthPosts } from '../works.js';
// @ts-expect-error sample.js 无类型声明，allowJs 关闭时 TS 解析不到该模块
import { seedIdeas, seedDrafts, concepts as sampleConcepts, notes as sampleNotes } from '../data/sample.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const postIds = (g: any) => g.nodes.filter((n: any) => n.kind === 'post').map((n: any) => n.id.replace(/^post:/, ''));
const titles = (g: any) => g.nodes.map((n: any) => n.title);

describe('buildGraph 的数据来源可被入参覆盖', () => {
  const remotePosts = [
    { id: 'r1', title: '远端原子记忆甲', date: '2026-01-05', views: 3, saves: 1, follows: 0 },
    { id: 'r2', title: '远端原子记忆乙', date: '2026-01-06', views: 7, saves: 2, follows: 0 },
  ];
  // 节点正文只认 content 里的 body（graph.js:82 用的是 c?.body），
  // 这里顺带带上人物词：建人物节点要求「至少 2 条内容命中该词」（graph.js:150）。
  const remoteContent = [
    { id: 'r1', title: '远端原子记忆甲', body: '和远端人物聊了远端记忆。', tags: [], media: 'images' },
    { id: 'r2', title: '远端原子记忆乙', body: '远端人物又提到远端记忆。', tags: [], media: 'images' },
  ];
  const remoteNotes = [
    { id: 'n1', title: '远端场景记忆', path: '05-方法库 methods/远端/远端场景记忆.md', body: '正文' },
  ];
  const remoteConcepts = [['远端人物', ['远端人物', '远端记忆']]];

  it('传入 posts/notes/concepts 时，节点随入参变化，且不再有 sample 的节点标题', () => {
    const base = buildGraph({});
    const custom = buildGraph({ posts: remotePosts, notes: remoteNotes, concepts: remoteConcepts, content: remoteContent });

    expect(custom.nodes.length).toBeLessThan(base.nodes.length);
    expect(postIds(custom).sort()).toEqual(['r1', 'r2']);
    expect(custom.nodes.some((n: any) => n.id === 'note:n1')).toBe(true);

    // sample 的原子记忆标题一条都不该剩下
    const sampleTitles = samplePosts.map((p: any) => p.title);
    expect(sampleTitles.length).toBeGreaterThan(0);
    for (const t of sampleTitles) expect(titles(custom)).not.toContain(t);
    // sample 的人物节点也不该剩下（concepts 整体被替换）
    expect(custom.nodes.some((n: any) => n.id.startsWith('concept:'))).toBe(true);
    expect(custom.nodes.filter((n: any) => n.kind === 'concept').map((n: any) => n.title)).toEqual(['远端人物']);
  });

  it('不传任何新入参时，结果与改动前的 sample 图等价（快照数字为实测值）', () => {
    // 实测：sample 数据下 1 光球 + 4 目录 + 20 原子记忆 + 6 场景记忆（含子目录）+ 1 未点亮 + 4 标签 + 8 人物 = 46 节点 / 616 连线。
    const g = buildGraph({});
    expect(g.nodes.length).toBe(46);
    expect(g.links.length).toBe(616);
    expect(postIds(g).sort()).toEqual(samplePosts.map((p: any) => p.id).sort());

    // App 的真实形态（再叠上核心记忆 / 对话原文）—— 用户口径里的「32 条内容 / 783 条连接」
    const s = stats(buildGraph({ ideas: seedIdeas, drafts: seedDrafts }));
    expect(s.content).toBe(32);
    expect(s.links).toBe(783);
  });
});

describe('正文挂载：先按 id 命中，再按 title 回落', () => {
  it('postContent 带 id 时按 id 挂上，标题被改名也照样命中', () => {
    const g = buildGraph({
      posts: [{ id: 'p1', title: '新标题', date: '2026-01-01', views: 1, saves: 0 }],
      content: [{ id: 'p1', title: '旧标题', body: '正文-按id', tags: ['x'], media: 'images' }],
      notes: [],
      concepts: [],
    });
    const node = g.index.get('post:p1');
    expect(node.body).toBe('正文-按id');
    expect(node.tags).toEqual(['x']);
    expect(node.media).toBe('images');
  });

  it('postContent 没有 id（sample / toPostContent 的既有形状）时按 title 回落', () => {
    const g = buildGraph({
      posts: [{ id: 'p1', title: '同名标题', date: '2026-01-01', views: 1, saves: 0 }],
      content: [{ title: '同名标题', body: '正文-按标题', tags: [], media: 'video' }],
      notes: [],
      concepts: [],
    });
    const node = g.index.get('post:p1');
    expect(node.body).toBe('正文-按标题');
    expect(node.media).toBe('video');

    // 缺省调用（sample 路径）不受影响：postMedia 仍能拿到 sample 的正文
    expect(postMedia({ id: samplePosts[0].id })).toBeTruthy();
    expect(postMedia({ id: '不存在的 id' })).toBeNull();
  });
});

describe('computeMonthPosts', () => {
  it('空数组不抛，返回空数组', () => {
    expect(computeMonthPosts([])).toEqual([]);
    expect(computeMonthPosts(samplePosts.filter(() => false))).toEqual([]);
  });

  it('跨月数据只取最新那条所在的月份', () => {
    const list = [
      { id: 'a', title: 'a', date: '2025-12-31' },
      { id: 'b', title: 'b', date: '2026-02-01' },
      { id: 'c', title: 'c', date: '2026-02-20' },
      { id: 'd', title: 'd', date: '2026-01-15' },
    ];
    expect(computeMonthPosts(list).map((p: any) => p.id)).toEqual(['b', 'c']);
    // sample 的 monthPosts 仍由同一个函数产出，行为不变
    expect(monthPosts.map((p: any) => p.id)).toEqual(computeMonthPosts(samplePosts).map((p: any) => p.id));
  });
});

describe('远端为空时回落 sample（源码契约，不挂载 App）', () => {
  const app = read('../App.jsx');
  const pages = read('../pages.jsx');
  const works = read('../works.js');

  it('App 的每一类远端数据都有「有值才用，否则回落 sample」的守卫', () => {
    expect(app).toContain('remote?.posts?.length ? remote.posts : posts');
    expect(app).toContain('remote?.notes?.length ? remote.notes : sampleNotes');
    expect(app).toContain('remote?.concepts?.length ? remote.concepts : sampleConcepts');
    expect(app).toContain('remote?.postContent?.length ? remote.postContent : workContent');
    // 图是拿 remotePosts 建的，不是拿模块级 posts
    expect(app).toContain('buildGraph({ideas, drafts: slowDrafts, posts: remotePosts, notes: remoteNotes, concepts: remoteConcepts, content: remoteContent})');
    expect(app).toContain('computeMonthPosts(remotePosts)');
    // 三个页签都吃同一份 posts（逐页匹配，避免把快照卡那处 posts={showPosts} 也算进来）
    // 属性里有箭头函数（=> 含 >），所以用 [\s\S]*? 而不是 [^>]*。
    expect(app).toMatch(/<Library [\s\S]*?posts=\{showPosts\}/);
    expect(app).toMatch(/<Drafts [\s\S]*?posts=\{showPosts\}/);
    expect(app).toMatch(/<Ideas [\s\S]*?posts=\{showPosts\}/);
    expect((app.match(/posts=\{showPosts\}/g) || []).length).toBe(4);
  });

  it('回落后的 posts 一定非空：sample 本身非空，且 computeMonthPosts 不会因为空输入抛错', () => {
    expect(samplePosts.length).toBeGreaterThan(0);
    expect(computeMonthPosts(samplePosts).length).toBeGreaterThan(0);
    expect(works).toContain('export function computeMonthPosts');
    expect(works).toContain('export const monthPosts = computeMonthPosts(posts)');
  });

  it('三个页面组件的 posts prop 都有 sample 缺省值', () => {
    expect((pages.match(/posts: list = posts/g) || []).length).toBe(3);
  });
});
