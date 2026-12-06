/**
 * Count 数字滚动的最小契约：任何一帧都不许渲染负数。
 *
 * 背景：Analysis.jsx 的 Count 用 rAF 做缓动（value -> target）。rAF 回调的时间戳
 * 是「当前帧的起点」，可能早于调度那一刻的 performance.now()，于是
 * (now - t0) / 1000 会得到负的 p，缓动后 setV(target * (1 - (1-p)^3)) 直接渲染负数。
 * 实测（生产构建 + MOCK_SCALE=10）在整轮加载中抓到一帧
 * 「原子记忆 -59 / 累计召回 -295 / 累计采纳 -0 / 双向共振 -249」。
 *
 * 契约：进度 p 必须夹到 [0, 1]，且非有限目标值仍落 '—'（由 toMetric + fmtNum 保证）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const src = read('../Analysis.jsx');

describe('Count 滚动数字的进度下界', () => {
  it('进度必须同时夹上下界，不能只 Math.min(1, ...)', () => {
    const i = src.indexOf('const run = now =>');
    expect(i).toBeGreaterThan(-1);
    const line = src.slice(i, src.indexOf('\n', src.indexOf('raf = requestAnimationFrame(run);', i)));
    // 关键：Math.max(0, ...) 必须包住 Math.min(1, ...)
    expect(line).toContain('Math.max(0, Math.min(1,');
    // 反面：不允许出现「只夹上界」的旧写法
    expect(line).not.toMatch(/const p = Math\.min\(1, \(now - t0\)/);
  });

  it('缓动公式与目标值来源保持原样（只加夹取，不改动画曲线）', () => {
    expect(src).toContain('setV(target * (1 - Math.pow(1 - p, 3)))');
    expect(src).toContain('const target = toMetric(value);');
  });

  it('非有限目标值不挂单位（避免出现「—%」半截文本）', () => {
    expect(src).toContain('{fmtNum(v, decimals)}{target != null && suffix}');
  });
});
