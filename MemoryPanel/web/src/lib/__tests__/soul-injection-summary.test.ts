import { describe, expect, it } from 'vitest';
import { proofSummary, rawReasonRows, truncationSummary, unattributedRows } from '../soul-injection-summary';

describe('unattributedRows', () => {
  it('非零桶按固定顺序列出，0 与缺键都不出现', () => {
    const rows = unattributedRows({ other: 12, sectionRead: 5, noCard: 0, noSession: undefined });
    expect(rows).toEqual([
      { key: 'sectionRead', count: 5 },
      { key: 'other', count: 12 },
    ]);
  });

  it('全零或缺段返回空数组（调用方据此整段不渲染，不拿 0 冒充「没发生」）', () => {
    expect(unattributedRows({ sectionRead: 0, other: 0 })).toEqual([]);
    expect(unattributedRows(undefined)).toEqual([]);
    expect(unattributedRows(null)).toEqual([]);
  });

  it('NaN/负数不进列表（上游脏值不当成计数）', () => {
    expect(unattributedRows({ sectionRead: Number.NaN, other: -3, cleared: 2 })).toEqual([
      { key: 'cleared', count: 2 },
    ]);
  });
});

describe('proofSummary', () => {
  it('分母为 0 但段读行 > 0：hostPending（宿主未上报整卡 hash，不是「匹配失败」）', () => {
    expect(
      proofSummary({ sectionReadCount: 8, textHashMatched: 0, sessionsWithProof: 0, sectionCardHashCount: 0 }),
    ).toEqual({ sectionReadCount: 8, sectionCardHashCount: 0, matched: 0, hostPending: true });
  });

  it('有分母时照实给命中数，hostPending=false', () => {
    expect(
      proofSummary({ sectionReadCount: 8, textHashMatched: 3, sessionsWithProof: 5, sectionCardHashCount: 7 }),
    ).toEqual({ sectionReadCount: 8, sectionCardHashCount: 7, matched: 5, hostPending: false });
  });

  it('全零或缺段返回 null（不渲染对账行）', () => {
    expect(proofSummary({ sectionReadCount: 0, sectionCardHashCount: 0, sessionsWithProof: 0 })).toBeNull();
    expect(proofSummary(undefined)).toBeNull();
  });
});

describe('rawReasonRows（A5r3）', () => {
  it('按次数降序，同数按原始串字典序稳定排列（不让刷新时顺序抖动）', () => {
    expect(rawReasonRows({ bad_json: 9, 'transport failure': 2, too_large: 9 })).toEqual([
      { raw: 'bad_json', count: 9 },
      { raw: 'too_large', count: 9 },
      { raw: 'transport failure', count: 2 },
    ]);
  });

  it('缺段与空对象都返回空数组：窗口内没失败 ≠ 没上报', () => {
    expect(rawReasonRows(undefined)).toEqual([]);
    expect(rawReasonRows(null)).toEqual([]);
    expect(rawReasonRows({})).toEqual([]);
  });

  it('0/负值/NaN 不算计数；超过上限只留前五（其余由调用方交代数量）', () => {
    expect(rawReasonRows({ zero: 0, neg: -2, nan: Number.NaN, real: 3 })).toEqual([{ raw: 'real', count: 3 }]);
    const many = { a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 };
    expect(rawReasonRows(many).map((r) => r.raw)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(rawReasonRows(many, 2)).toEqual([{ raw: 'a', count: 6 }, { raw: 'b', count: 5 }]);
  });
});

describe('truncationSummary（A5r3）', () => {
  it('缺段返回 null：旧 Core 不渲染，绝不冒充「没截断」', () => {
    expect(truncationSummary(undefined)).toBeNull();
    expect(truncationSummary(null)).toBeNull();
  });

  it('任一项为 true 即 truncated=true，并保留字节数与分项', () => {
    expect(truncationSummary({ journal: false, plugin: true, pluginBytesSkipped: 17000000 })).toEqual({
      truncated: true, journal: false, plugin: true, pluginBytesSkipped: 17000000,
    });
  });

  it('全 false 时 truncated=false（有段但没截断是可断言的读数，不是 null）', () => {
    expect(truncationSummary({ journal: false, plugin: false, pluginBytesSkipped: 0 })).toEqual({
      truncated: false, journal: false, plugin: false, pluginBytesSkipped: 0,
    });
  });

  it('非布尔真值不算截断（字符串 true 不冒充布尔）；负字节数归 0', () => {
    expect(truncationSummary({ journal: 'yes' as unknown as boolean, plugin: undefined, pluginBytesSkipped: -5 })).toEqual({
      truncated: false, journal: false, plugin: false, pluginBytesSkipped: 0,
    });
  });
});

