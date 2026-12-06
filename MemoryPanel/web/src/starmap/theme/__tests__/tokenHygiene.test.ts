import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * S2 收口纪律（t7 的 F2 + F3 的回归护栏）。
 *
 * 与 kit/__tests__/discipline.test.ts 的分工：
 * - discipline.test.ts 管「kit 目录 + 令牌块 / 脏区」的视觉禁令，属既有资产，本条一把不动它；
 * - 本文件只管 t13 这一刀：**令牌块之外的中段规则**（旧蓝 rgba、越界 hex、宽字距）。
 *
 * 判据来源：需求 R8 / R27（docs/specs/2026-11-20-panel-redesign-requirements.md）、
 * 决议 D2（禁新增语义键，只改取值）与 D3（玻璃参数属允许项）。
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKENS_CSS = join(HERE, '..', 'tokens.css');

/** 与 discipline.test.ts 同口径：先剥注释，否则文件头注释里点名的禁令会被当成违规。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

const RAW = readFileSync(TOKENS_CSS, 'utf8');
const CSS = stripComments(RAW);

interface CssRule {
  selector: string;
  body: string;
}

/** 极简顶层块解析：只服务断言，@media / @keyframes 整体按一块收下。 */
function parseRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  const opens: number[] = [];
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      opens.push(i);
    } else if (ch === '}') {
      const open = opens.pop();
      if (open === undefined) continue;
      if (opens.length > 0) continue;
      const before = css.slice(0, open);
      const cut = Math.max(before.lastIndexOf('}'), before.lastIndexOf('{'), before.lastIndexOf(';'));
      rules.push({ selector: before.slice(cut + 1).trim(), body: css.slice(open + 1, i) });
    }
  }
  return rules;
}

const RULES = parseRules(CSS);
const TOKEN_RULE = RULES.find((r) => r.selector === '.starmap-root');

/** 令牌块体内的每条 --name 声明（保留原始取值大小写，比对时再归一）。 */
function tokenDecls(body: string): Array<[string, string]> {
  return body
    .split(';')
    .map((part) => {
      const idx = part.indexOf(':');
      if (idx < 0) return null;
      const name = part.slice(0, idx).trim();
      if (!name.startsWith('--')) return null;
      return [name, part.slice(idx + 1).replace(/\s+/g, ' ').trim()] as [string, string];
    })
    .filter((x): x is [string, string] => x !== null);
}

/**
 * D3 玻璃规则：只允许出现在 stage-star（画布已压暗）作用域。
 * 两条规则体里的 rgba 是设计 §2 指定的玻璃参数，属允许项，中段扫描必须跳过。
 */
function isGlassRule(selector: string): boolean {
  return selector.startsWith('.starmap-root.stage-star');
}

/** 令牌块之外、且不是玻璃规则的规则 —— 这一片才是 S2 要求「零旧蓝 rgba」的中段。 */
const MID_RULES = RULES.filter((r) => r !== TOKEN_RULE && !isGlassRule(r.selector));

describe('tokens.css 中段卫生（S2 收口）', () => {
  it('令牌块如实存在：.starmap-root 第一条规则承载 43 条声明，键集合与语义层一致', () => {
    expect(TOKEN_RULE, '找不到 .starmap-root 令牌块').toBeTruthy();
    const decls = tokenDecls(TOKEN_RULE?.body ?? '');
    expect(decls.length, '令牌块声明数被改动（D2 要求 43 条一字不改）').toBe(43);

    const keys = decls.map(([k]) => k);
    expect(new Set(keys).size, '令牌键出现重复').toBe(keys.length);

    // D2：语义键集合不变，改的只能是取值。
    const semantic = keys.filter(
      (k) => k.startsWith('--c-') || k.startsWith('--surface') || k === '--focus' || k === '--selection',
    );
    expect(semantic.sort()).toEqual(
      [
        '--c-day', '--c-doc', '--c-fact', '--c-l0', '--c-l1', '--c-l2', '--c-l3',
        '--c-lesson', '--c-msg', '--c-pref',
        '--focus', '--selection', '--surface', '--surface-2',
      ].sort(),
    );
  });

  it('中段 .st-* 规则体内不再出现旧蓝 rgba / hsla（玻璃参数与令牌块除外）', () => {
    expect(MID_RULES.length, '中段规则一条都没扫到，断言会空转').toBeGreaterThan(20);
    const offenders = MID_RULES.filter((r) => /rgba\(|hsla\(/i.test(r.body)).map((r) => r.selector);
    expect(offenders, `中段仍有半透明字面色：${offenders.join(' , ')}`).toEqual([]);
  });

  it('中段写死的 16 进制只剩图例三条（与画布同源）', () => {
    const hits = MID_RULES.flatMap((r) => r.body.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []);
    expect(hits.slice().sort()).toEqual(
      [
        // 三条图例边色：与 FiveBodies 画布边色同源，galaxy.test.ts:73-80 写死，改动即红。
        '#4ec9d9',
        '#f08fa8',
        '#6fd39a',
      ].sort(),
    );
  });

  it('宽字距清零：> 0.04em 命中 0，声明总数 <= 2 且保留项都写明理由', () => {
    const decls = [...CSS.matchAll(/letter-spacing\s*:\s*([^;]+);/g)].map((m) => ({
      index: m.index ?? 0,
      value: m[1].replace(/\s+/g, ' ').trim().toLowerCase(),
    }));
    expect(decls.length, 'letter-spacing 声明数超预算（R27 判据：命中 <= 1 且需理由）').toBeLessThanOrEqual(2);

    const wide = decls.filter((d) => {
      const num = Number.parseFloat(d.value);
      return Number.isFinite(num) && num > 0.04;
    });
    expect(wide.map((d) => d.value), '仍有 > 0.04em 的宽字距').toEqual([]);

    // 保留项必须带行内理由注释：紧邻上一行（跳过空行）要出现「保留理由」。
    // 注：理由写在 /* */ 里，CSS 已剥注释，所以这里回到 RAW 按行核对。
    const rawLines = RAW.split('\n');
    for (let i = 0; i < rawLines.length; i += 1) {
      if (!/letter-spacing\s*:/.test(rawLines[i])) continue;
      let j = i - 1;
      while (j >= 0 && rawLines[j].trim() === '') j -= 1;
      expect(rawLines[j] ?? '', `第 ${i + 1} 行 letter-spacing 缺行内理由注释`).toContain('保留理由');
    }
    expect(CSS).not.toMatch(/text-transform\s*:\s*uppercase/i);
  });
});
