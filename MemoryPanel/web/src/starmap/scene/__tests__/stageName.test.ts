import { describe, expect, it } from 'vitest';
import { stageOf } from '../stage';

/* 锁死舞台三态的判定优先级（设计 §2.3 / R33 S3a）：三组输入 → 期望 class 名。
   反向约束同样重要——总览页若被判成 stage-star，全屏星场就会允许玻璃，D3 语义倒置。 */
describe('舞台三态：由既有值派生 stage-* class', () => {
  it('进云态优先：inCloud=true 时即使 focusKey 有值也仍是 stage-star', () => {
    expect(stageOf({ inCloud: true, focusKey: 'memory', selected: true })).toBe('stage-star');
    expect(stageOf({ inCloud: true, focusKey: null, selected: false })).toBe('stage-star');
  });

  it('未进云但已选中：focusKey 或 selected 有值 → stage-cloud', () => {
    expect(stageOf({ inCloud: false, focusKey: 'wiki', selected: false })).toBe('stage-cloud');
    expect(stageOf({ inCloud: false, focusKey: null, selected: true })).toBe('stage-cloud');
  });

  it('两者皆无 → stage-hub（总览态，零玻璃）', () => {
    expect(stageOf({ inCloud: false, focusKey: null, selected: false })).toBe('stage-hub');
  });

  it('三态取值集合固定为 hub/cloud/star，且只有 stage-star 允许玻璃', () => {
    const all = [
      stageOf({ inCloud: true, focusKey: null, selected: false }),
      stageOf({ inCloud: false, focusKey: 'code', selected: false }),
      stageOf({ inCloud: false, focusKey: null, selected: false }),
    ];
    expect(new Set(all)).toEqual(new Set(['stage-star', 'stage-cloud', 'stage-hub']));
    expect(all.filter((s) => s === 'stage-star')).toHaveLength(1);
  });
});
