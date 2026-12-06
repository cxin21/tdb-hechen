import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const KIT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
/** 主题令牌不在 kit 目录里，但同属视觉层：扫描面从 kit 扩到 tokens.css（需求 R8）。 */
const TOKENS_CSS = join(KIT_DIR, '..', 'theme', 'tokens.css');

function kitFiles(ext: string): string[] {
  return readdirSync(KIT_DIR)
    .filter((f) => f.endsWith(ext))
    .map((f) => join(KIT_DIR, f));
}

/** 去掉注释再扫：文件头注释里点名了这些禁令，不剥掉会把注释本身当成违规。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function read(p: string): string {
  return readFileSync(p, 'utf8');
}

/** 扫出来的 CSS 块：选择器文本 + 体内声明文本（顶层块，体内不再含顶层花括号）。 */
interface CssRule {
  selector: string;
  body: string;
}

/**
 * 极简 CSS 块解析：按花括号配对，顶层块逐个收成 { selector, body }。
 * 只服务断言，不追求覆盖全部 CSS 语法（@media / @keyframes 整体作为一块收下）。
 */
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
      const cut = Math.max(
        before.lastIndexOf('}'),
        before.lastIndexOf('{'),
        before.lastIndexOf(';'),
      );
      rules.push({ selector: before.slice(cut + 1).trim(), body: css.slice(open + 1, i) });
    }
  }
  return rules;
}

/** 取一个块体内的自定义属性声明（只认 --name: value 形态）。 */
function customProps(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of body.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (!name.startsWith('--')) continue;
    out.set(name, part.slice(idx + 1).replace(/\s+/g, ' ').trim().toLowerCase());
  }
  return out;
}

/**
 * 视觉禁令的机器检查。这些规则在 DESIGN.md 里是散文，散文拦不住回归，
 * 所以落成断言：改坏了这条测试必须变红（不是靠人记得）。
 */
describe('kit 视觉禁令', () => {
  const css = stripComments(read(join(KIT_DIR, 'kit.css')));

  it('样式文件不出现 16 进制颜色（颜色只能来自 token）', () => {
    const hits = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hits).toEqual([]);
  });

  it('不出现 backdrop-filter / 渐变 / 模糊（卡片不许当玻璃）', () => {
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).not.toMatch(/linear-gradient|radial-gradient/);
    expect(css).not.toMatch(/filter:\s*blur/);
  });

  // 面板必须是实底：半透明底色叠在星场上会让星点在字上爬（视觉复核被读成「毛玻璃」多次）。
  it('不出现半透明颜色（rgba/hsla）——面板底不能透星', () => {
    expect(css).not.toMatch(/rgba\(|hsla\(/);
    // 面板底色必须是实色 token，不是 transparent / 半透明叠层
    expect(css).toMatch(/\.stk-surface\s*\{[^}]*background:\s*var\(--surface\)/);
  });

  it('不出现全大写小标签与装饰性字距', () => {
    expect(css).not.toMatch(/text-transform/);
  });

  it('不出现 transition: all（会放大到布局属性上）', () => {
    expect(css).not.toMatch(/transition:\s*all/);
  });

  it('box-shadow 只允许 inset（禁止外发光）', () => {
    const decls = css.match(/box-shadow:\s*([^;]+);/g) ?? [];
    for (const d of decls) {
      expect(d).toMatch(/box-shadow:\s*inset/);
    }
  });

  it('每条动效都落在 --ease-out 或极短时长内', () => {
    const durations = css.match(/transition:[^;]+;/g) ?? [];
    for (const d of durations) {
      expect(d).toMatch(/(1[0-5]\d|\d\d)ms/);
      expect(d).toMatch(/var\(--ease-out\)/);
    }
  });

  it('组件源码不写死颜色，也不自带样式字符串以外的样式表', () => {
    for (const p of [...kitFiles('.tsx'), ...kitFiles('.ts')]) {
      const src = stripComments(read(p));
      expect(src, p).not.toMatch(/#[0-9a-fA-F]{6}/);
      expect(src, p).not.toMatch(/backdrop-filter|text-transform:\s*uppercase/);
    }
  });
});

/**
 * 设计 §1 的 token 换血表：键名与取值逐条锁死。
 * 锁取值 = 改了不许悄悄漂；锁键名集合 = D2「只改取值，不重命名、不新增语义键」。
 */
const TOKEN_TABLE: Record<string, string> = {
  '--bg': '#0b0b0c',
  '--bg2': '#131415',
  '--ink': '#ecece9',
  '--dim': '#a5a6a1',
  '--dim2': '#75766f',
  '--line': 'rgba(228, 228, 222, 0.11)',
  '--hair': 'rgba(228, 228, 222, 0.06)',
  '--panel': 'rgba(28, 29, 30, 0.72)',
  '--panel-solid': '#131415',
  '--field': 'rgba(60, 61, 60, 0.35)',
  '--field-focus': 'rgba(78, 79, 78, 0.5)',
  '--edge': '20px',
  '--hud-w': '296px',
  '--hud-w-r': '316px',
  '--card-w': '380px',
  '--c-fact': '#acd6e8',
  '--c-lesson': '#e8b98a',
  '--c-pref': '#e3b3c4',
  '--c-msg': '#98a6a1',
  '--c-doc': '#ace0cf',
  '--c-day': '#e6cf98',
  '--c-l0': '#98a6a1',
  '--c-l1': '#acd6e8',
  '--c-l2': '#e8b98a',
  '--c-l3': '#ace0cf',
  '--ok': '#6be3ad',
  '--warn': '#e8c48c',
  '--bad': '#ff7385',
  '--font': "-apple-system, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  '--surface': '#151617',
  '--surface-2': '#1c1d1e',
  '--hairline': 'var(--line)',
  '--hairline-soft': 'var(--hair)',
  '--star-dim': '#7a7e79',
  '--layer-l0': 'var(--c-l0)',
  '--layer-l1': 'var(--c-l1)',
  '--layer-l2': 'var(--c-l2)',
  '--layer-l3': 'var(--c-l3)',
  '--focus': 'rgba(172, 214, 232, 0.55)',
  '--selection': 'rgba(172, 214, 232, 0.22)',
  '--ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
  '--mono': 'Consolas, SFMono-Regular, ui-monospace',
  '--overlay': 'rgba(6, 6, 7, 0.72)',
};

/**
 * 令牌块之外仍然允许存在的 16 进制字面量（存量，不在本切片范围）：
 * - #4ec9d9 / #f08fa8 / #6fd39a：三条图例边色，与 FiveBodies 画布边色同源，
 *   galaxy.test.ts:73-80 写死，按 captain 裁决原样保留。
 */
const HEX_ALLOWLIST = ['#4ec9d9', '#f08fa8', '#6fd39a'];

/** 脏区 = 五体星图的浮动胶囊与星点卡（旧 tokens.css:521-668）。 */
const DIRTY_KEYS = ['fb-status', 'fb-refresh', 'fb-hint', 'fb-focus', 'fb-sel', 'st-user', 'st-node-full'];

describe('tokens.css 视觉禁令', () => {
  const raw = stripComments(read(TOKENS_CSS));
  const rules = parseRules(raw);
  const rootRule = rules.find((r) => r.selector === '.starmap-root');
  const tokens = rootRule ? customProps(rootRule.body) : new Map<string, string>();
  const dirtyRules = rules.filter((r) => DIRTY_KEYS.some((k) => r.selector.includes(k)));

  it('令牌块可取到（.starmap-root 第一条规则承载 43 条声明）', () => {
    expect(rootRule, '找不到 .starmap-root 令牌块').toBeTruthy();
    expect(tokens.size).toBe(43);
  });

  it('语义键集合与设计表完全一致（不新增、不重命名）', () => {
    expect([...tokens.keys()].sort()).toEqual(Object.keys(TOKEN_TABLE).sort());
  });

  it('每条 token 的取值等于设计 §1 换血表（中性色已去深蓝偏色）', () => {
    for (const [key, want] of Object.entries(TOKEN_TABLE)) {
      expect(tokens.get(key), key).toBe(want.replace(/\s+/g, ' ').trim().toLowerCase());
    }
  });

  it('令牌块之外不写死新颜色：只允许存量白名单里的 16 进制', () => {
    const withoutTokens = raw.replace(rootRule?.body ?? '', '');
    const hits = withoutTokens.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hits.slice().sort()).toEqual(HEX_ALLOWLIST.slice().sort());
  });

  it('脏区浮动胶囊不再写死 rgba / hex，一律走语义变量', () => {
    expect(dirtyRules.length, '脏区规则一条都没扫到，断言会空转').toBeGreaterThan(20);
    for (const r of dirtyRules) {
      expect(r.body, r.selector).not.toMatch(/rgba\(|hsla\(/);
      expect(r.body, r.selector).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it('脏区不再出现未定义的 --fg / --fg-dim / --sm-mono 回退链', () => {
    const bodies = dirtyRules.map((r) => r.body).join('\n');
    expect(bodies).not.toMatch(/var\(--fg\b/);
    expect(bodies).not.toMatch(/var\(--fg-dim\b/);
    expect(bodies).not.toMatch(/var\(--sm-mono\b/);
  });

  it('图例边色与画布同源，三条 hex 原样保留（galaxy.test.ts:73-80）', () => {
    expect(raw).toContain('i.l-session { background: #4ec9d9');
    expect(raw).toContain('i.l-person { background: #f08fa8');
    expect(raw).toContain('i.l-ref { background: #6fd39a');
  });
});

/**
 * D3 玻璃密度契约（设计 §2.4 A1–A6）：毛玻璃只允许在画布已变暗的 star 舞台出现。
 * A5 取 skip 语义（captain 裁决 2）：删掉玻璃规则必须等于「回滚玻璃」，不能把测试变成红。
 */
describe('D3 玻璃密度契约', () => {
  const raw = stripComments(read(TOKENS_CSS));
  const rules = parseRules(raw);
  const glassRules = rules.filter((r) => /backdrop-filter/.test(r.body));
  const dimRule = rules.find((r) => r.selector === '.starmap-root.stage-star .fb-canvas');
  const stageScoped = (r: CssRule) => /stage-hub|stage-cloud/.test(r.selector);

  it('A1 玻璃作用域唯一：含 backdrop-filter 的选择器都以 .starmap-root.stage-star 开头', () => {
    const selectors = [...new Set(glassRules.map((r) => r.selector))];
    expect(selectors.length, '玻璃规则去重后只允许 1 条，实际 ' + selectors.length).toBeLessThanOrEqual(1);
    for (const selector of selectors) {
      expect(selector.startsWith('.starmap-root.stage-star'), selector).toBe(true);
    }
  });

  it('A2 压暗存在且达标：opacity ≤ 0.22、blur ≤ 0.6px（缺规则直接红，不许跳过）', () => {
    expect(dimRule, '缺少 .starmap-root.stage-star .fb-canvas 压暗规则').toBeTruthy();
    const body = dimRule ? dimRule.body : '';
    const opacity = /opacity:\s*([0-9.]+)/.exec(body);
    expect(opacity, '压暗规则里没有 opacity').toBeTruthy();
    expect(Number(opacity ? opacity[1] : NaN)).toBeLessThanOrEqual(0.22);
    const blur = /blur\(\s*([0-9.]+)px\s*\)/.exec(body);
    expect(blur, '压暗规则里没有 filter: blur(x px)').toBeTruthy();
    expect(Number(blur ? blur[1] : NaN)).toBeLessThanOrEqual(0.6);
  });

  it('A3 枢纽态与云态零玻璃，且底色只能是实色 token', () => {
    for (const r of rules.filter(stageScoped)) {
      expect(r.body, r.selector).not.toMatch(/backdrop-filter/);
      // 表单控件需要半透明底（tokens.css:15-16 的既有判决），只在 input/select/textarea 上放行
      if (/input|select|textarea/.test(r.selector)) continue;
      expect(r.body, r.selector).not.toMatch(/background[^;]*rgba\(/);
      expect(r.body, r.selector).not.toMatch(/background[^;]*hsla\(/);
    }
  });

  // A4 不重复断言 kit.css 零 backdrop-filter（已由上面「kit 视觉禁令」第二条守住，两处写同一个断言只会漂移）；
  // 本条只锁「玻璃的合法落点是 tokens.css 而不是 kit.css」这一边界事实。
  it('A4 玻璃落点边界：契约读的是 theme/tokens.css，kit.css 仍归上面那条零玻璃断言', () => {
    expect(TOKENS_CSS.endsWith(join('theme', 'tokens.css'))).toBe(true);
    expect(kitFiles('.css').some((p) => p.endsWith('kit.css'))).toBe(true);
  });

  it.skipIf(glassRules.length === 0)('A5 玻璃参数唯一：blur(18px) saturate(1.25)', () => {
    for (const r of glassRules) {
      for (const decl of r.body.match(/-?[a-z-]*backdrop-filter:[^;]+/g) ?? []) {
        const value = decl.slice(decl.indexOf(':') + 1).replace(/\s+/g, '').trim();
        expect(value, r.selector + ' ' + decl.trim()).toBe('blur(18px)saturate(1.25)');
      }
    }
  });

  it('A6 玻璃不叠玻璃：.glass 规则必须带 star 舞台前缀且选择器里只出现一次', () => {
    for (const r of rules.filter((x) => x.selector.includes('.glass'))) {
      expect((r.selector.match(/\.glass\b/g) ?? []).length, r.selector).toBe(1);
      expect(r.selector.startsWith('.starmap-root.stage-star'), r.selector).toBe(true);
    }
  });
});
