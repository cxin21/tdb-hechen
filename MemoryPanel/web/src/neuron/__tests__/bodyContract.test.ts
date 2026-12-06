import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * 节点构成本体契约（用户要求：「节点换成神经元壳和水母上的点，改成由节点组成这些样式，
 * 然后节点越多越大」）。
 *
 * 参考仓把节点一次性摊在整张画布的力导向坐标上，于是中央只剩一片散点；
 * 现在节点按所属模块摊到「中心神经元壳的球面」与「五只水母的伞面」上，
 * 本体承载的节点越多，球/伞越大，单点越密越小。
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8');
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const canvas = read('NetworkCanvas.jsx');
const home = read('Home.jsx');
const css = read('neural.css');

describe('节点构成神经元壳与水母', () => {
  it('画布从 graph 引入 moduleOf，按所属模块把节点分配到本体', () => {
    expect(canvas).toMatch(/import \{KINDS, MODULES, moduleOf\} from '\.\/graph'/);
    // 目录节点没有 moduleOf（它的 kind 是 folder），要先回落到自己模块的 folder id
    expect(canvas).toMatch(/x\.own = moduleOf\(x\.n\)\?\.id \|\| folderOwner\.get\(x\.n\.id\) \|\| 'orb'/);
    // 球面黄金角均布 + 每本体独立计数
    expect(canvas).toMatch(/const GOLD = Math\.PI \* \(3 - Math\.sqrt\(5\)\)/);
    expect(canvas).toMatch(/const spot = \(k, n\) =>/);
    expect(canvas).toMatch(/bodyTotal/);
  });

  it('落点贴在本体表面：球壳按球面半径，水母按素材亮度轮廓的采样点', () => {
    const body = stripComments(canvas);
    expect(body).toMatch(/const homeOf = x =>/);
    // 中心：球面半径 .47s，点落在壳的外缘而不是被塞进球体内部
    expect(body).toMatch(/const R = L\.orb\.s \* \.47;/);
    expect(body).toMatch(/cx \+ h\.u \* R \* x\.fit/);
    expect(body).toMatch(/L\.springs\?\.jelly\?\.\[x\.own\]\?\.cur/);
    // 水母：落点直接取自 jellyfish.jpg 的亮度轮廓采样表，而不是另画一只几何伞
    expect(body).toMatch(/import \{JELLY_POINTS, dotScale\} from '\.\/bodyShape'/);
    expect(body).toMatch(/const jellySpot = \(k, n\) => JELLY_POINTS\[/);
    // 归一化坐标换算到水母盒子：宽度按 s、高度按 .75s，只有触须段随游动摆动
    expect(body).toMatch(/const s = cur\.s, hh = s \* \.75;/);
    expect(body).toMatch(/const sway = reduced \|\| L\.paused \? 0 : Math\.sin/);
    expect(body).toMatch(/return \[cur\.x \+ \(h\.u - \.5 \+ sway\) \* s, cur\.y \+ \(h\.v - \.5\) \* hh\]/);
  });

  it('点与水母同一套视觉语言：小、柔、半透明，不叠成亮斑', () => {
    const body = stripComments(canvas);
    // 半径在 1px 上下、亮度不到五成：上万节点时点必须分得开
    expect(body).toMatch(/r: n\.kind === 'folder' \? 1\.15/);
    expect(body).toMatch(/const g = ctx\.createRadialGradient\(px, py, 0, px, py, r \* 1\.7\)/);
    expect(body).toMatch(/ctx\.arc\(px, py, r \* \.7, 0, 7\)/);
    expect(body).toMatch(/\) \* \.46 \* lum;/);
    expect(body).not.toMatch(/r \* 5\)/);
  });

  it('每一点的明暗取自水母素材该处的原始亮度，点阵自带光影层次', () => {
    const body = stripComments(canvas);
    expect(body).toMatch(/const lum = x\.home\.w == null \? 1 : \.30 \+ \.70 \* x\.home\.w;/);
    expect(body).toMatch(/const a = p \* \(on \? 1 : lit \? \.34 : \.26\) \* \.46 \* lum;/);
  });

  it('本体越大人越散、点越密：fit 随承载节点数增长，dot 按密度自适应（点少时放大保住轮廓）', () => {
    expect(canvas).toMatch(/const fitOf = n => \.55 \+ \.45 \* Math\.sqrt/);
    expect(canvas).toMatch(/x\.fit = fitOf\(total\)/);
    expect(canvas).toMatch(/x\.dot = dotScale\(total, x\.own === 'orb' \? ORB_FULL : 320\)/);
    expect(canvas).toMatch(/\* x\.dot/);
  });

  it('上万节点时等距抽稀，不按前 N 个切（否则只有第一个模块有点）', () => {
    expect(canvas).toMatch(/const step = nodes\.length > DRAW_MAX \? Math\.ceil\(nodes\.length \/ DRAW_MAX\) : 1/);
    expect(canvas).toMatch(/nodes\.filter\(\(_, i\) => i % step === 0\)/);
    expect(canvas).not.toMatch(/nodes\.slice\(0, DRAW_MAX\)/);
  });

  it('Home 计算每个本体的生长系数并交给画布', () => {
    const body = stripComments(home);
    expect(body).toMatch(/const grow = useMemo\(\(\) => \{/);
    expect(body).toMatch(/Math\.log2\(1 \+ Math\.max\(0, n\)\) \/ 9/);
    expect(body).toMatch(/res\.orb\.s \*= L\.grow\?\.orb \?\? 1/);
    expect(body).toMatch(/res\.jelly\[m\.id\]\.s \*= L\.grow\?\.\[m\.id\] \?\? 1/);
    expect(body).toMatch(/Object\.assign\(live\.current, \{stage, mod, sel, items, size, reduced, paused, grow\}\)/);
  });

  it('画布不吃鼠标事件，且画在本体之上（水母仍可点）', () => {
    expect(css).toMatch(/\.network-canvas \{[^}]*pointer-events: none/);
    const body = stripComments(home);
    const scene = body.indexOf('<Scene ');
    const canvasUse = body.indexOf('<NetworkCanvas ');
    expect(scene).toBeGreaterThan(-1);
    expect(canvasUse).toBeGreaterThan(scene);
  });

  it('只在同一个本体内连线：跨水母、壳与水母之间不画（用户要求「水母间不要加连线」）', () => {
    const body = stripComments(canvas);
    // 两端必须同属一个本体才进入连线集合
    expect(body).toMatch(/\.filter\(l => byId\.has\(l\.a\) && byId\.has\(l\.b\) && byId\.get\(l\.a\)\.own === byId\.get\(l\.b\)\.own\)/);
    // 目录节点归到自己模块，contain 连线才不跨界
    expect(body).toMatch(/folderOwner\.get\(x\.n\.id\)/);
    // 点亮与 hover 的一跳邻居也只沿本体内的边扩散（连线集合被 filter 过，循环要读它）
    expect(body).not.toMatch(/for \(const l of graph\.links\) \{ if \(l\.a === sel\)/);
    expect(body).not.toMatch(/if \(hl\) for \(const l of graph\.links\)/);
  });

  it('参考仓装饰仍在（光晕 / 尘粒 / 弥散底 / 迸发 / 光球视频）', () => {
    expect(home).toMatch(/className="orb-halo"/);
    expect(home).toMatch(/className="orb-dust"/);
    expect(home).toMatch(/className="stage-bg"/);
    expect(home).toMatch(/className="vsrc"/);
    expect(canvas).toMatch(/const sparks = Array\.from\(\{length: 90\}/);
  });
});
