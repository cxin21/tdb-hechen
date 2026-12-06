import {describe, expect, it} from 'vitest';
import {JELLY_POINTS, dotScale} from '../bodyShape';
import type {JellyPoint} from '../bodyShape';

/**
 * 轮廓采样表契约（用户要求：「节点组成水母」——点的位置必须来自水母素材本身）。
 *
 * JELLY_POINTS 由 public/neural/media/jellyfish.jpg 的亮度轮廓离线采样得到：
 * u、v 是 .jelly 盒子（200×150）内的归一化位置，w 是亮度档。
 * 画布直接按这张表落点，所以表一旦坏了，水母就变成随机散点。
 */
describe('水母轮廓采样表', () => {
  it('点数够撑起整只水母，且足以覆盖上千节点时的密度', () => {
    expect(JELLY_POINTS.length).toBeGreaterThanOrEqual(1000);
  });

  it('坐标都在归一化范围内（u、v、w ∈ [0,1]，w 是该处原始亮度）', () => {
    for (const [u, v, w] of JELLY_POINTS as JellyPoint[]) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(w).toBeGreaterThan(0);
      expect(w).toBeLessThanOrEqual(1);
    }
    // 亮度要真的有层次：既有暗边也有接近全亮的伞盖亮核
    const ws = (JELLY_POINTS as JellyPoint[]).map(p => p[2]);
    expect(Math.min(...ws)).toBeLessThan(.3);
    expect(Math.max(...ws)).toBeGreaterThan(.9);
  });

  it('点的顺序被打散过：任意等间距子集都覆盖整只水母，而不是只取到某一段', () => {
    const pts = JELLY_POINTS as JellyPoint[];
    const stride = (n: number) => {
      const out: JellyPoint[] = [];
      for (let k = 0; k < n; k++) out.push(pts[Math.floor(k * pts.length / n)]);
      return out;
    };
    for (const n of [60, 300, 1200]) {
      const sub = stride(n);
      const vs = sub.map(p => p[1]);
      // 伞盖区与触须区都要有点，不能一头全空
      expect(vs.filter(v => v < .45).length).toBeGreaterThan(n * .2);
      expect(vs.filter(v => v > .55).length).toBeGreaterThan(n * .1);
    }
  });

  it('真的覆盖整只水母：横向跨过盒子中线、纵向从伞顶伸到触须末端', () => {
    const pts = JELLY_POINTS as JellyPoint[];
    const us = pts.map(p => p[0]), vs = pts.map(p => p[1]);
    expect(Math.min(...us)).toBeLessThan(.15);
    expect(Math.max(...us)).toBeGreaterThan(.85);
    expect(Math.min(...vs)).toBeLessThan(.25);
    expect(Math.max(...vs)).toBeGreaterThan(.7);
    // 伞盖在上、触须在下：上半部的点应当明显更多
    expect(vs.filter((v: number) => v < .5).length).toBeGreaterThan(vs.filter((v: number) => v >= .5).length);
  });

  it('点少时放大、点多时收缩，但始终在可用范围内', () => {
    expect(dotScale(5, 320)).toBeGreaterThan(1);
    expect(dotScale(320, 320)).toBeCloseTo(1, 5);
    expect(dotScale(5000, 320)).toBeLessThan(1);
    expect(dotScale(0, 320)).toBeLessThanOrEqual(2.6);
    expect(dotScale(1e9, 320)).toBeGreaterThanOrEqual(.55);
  });
});
