import React, {useEffect, useMemo, useState} from 'react';
import {KINDS, CONTENT, MODULES, neighbors, latent, askGraph, LINK_KINDS, LINK_EN} from './graph';
import {Icon} from './icons';
import {FALLBACK, fmtNum, fmtPct, fmtUnit, postAdoptRate, postEngageRate, postFollowRate, toMetric} from './data/tdb.js';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Count({value, decimals = 0, suffix = ''}) {
  // 数字出口唯一化：非有限值（null / undefined / NaN / ±Infinity）一律落 '—'，
  // 且此时不挂单位，避免出现 '—%' 这种半截文本。
  const target = toMetric(value);
  const [v, setV] = useState(reducedMotion() ? target : 0);
  useEffect(() => {
    if (target == null || reducedMotion()) { setV(target); return; }
    let raf; const t0 = performance.now();
    // rAF 的时间戳可能早于调度时的 performance.now()（同一帧内先排队的回调拿帧起点），
    // 直接算 (now - t0) / 1000 会得到负进度，缓动后渲染出负数与 -0。下界必须夹到 0。
    const run = now => { const p = Math.max(0, Math.min(1, (now - t0) / 1000)); setV(target * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(run); };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return <>{fmtNum(v, decimals)}{target != null && suffix}</>;
}

function Bars({bars}) {
  const vals = bars.map(b => toMetric(b.v) ?? 0);
  const max = Math.max(...vals, 1e-6);
  return <div className="bars" aria-hidden="true">{bars.map((b, i) => <i key={i} className={b.on ? 'on' : ''} title={b.label} style={{'--h': Math.max(.06, vals[i] / max), animationDelay: 120 + i * 28 + 'ms'}}/>)}</div>;
}

function Metric({label, en, value, decimals = 1, suffix = '%', level, delta, deltaEn, bars}) {
  return <section className="an-metric">
    <header><span>{label} <em>{en}</em></span>{level && <b className={`lvl lvl-${level[2]}`}>{level[0]} <em>{level[1]}</em></b>}</header>
    <div className="an-metric-body">
      <strong><Count value={value} decimals={decimals} suffix={suffix}/></strong>
      {typeof delta === 'string' && delta && <small className={delta.startsWith('-') ? 'down' : 'up'}>{delta}<em>{deltaEn}</em></small>}
      <Bars bars={bars}/>
    </div>
  </section>;
}

function Tiles({tiles}) {
  return <div className="an-tiles">{tiles.map(([icon, v, zh, en, d], i) => <div className="an-tile" key={zh} style={{animationDelay: 200 + i * 70 + 'ms'}}>
    <span className="t-icon"><Icon name={icon} size={16}/></span>
    <strong>{toMetric(v) != null ? <Count value={v} decimals={d || 0}/> : typeof v === 'string' ? v : FALLBACK}</strong>
    <p>{zh}<em>{en}</em></p>
  </div>)}</div>;
}

function Chip({graph, id, onGo, sub}) {
  const n = graph.index.get(id);
  if (!n) return null;
  const go = CONTENT.has(n.kind) || n.kind === 'concept';
  const body = <>{n.short || n.title}{sub && <small>{sub}</small>}</>;
  return go ? <button className="chip" style={{'--kc': KINDS[n.kind].color}} onClick={() => onGo(id)}>{body}</button>
    : <span className={`chip static ${n.kind === 'ghost' ? 'ghost' : ''}`} style={{'--kc': KINDS[n.kind].color}}>{body}</span>;
}

function Links({graph, node, onGo}) {
  const nb = useMemo(() => neighbors(graph, node.id), [graph, node.id]);
  const lat = useMemo(() => latent(graph, node.id).slice(0, 6), [graph, node.id]);
  const groups = [
    ['双向', 'Mutual', '⇄', nb.mutual.sort((a, b) => b.link.w - a.link.w), l => l.link.kind === 'resonance' ? `${l.link.w} 个人物` : LINK_KINDS[l.link.kind]],
    ['出链', 'Outgoing', '→', nb.out, l => LINK_EN[l.link.kind]],
    ['反链', 'Backlinks', '←', nb.back, l => LINK_EN[l.link.kind]],
    ['二度关联', 'Latent', '⋯', lat, l => 'via ' + l.via.slice(0, 2).join('、')]
  ].filter(g => g[3].length);
  return <section className="an-section">
    <h3>双向链接 <em>Bidirectional links</em></h3>
    {groups.map(([zh, en, arrow, list, sub]) => <div className="link-group" key={zh}>
      <p><i>{arrow}</i>{zh} <em>{en}</em><b>{list.length}</b></p>
      <div className="chip-row">{list.slice(0, 14).map(l => <Chip key={l.id} graph={graph} id={l.id} onGo={onGo} sub={sub(l)}/>)}{list.length > 14 && <span className="chip static more">+{list.length - 14}</span>}</div>
    </div>)}
  </section>;
}

function Insights({items}) {
  if (!items.length) return null;
  return <section className="an-section">
    <h3><Icon name="spark" size={14}/>图谱分析 <em>Graph insights</em></h3>
    {items.map(([title, en, text, tone], i) => <article key={i} className={`insight tone-${tone || 'info'}`} style={{animationDelay: 380 + i * 90 + 'ms'}}>
      <h4>{title} <em>{en}</em></h4><p>{text}</p>
    </article>)}
  </section>;
}

function AskBox({graph, node, onGo}) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  return <div className="an-ask">
    {res && <div className="an-ask-res">{res.map((c, i) => <div key={i} className={`ask-card mini tone-${c.tone}`}>
      <h4>{c.title} <em>{c.en}</em></h4><p>{c.text}</p>
      {c.items?.length > 0 && <div className="chip-row">{c.items.slice(0, 6).map(id => <Chip key={id} graph={graph} id={id} onGo={onGo}/>)}</div>}
    </div>)}</div>}
    <form onSubmit={e => { e.preventDefault(); if (q.trim()) setRes(askGraph(graph, q, node.id)); }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="追问这条内容… Ask about this memory" aria-label="追问这条内容"/>
      <button aria-label="提交"><Icon name="send" size={15}/></button>
    </form>
    <div className="an-ask-foot"><span><Icon name="agent" size={13}/>我的图谱 <em>My graph</em></span><span><Icon name="spark" size={13}/>本地分析 <em>Local analysis</em></span></div>
  </div>;
}

const sharedConcepts = (a, b) => (a.shared || []).filter(x => (b.shared || []).includes(x));

function analyze(graph, node) {
  const C = graph.nodes.filter(n => CONTENT.has(n.kind));
  const nb = neighbors(graph, node.id);
  const d = {out: node.out - node.mutual, back: node.in - node.mutual, both: node.mutual};
  const top = [...nb.mutual].sort((a, b) => b.link.w - a.link.w)[0];
  const partner = top && graph.index.get(top.id);
  const resonance = partner ? [['双向共振最强', 'Strongest resonance', `与「${partner.short || partner.title}」互相呼应，共同提及：${sharedConcepts(node, partner).join('、') || LINK_KINDS[top.link.kind]}。`, 'gold']] : [];
  const connectivity = () => {
    const pct = 100 * C.filter(c => c.deg <= node.deg).length / Math.max(1, C.length);
    const avg = C.reduce((s, c) => s + c.deg, 0) / Math.max(1, C.length);
    const diff = node.deg - avg;
    return {label: '连接度', en: 'Connectivity', value: pct, decimals: 0, level: pct >= 80 ? ['枢纽', 'Hub', 'high'] : pct >= 50 ? ['活跃', 'Active', 'mid'] : ['边缘', 'Edge', 'low'],
      delta: `${diff >= 0 ? '+' : ''}${fmtNum(diff, 1)} 条`, deltaEn: diff >= 0 ? 'above average' : 'below average',
      bars: [...C].sort((a, b) => a.deg - b.deg).map(c => ({v: c.deg, on: c.id === node.id, label: c.short}))};
  };

  if (node.kind === 'post') {
    const P = C.filter(n => n.kind === 'post').sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const p = node.post;
    // 所有比率走 data/tdb.js 的派生函数：分母为 0 / null / 非有限值 → null，界面落「—」，
    // 绝不产出 NaN / Infinity（单测见 data/__tests__/analysisMetrics.test.ts）。
    const rate = x => postAdoptRate(x.post);
    const r = rate(node), others = P.filter(x => x !== node).map(rate).filter(x => x != null);
    const avg = others.length ? others.reduce((s, x) => s + x, 0) / others.length : null;
    const diff = r != null && avg != null ? r - avg : null;
    const rank = [...P].sort((a, b) => (toMetric(b.post.views) ?? 0) - (toMetric(a.post.views) ?? 0)).indexOf(node) + 1;
    const engage = postEngageRate(p);
    const followRate = postFollowRate(p);
    const ideas = latent(graph, node.id).filter(x => graph.index.get(x.id).kind === 'idea');
    return {
      badge: ['已收录', 'Collected'], status: `记于 First recorded ${p.date} · ${node.tags.length} 个标签 tags`,
      action: ['查看原子记忆', 'Open atomic', {type: 'page', page: 'library', id: p.id}],
      // r 为 null（召回为 0 / 无数据）时不判档：给 null 让 Metric 不渲染等级，
      // 不能落到「低」——那等于宣称「采纳率低」，而事实是「没有数据」。
      metric: {label: '采纳率', en: 'Adopt rate', value: r, level: r == null ? null : r >= 6 ? ['高', 'High', 'high'] : r >= 3 ? ['中', 'Moderate', 'mid'] : ['低', 'Low', 'low'],
        delta: diff == null ? null : `${diff >= 0 ? '+' : ''}${fmtNum(diff, 1)}%`, deltaEn: 'vs. other atoms', bars: P.map(x => ({v: rate(x), on: x === node, label: x.short}))},
      tiles: [['eye', p.views, '召回', 'Recalls'], ['save', p.saves, '采纳', 'Adopted'], ['user', p.follows ?? FALLBACK, '涨粉', 'Follows'], ['link', d.both, '双向共振', 'Mutual']],
      all: [['曝光', 'Impressions', fmtNum(p.impressions)], ['封面点击率', 'CTR', fmtPct(p.ctr)], ['平均停留', 'Avg. dwell', fmtUnit(p.duration, 's')], ['点赞', 'Likes', fmtNum(p.likes)], ['评论', 'Comments', fmtNum(p.comments)], ['分享', 'Shares', fmtNum(p.shares)], ['互动率', 'Engagement', fmtPct(engage == null ? null : engage * 100)], ['涨粉转化', 'Follow rate', fmtUnit(followRate == null ? null : followRate * 1000, '‰')]],
      insights: [
        ['表现排名', 'Ranking', diff == null
          ? `召回第 ${rank}/${P.length} 名；暂无足够数据比对采纳率均值。`
          : `召回第 ${rank}/${P.length} 名；采纳率${diff >= 0 ? '高于' : '低于'}其他原子记忆均值 ${fmtNum(Math.abs(diff), 1)} 个百分点。`, diff != null && diff >= 0 ? 'gold' : 'info'],
        ...resonance,
        ...(ideas.length ? [['可延伸核心记忆', 'Next cores', ideas.slice(0, 2).map(x => `「${graph.index.get(x.id).short}」（共享：${x.via.join('、')}）`).join('；'), 'info']] : []),
        ...(p.updated ? [['数据时点', 'Snapshot', p.updated, 'muted']] : [['数据时点', 'Snapshot', '读取时累计值，缺失项保留为「—」。', 'muted']])
      ]
    };
  }
  if (node.kind === 'note') {
    const ghosts = nb.out.filter(x => graph.index.get(x.id).kind === 'ghost');
    return {
      badge: ['场景记忆', 'Scene'], status: node.path,
      action: ['阅读全文', 'Read scene', {type: 'read', id: node.id}],
      metric: connectivity(),
      tiles: [['outlink', d.out, '出链', 'Outgoing'], ['back', d.back, '反链', 'Backlinks'], ['link', d.both, '双向共振', 'Mutual'], ['file', (node.body || '').length, '字数', 'Chars']],
      insights: [...resonance,
        ...(ghosts.length ? [['未点亮的双链', 'Unlit links', `${ghosts.length} 个 [[双链]] 指向尚未出现的场景记忆：${ghosts.slice(0, 3).map(x => graph.index.get(x.id).short).join('、')}${ghosts.length > 3 ? ' 等' : ''}。`, 'warn']] : []),
        ['提及人物', 'Persons', node.shared.length ? node.shared.join('、') : '正文没有命中人物词。', 'info']]
    };
  }
  if (node.kind === 'idea') {
    const I = C.filter(n => n.kind === 'idea');
    const reach = x => 100 * latent(graph, x.id).length / Math.max(1, C.length - 1);
    const lat = latent(graph, node.id);
    const posts = lat.filter(x => graph.index.get(x.id).kind === 'post');
    const notes = lat.filter(x => graph.index.get(x.id).kind === 'note').length + nb.mutual.filter(x => graph.index.get(x.id).kind === 'note').length;
    const hasDraft = [...nb.out, ...nb.back, ...nb.mutual].some(x => graph.index.get(x.id).kind === 'draft');
    return {
      badge: [`优先级 ${node.idea.priority}`, 'Priority'], status: `${node.idea.status} · ${node.idea.platform}`,
      action: hasDraft ? ['打开原文', 'Open utterance', {type: 'ideaToDraft', idea: node.idea}] : ['转为原文', 'To utterance', {type: 'ideaToDraft', idea: node.idea}],
      action2: ['编辑核心记忆', 'Edit', {type: 'editIdea', idea: node.idea}],
      metric: {label: '延伸潜力', en: 'Reach', value: reach(node), decimals: 0, level: posts.length >= 2 ? ['强', 'Strong', 'high'] : posts.length ? ['中', 'Fair', 'mid'] : ['弱', 'Weak', 'low'],
        delta: `${posts.length} 条原子记忆`, deltaEn: 'related atoms', bars: I.map(x => ({v: reach(x), on: x === node, label: x.short}))},
      tiles: [['concept', node.shared.length, '提及人物', 'Persons'], ['works', posts.length, '关联原子记忆', 'Atoms'], ['methods', notes, '关联场景记忆', 'Scenes'], ['draft', hasDraft ? 1 : 0, '对话原文', 'Utterance']],
      insights: [
        ['记忆备注', 'Brief', node.idea.note || '还没有备注。', 'info'],
        ...(posts.length ? [['可以延伸的原子记忆', 'Builds on', posts.slice(0, 3).map(x => `「${graph.index.get(x.id).short}」`).join('、') + ` · 共享：${[...new Set(posts.flatMap(x => x.via))].join('、')}`, 'gold']] : []),
        ...resonance
      ]
    };
  }
  if (node.kind === 'draft') {
    const src = [...nb.out, ...nb.mutual].find(x => graph.index.get(x.id).kind === 'idea');
    return {
      badge: ['正在写', 'Writing'], status: src ? `来自核心记忆「${graph.index.get(src.id).short}」` : '独立对话原文 · Standalone',
      action: ['继续写作', 'Continue', {type: 'page', page: 'drafts', id: node.draft.id}],
      metric: connectivity(),
      tiles: [['file', (node.body || '').length, '字数', 'Chars'], ['idea', src ? 1 : 0, '来源核心记忆', 'Source'], ['concept', node.shared.length, '提及人物', 'Persons'], ['link', graph.links.filter(l => l.kind === 'wiki' && l.s === node.id).length, '双链', 'Wikilinks']],
      insights: [...resonance, ['提及人物', 'Persons', node.shared.length ? node.shared.join('、') : '正文还没有命中人物词，可以在原文台用 [[ ]] 链接场景记忆。', 'info']]
    };
  }
  // concept
  const K = graph.nodes.filter(n => n.kind === 'concept');
  const who = nb.back.map(x => graph.index.get(x.id));
  const count = k => who.filter(n => n.kind === k).length;
  const ids = new Set(who.map(n => n.id));
  const inner = graph.links.filter(l => l.kind === 'resonance' && ids.has(l.a) && ids.has(l.b)).length;
  const co = K.filter(k => k !== node).map(k => [k, graph.links.filter(l => l.kind === 'mention' && l.t === k.id && ids.has(l.s)).length]).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return {
    badge: ['人物', 'Person'], status: `被 ${who.length} 条内容提及 · mentioned by ${who.length}`,
    metric: {label: '覆盖率', en: 'Coverage', value: 100 * who.length / Math.max(1, C.length), decimals: 0, level: who.length >= 5 ? ['核心', 'Core', 'high'] : who.length >= 3 ? ['常用', 'Common', 'mid'] : ['少见', 'Rare', 'low'],
      delta: `${who.length}/${C.length}`, deltaEn: 'notes', bars: [...K].sort((a, b) => a.in - b.in).map(k => ({v: k.in, on: k === node, label: k.title}))},
    tiles: [['works', count('post'), '原子记忆', 'Atoms'], ['methods', count('note'), '场景记忆', 'Scenes'], ['idea', count('idea'), '核心记忆', 'Cores'], ['draft', count('draft'), '对话原文', 'Utterance']],
    insights: [
      ['内部共振', 'Inner resonance', `提及「${node.title}」的内容之间形成 ${inner} 组双向共振。`, inner ? 'gold' : 'info'],
      ['常一起出现', 'Co-occurs with', co.filter(x => x[1]).map(([k, n]) => `${k.title}（${n}）`).join('、') || '暂无', 'info']
    ]
  };
}

export function Analysis({graph, node, module, onGo, onAction, onClose}) {
  const a = useMemo(() => analyze(graph, node), [graph, node]);
  const color = KINDS[node.kind].color;
  return <div className="analysis glass" style={{'--kc': color}} role="region" aria-label={`${node.title} 的分析`}>
    <p className="an-float">分析概览 <em>Analysis overview</em> · {module?.title} {module?.en}</p>
    <div className="an-scroll">
      <header className="an-head">
        <span className="an-cat"><span className="an-cat-icon"><Icon name={module?.icon || 'file'} size={15}/></span>{module?.title}<em>{module?.en}</em></span>
        <button className="icon-btn" onClick={onClose} aria-label="关闭分析"><Icon name="close" size={15}/></button>
      </header>
      <div className="an-title-row">
        <div>
          <h2>{node.short || node.title}</h2>
          {node.short && node.short !== node.title && <p className="an-full">{node.title}</p>}
        </div>
        {node.cover && <img className="an-cover" src={node.cover} alt=""/>}
      </div>
      <div className="an-status">
        <span className="badge">{a.badge[0]} <em>{a.badge[1]}</em></span>
        <p>{a.status}</p>
        <div className="an-actions">
          {a.action2 && <button className="an-explore ghost" onClick={() => onAction(a.action2[2])}>{a.action2[0]} <em>{a.action2[1]}</em></button>}
          {a.action && <button className="an-explore" onClick={() => onAction(a.action[2])}>{a.action[0]} <em>{a.action[1]}</em><Icon name="chevron" size={13}/></button>}
        </div>
      </div>
      <Metric {...a.metric}/>
      <Tiles tiles={a.tiles}/>
      {a.all && <section className="an-section"><h3>全部指标 <em>All metrics</em></h3><div className="an-all">{a.all.map(([zh, en, v]) => <div key={zh}><span>{zh}<em>{en}</em></span><b>{v}</b></div>)}</div></section>}
      <Insights items={a.insights}/>
      {node.tags?.length > 0 && <section className="an-section"><h3>标签 <em>Tags</em></h3><div className="chip-row">{node.tags.map(t => <span key={t} className="chip static" style={{'--kc': KINDS.tag.color}}>#{t}</span>)}</div></section>}
      <Links graph={graph} node={node} onGo={onGo}/>
    </div>
    <AskBox graph={graph} node={node} onGo={onGo}/>
  </div>;
}
