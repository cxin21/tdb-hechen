import React, {useEffect, useRef} from 'react';
import {KINDS, MODULES, moduleOf} from './graph';
import {JELLY_POINTS, dotScale} from './bodyShape';
import {T} from './theme';

const P = T.canvas;
const ADD = P.additive ? 'lighter' : 'source-over';

// 背景神经网络：从光球蔓延出的全部记忆、标签与人物；双向连接以金色脉冲往返传递。
export function NetworkCanvas({graph, layout, live, reduced}) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current, ctx = canvas.getContext('2d');
    let raf, W = 0, H = 0, dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = W * dpr; canvas.height = H * dpr;
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(canvas);

    // 按与记忆空间的链接层数决定蔓延顺序。
    const depth = new Map([['core', 0]]), q = ['core'];
    while (q.length) {
      const id = q.shift();
      for (const l of graph.links) {
        const o = l.a === id ? l.b : l.b === id ? l.a : null;
        if (o && !depth.has(o)) { depth.set(o, depth.get(id) + 1); q.push(o); }
      }
    }
    const nodes = graph.nodes.filter(n => n.kind !== 'core').map((n, i) => ({
      n, p: layout[n.id], d: depth.get(n.id) ?? 4, seed: (i * 9301 + 49297) % 233280 / 233280,
      // 点与水母同一套视觉语言：小、柔、半透明，不抢本体本身的光。
      // 半径压到 1px 上下：上万节点时大点会糊成一团火球，看不出「一颗颗点」。
      r: n.kind === 'folder' ? 1.15 : n.kind === 'tag' ? .62 : n.kind === 'concept' ? .9 : n.kind === 'ghost' ? .8 : .6 + Math.min(n.deg, 14) * .07
    }));
    const byId = new Map(nodes.map(x => [x.n.id, x]));

    /* 神经元本体（用户要求：节点不是被「放进」壳与水母里，而是节点本身长成壳与水母的形状）。
       中心 = 球壳：节点按球面均布铺在光球表面，投影后边缘自然变密，读起来是一层壳。
       模块 = 水母：落点不靠几何近似，而是直接取水母素材（jellyfish.jpg）的亮度轮廓采样点——
       伞盖、伞缘、触须的位置就是素材里本身发亮的位置，所以点阵的轮廓就是这只水母。
       节点越多，铺到轮廓上的点越密、本体也越大。 */
    const ORB_FULL = 240;
    const GOLD = Math.PI * (3 - Math.sqrt(5));
    const fitOf = n => .55 + .45 * Math.sqrt(Math.max(0, Math.min(1, n / ORB_FULL)));
    const spot = (k, n) => {
      const z = n > 1 ? 1 - 2 * (k + .5) / n : 0;
      const r = Math.sqrt(Math.max(0, 1 - z * z)), a = k * GOLD;
      return {u: r * Math.cos(a), v: z};
    };
    /* 水母落点：JELLY_POINTS 是 jellyfish.jpg 的亮度轮廓采样表（u、v 是 .jelly 盒子内的归一化
       位置，w 是亮度档）。第 k 个节点取表里第 k*N/n 个点，所以任意 n 都是整张轮廓的均匀子集：
       n 小的时候点稀疏但形状正确，n 大的时候密到贴成一片伞面。 */
    const JN = JELLY_POINTS.length;
    const jellySpot = (k, n) => JELLY_POINTS[Math.min(JN - 1, Math.floor(k * JN / Math.max(1, n)))];
    // 目录节点（f:works 等）归属它自己的模块，它和内容节点的 contain 连线才会落在同一个本体内。
    const folderOwner = new Map(MODULES.filter(m => m.folder).map(m => [m.folder, m.id]));
    for (const x of nodes) x.own = moduleOf(x.n)?.id || folderOwner.get(x.n.id) || 'orb';
    /* 中心球壳必须真的有点铺在上面才读得出「壳」：真实库里 core + 标签 + 未点亮常年只有个位数，
       全留给壳会变成一颗没有点的光球。所以壳不够 ORB_FULL 时，从五个模块里等距抽一批记忆补上去
       —— 球壳也是由记忆节点构成的，抽走的量相对整库是零头，不改变各水母的形态。 */
    if (nodes.filter(x => x.own === 'orb').length < ORB_FULL) {
      const pool = nodes.filter(x => x.own !== 'orb' && x.n.kind !== 'folder' && x.n.kind !== 'ghost');
      const take = Math.min(pool.length, ORB_FULL - nodes.filter(x => x.own === 'orb').length);
      for (let i = 0; i < take; i++) pool[Math.floor(i * pool.length / take)].own = 'orb';
    }
    const bodyTotal = new Map([['orb', 0]]);
    for (const x of nodes) bodyTotal.set(x.own, (bodyTotal.get(x.own) || 0) + 1);
    const bodySeen = new Map();
    for (const x of nodes) {
      const k = bodySeen.get(x.own) || 0;
      bodySeen.set(x.own, k + 1);
      const total = bodyTotal.get(x.own) || 1;
      // 中心用球面均布，模块用素材轮廓上的采样点（u/v 是 .jelly 盒子内归一化坐标）
      const p = x.own === 'orb' ? spot(k, total) : jellySpot(k, total);
      x.home = x.own === 'orb'
        ? {u: p.u, v: p.v}
        : {u: p[0], v: p[1], w: p[2]};
      x.fit = fitOf(total) * (.88 + x.seed * .12);
      // 承载的节点越多点越密，单点相应缩小，避免糊成一块亮斑；点太少时放大保住轮廓
      x.dot = dotScale(total, x.own === 'orb' ? ORB_FULL : 320) * Math.max(.5, Math.min(1, 1 - Math.log10(1 + total) * .06));
    }
    /* 绘制取样上限：真实块可达上万节点，全量逐帧描边/打脉冲会把帧率压到个位数。
       hub 态只画前 DRAW_MAX 个节点与其内部连线（视觉上仍是同一张网，密度略降），
       进入模块/记忆层时把该模块的全部节点补回来，保证「按模块点亮」看到的是完整一组。 */
    const DRAW_MAX = 1600;
    // 等距抽稀而不是切前 N 个：节点上万时每个本体都能留下按比例的点，壳与水母不会只剩一个模块有点。
    const step = nodes.length > DRAW_MAX ? Math.ceil(nodes.length / DRAW_MAX) : 1;
    const hubs = step > 1 ? nodes.filter((_, i) => i % step === 0) : nodes;
    /* 只在同一个本体内部连线：中心壳内部、各自水母内部。跨本体（水母之间、壳与水母之间）
       一律不画 —— 那会织出一张横穿全屏的蜘蛛网，把「节点组成壳与水母」的形态打散。
       光球与水母之间的神经丝是 Home.jsx 里的独立 SVG，与本画布无关。 */
    const links = graph.links
      .filter(l => byId.has(l.a) && byId.has(l.b) && byId.get(l.a).own === byId.get(l.b).own)
      .map((l, i) => ({l, A: byId.get(l.a), B: byId.get(l.b), seed: (i * 7919 % 997) / 997}));
    const hubsSet = new Set(hubs.map(x => x.n.id));
    const drawLinks = (lit, hl) => links.filter(k => {
      if (lit) return lit.has(k.l.a) && lit.has(k.l.b);
      if (hl) return hl.has(k.l.a) && hl.has(k.l.b);
      return hubsSet.has(k.l.a) && hubsSet.has(k.l.b);
    });
    const sparks = Array.from({length: 90}, (_, i) => ({a: i / 90 * Math.PI * 2 + Math.sin(i * 12.9) * .3, v: .35 + (i * 37 % 100) / 100, s: 1 + (i * 13 % 7) / 3}));

    // 按模块点亮：模块层点亮该模块的全部内容与所属目录，记忆层点亮选中内容及其一跳邻居。
    const litFor = (stage, mod, sel) => {
      if (stage === 'hub' || !mod) return null;
      const set = new Set();
      if (stage === 'note' && sel != null) {
        set.add(sel);
        for (const {l} of links) { if (l.a === sel) set.add(l.b); else if (l.b === sel) set.add(l.a); }
        return set;
      }
      const m = MODULES.find(x => x.id === mod);
      if (!m) return null;
      set.add('core');
      if (m.folder) set.add(m.folder);
      for (const n of graph.nodes) if (n.kind === m.kind) set.add(n.id);
      return set;
    };
    let litKey = null, lit = null;

    const draw = now => {
      const L = live.current;
      const t = Math.max(0, (now - L.t0) / 1000);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const cx = L.orb.x, cy = L.orb.y;
      /* 每个点的落点：中心球壳的球面，或某只水母的伞面 / 伞缘 / 触须。
         半径取本体自身的视觉半径（球壳 .47s 贴在光球外缘，水母按 s 归一），
         所以点落在本体「表面」上，而不是被塞进本体里面。 */
      const homeOf = x => {
        const h = x.home;
        if (x.own === 'orb') {
          const R = L.orb.s * .47;
          return [cx + h.u * R * x.fit, cy + h.v * R * x.fit * .96];
        }
        const cur = L.springs?.jelly?.[x.own]?.cur;
        if (!cur) return null;
        // .jelly 盒子是 200×150，s 是它按 200 缩放的宽度：归一化坐标换算成相对水母中心的偏移
        const s = cur.s, hh = s * .75;
        // 越低越靠触须，摆幅越大（伞盖不摆，触须尖摆得最开）
        const sway = reduced || L.paused ? 0 : Math.sin(t * 1.25 + h.v * 4.2 + x.seed * 6.28) * .018 * Math.max(0, (h.v - .42) / .58);
        return [cur.x + (h.u - .5 + sway) * s, cur.y + (h.v - .5) * hh];
      };
      const hover = L.hover;
      const hl = hover ? new Set(graph.nodes.filter(n => n.kind === hover).map(n => n.id)) : null;
      if (hl) for (const {l} of links) { if (hl.has(l.a) && l.kind !== 'contain') hl.add(l.b); }
      const litKeyNow = `${L.stage}|${L.mod || ''}|${L.sel == null ? '' : L.sel}`;
      if (litKeyNow !== litKey) { litKey = litKeyNow; lit = litFor(L.stage, L.mod, L.sel); }
      const grow = reduced ? 1 : Math.min(1, Math.max(0, (t - .35) / 2.2));
      const prog = x => reduced ? 1 : Math.min(1, Math.max(0, (t - .4 - x.d * .32 - x.seed * .35) / .9));
      const pos = x => {
        const p = prog(x), e = 1 - Math.pow(1 - p, 3);
        const home = homeOf(x);
        // 本体还没定位时先收在中心，再沿半径扩到自己的落点（生长动画）
        const hx = home ? home[0] : cx, hy = home ? home[1] : cy;
        const bob = reduced || L.paused ? 0 : Math.sin(t * .9 + x.seed * 6.28) * 1.8;
        return [cx + (hx - cx) * e + bob, cy + (hy - cy) * e + bob * .7, p];
      };
      for (const x of nodes) x.s = pos(x);

      // 光球点亮时的粒子迸发
      if (!reduced && t < 2.2) {
        const k = t / 2.2;
        ctx.globalCompositeOperation = ADD;
        for (const s of sparks) {
          const d = (40 + s.v * 420) * (1 - Math.pow(1 - k, 2.4)) * (L.orb.s / 440);
          const a = Math.max(0, 1 - k) * .9;
          const x = cx + Math.cos(s.a) * d, y = cy + Math.sin(s.a) * d;
          const g = ctx.createLinearGradient(cx + Math.cos(s.a) * d * .6, cy + Math.sin(s.a) * d * .6, x, y);
          g.addColorStop(0, `rgba(${P.spark[0]},0)`); g.addColorStop(1, `rgba(${P.spark[1]},${a})`);
          ctx.strokeStyle = g; ctx.lineWidth = s.s;
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(s.a) * d * .6, cy + Math.sin(s.a) * d * .6); ctx.lineTo(x, y); ctx.stroke();
          ctx.fillStyle = `rgba(${P.spark[2]},${a})`; ctx.beginPath(); ctx.arc(x, y, s.s * .9, 0, 7); ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // 连线
      const visLinks = drawLinks(lit, hl);
      for (const k of visLinks) {
        const [x1, y1, p1] = k.A.s, [x2, y2, p2] = k.B.s;
        const p = Math.min(p1, p2) * grow;
        if (p <= .02) continue;
        const on = lit ? (lit.has(k.l.a) && lit.has(k.l.b)) : !hl || (hl.has(k.l.a) && hl.has(k.l.b));
        let a = (k.l.both ? .32 : k.l.kind === 'wiki' ? .3 : k.l.kind === 'contain' ? .16 : .11) * p * (on ? 1 : lit ? .34 : .25) * (hl && on ? 2.2 : 1) * (lit && on ? 1.6 : 1);
        ctx.strokeStyle = k.l.both ? `rgba(${P.mutual},${a})` : k.l.kind === 'wiki' ? `rgba(${P.wiki},${a})` : `rgba(${P.link},${a})`;
        ctx.lineWidth = k.l.both ? .6 + Math.min(k.l.w, 6) * .22 : .7;
        ctx.beginPath(); ctx.moveTo(x1, y1);
        if (k.l.both) { const mx = (x1 + x2) / 2 + (y2 - y1) * .12, my = (y1 + y2) / 2 - (x2 - x1) * .12; ctx.quadraticCurveTo(mx, my, x2, y2); }
        else ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // 神经脉冲：单向连接只朝出链方向，双向连接往返传递。
      if (!reduced && !L.paused && grow > .6) {
        ctx.globalCompositeOperation = ADD;
        for (const k of visLinks) {
          if (k.l.kind === 'contain' || k.l.kind === 'tag') continue;
          const on = lit ? (lit.has(k.l.a) && lit.has(k.l.b)) : !hl || (hl.has(k.l.a) && hl.has(k.l.b));
          const speed = k.l.both ? .16 : .12;
          const lanes = k.l.both ? [0, 1] : [0];
          for (const lane of lanes) {
            const u = ((t * speed + k.seed + lane * .5) % 1);
            const fwd = lane === 0 ? (k.l.s === k.l.a) : !(k.l.s === k.l.a);
            const [x1, y1] = fwd ? k.A.s : k.B.s, [x2, y2] = fwd ? k.B.s : k.A.s;
            let x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u;
            if (k.l.both) { const mx = (k.A.s[0] + k.B.s[0]) / 2 + (k.B.s[1] - k.A.s[1]) * .12, my = (k.A.s[1] + k.B.s[1]) / 2 - (k.B.s[0] - k.A.s[0]) * .12; const uu = fwd ? u : 1 - u; x = (1 - uu) ** 2 * k.A.s[0] + 2 * (1 - uu) * uu * mx + uu * uu * k.B.s[0]; y = (1 - uu) ** 2 * k.A.s[1] + 2 * (1 - uu) * uu * my + uu * uu * k.B.s[1]; }
            const a = Math.sin(u * Math.PI) * (on ? .95 : lit ? .3 : .2);
            const g = ctx.createRadialGradient(x, y, 0, x, y, 6);
            const c = k.l.both ? (lane ? P.mutualIn : P.mutual) : P.pulseOne;
            g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`);
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
          }
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // 节点
      for (const x of (lit ? nodes : hubs)) {
        const [px, py, p] = x.s;
        if (p <= 0) continue;
        const on = lit ? lit.has(x.n.id) : !hl || hl.has(x.n.id);
        const color = KINDS[x.n.kind].color;
        // 每个点的亮度直接取水母素材该处原本的亮度（伞盖亮核、触须根部亮，伞缘与触须末端暗），
        // 所以点阵自己就带着水母的明暗层次，不需要靠视频打光。
        const lum = x.home.w == null ? 1 : .30 + .70 * x.home.w;
        const a = p * (on ? 1 : lit ? .34 : .26) * .46 * lum;
        // 水母触须段（v 偏下）再淡一点，伞盖保持最亮
        const tail = x.own === 'orb' ? 1 : 1 - .28 * Math.max(0, (x.home.v - .55) / .45);
        const r = x.r * (hl && on ? 1.35 : lit && on ? 1.3 : 1) * x.dot * tail * (.72 + .55 * lum);
        ctx.globalAlpha = a;
        ctx.globalCompositeOperation = ADD;
        // 光晕只留 1.7 倍半径、透明度不到三成，点才分得开
        const g = ctx.createRadialGradient(px, py, 0, px, py, r * 1.7);
        g.addColorStop(0, color + P.glow); g.addColorStop(1, color + '00');
        ctx.globalAlpha = a * .3;
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, r * 1.7, 0, 7); ctx.fill();
        ctx.globalAlpha = a;
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, r * .7, 0, 7); ctx.fill();
        if (x.n.kind === 'ghost') { ctx.setLineDash([2, 2]); ctx.strokeStyle = color; ctx.lineWidth = .6; ctx.beginPath(); ctx.arc(px, py, r * 1.3, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
        const named = L.stage === 'hub'
          ? p > .9 && (hl ? on && x.n.kind !== 'tag' : x.n.kind === 'concept')
          : lit ? (L.stage === 'note' ? x.n.id === L.sel : on && lit.size <= 24) : false;
        if (named) {
          ctx.globalAlpha = a * (hl || lit ? .9 : .42);
          ctx.fillStyle = P.label; ctx.font = `${hl || lit ? 11 : 10}px -apple-system, "PingFang SC", sans-serif`;
          ctx.fillText((x.n.short || x.n.title).slice(0, 14), px + r + 5, py + 3.5);
        }
        ctx.globalAlpha = 1;
      }
    };
    // 每帧先排好下一帧再绘制：某一帧出错也不会让背景网络停住
    let warned = false;
    const frame = now => { raf = requestAnimationFrame(frame); try { draw(now); } catch (err) { if (!warned) { warned = true; console.error(err); } } };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [graph, layout, live, reduced]);
  return <canvas ref={ref} className="network-canvas" aria-hidden="true"/>;
}
