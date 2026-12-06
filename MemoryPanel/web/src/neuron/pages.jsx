import React, {useEffect, useMemo, useRef, useState} from 'react';
import {KINDS, CONTENT, MODULES, neighbors, latent, LINK_EN} from './graph';
import {Icon} from './icons';
import {Analysis, Count} from './Analysis';
import {snapshot} from './data';
import {posts} from './works';
import {T} from './theme';

const fmt = v => v == null ? '—' : Number(v).toLocaleString('zh-CN');

export function PageHead({zh, en, sub, subEn, children}) {
  return <header className="page-head">
    <div><p className="eyebrow">{en.toUpperCase()} <span>{zh}</span></p><h1>{sub}</h1><p className="page-sub">{subEn}</p></div>
    {children && <div className="page-head-actions">{children}</div>}
  </header>;
}

// —— 记忆库 Library ——
/* posts 可按 prop 覆盖（远端数据），缺省回落 works.js 的 sample，保证直接调用/既有渲染不炸。 */
export function Library({graph, selected, setSelected, onGo, onAction, posts: list = posts}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('date');
  const rate = p => p.views ? p.saves / p.views : -1;
  const rows = list.filter(p => p.title.toLowerCase().includes(q.toLowerCase())).sort((a, b) =>
    sort === 'date' ? String(b.date).localeCompare(String(a.date)) : sort === 'rate' ? rate(b) - rate(a) : (b[sort] ?? -1) - (a[sort] ?? -1));
  const order = [...list].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const node = graph.index.get('post:' + selected) || graph.index.get('post:' + rows[0]?.id);
  const total = list.reduce((s, p) => s + p.views, 0);
  const max = Math.max(...list.map(p => p.views));
  const kpis = [['已收录', 'Collected', list.length], ['关联人物', 'Persons', snapshot.followers], ['累计召回', 'Total recalls', total], ['已知采纳', 'Known adopted', list.reduce((s, p) => s + (p.follows ?? 0), 0)]];
  return <div className="page page-library">
    <PageHead zh="记忆库" en="Library" sub="每一条，都留下回响。" subEn="Every piece leaves an echo — metrics and links side by side."/>
    <section className="kpi-band glass">{kpis.map(([zh, en, v]) => <div key={zh}><span>{zh} <em>{en}</em></span><strong><Count value={v}/></strong></div>)}</section>
    <div className="library-layout">
      <section className="works-col">
        <div className="toolbar-row">
          <label className="search"><Icon name="search" size={15}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索原子记忆… Search atoms" aria-label="搜索原子记忆"/></label>
          <div className="seg" role="group" aria-label="排序">{[['date', '最新', 'Latest'], ['views', '召回', 'Recalls'], ['rate', '采纳率', 'Adopt rate'], ['follows', '采纳', 'Adopted']].map(([k, zh, en]) => <button key={k} className={sort === k ? 'active' : ''} onClick={() => setSort(k)}>{zh}<em>{en}</em></button>)}</div>
        </div>
        <div className="works-grid">{rows.map((p, i) => {
          const n = graph.index.get('post:' + p.id);
          const on = node?.id === n?.id;
          return <button key={p.id} className={`work-card ${on ? 'active' : ''}`} onClick={() => setSelected(p.id)} style={{animationDelay: i * 60 + 'ms'}}>
            <span className="wc-cover">{n?.cover ? <img src={n.cover} alt="" loading="lazy"/> : <span className="wc-fallback" style={{'--h': (order.indexOf(p) * 47) % 360}}><b>{p.title}</b><small>{n?.media === 'video' ? '视频 · Video' : '图文 · Post'}</small></span>}<span className="wc-index">#{String(order.indexOf(p) + 1).padStart(2, '0')}</span></span>
            <span className="wc-body">
              <span className="wc-date">{p.date.slice(0, 10)} · {n?.tags?.length ?? 0} tags</span>
              <span className="wc-title">{p.title}</span>
              <span className="wc-bar"><i style={{'--w': p.views / max}}/></span>
              <span className="wc-stats"><span>召回<em>Recalls</em><b>{fmt(p.views)}</b></span><span>采纳<em>Adopted</em><b>{fmt(p.saves)}</b></span><span>⇄<em>Mutual</em><b>{n?.mutual ?? 0}</b></span></span>
            </span>
          </button>;
        })}</div>
        {!rows.length && <div className="empty"><Icon name="search" size={30}/><p>没有找到这条原子记忆 <em>No match</em></p><button className="pill" onClick={() => setQ('')}>清空搜索 <em>Clear</em></button></div>}
        {!list.length && <p className="empty-line">还没有原子记忆 <em>No atoms yet</em></p>}
        <p className="source-line"><Icon name="info" size={13}/>{list.length} 条原子记忆均为{snapshot.source}；「—」表示未提供 <em>Not provided</em>。</p>
      </section>
      {node && <aside className="library-analysis" key={node.id}><Analysis graph={graph} node={node} module={MODULES[0]} onGo={onGo} onAction={onAction} onClose={() => setSelected(null)}/></aside>}
    </div>
  </div>;
}

// —— 原文台 Log ——
export function MiniGraph({graph, node}) {
  const nb = neighbors(graph, node.id);
  const all = [...nb.mutual.map(x => ({...x, dir: 'both'})), ...nb.out.map(x => ({...x, dir: 'out'})), ...nb.back.map(x => ({...x, dir: 'in'}))].slice(0, 16);
  const R = 92, C = 120;
  return <svg className="mini-graph" viewBox="0 0 240 240" role="img" aria-label={`${all.length} 条连接`}>
    <defs><radialGradient id="mg-core"><stop offset="0" stopColor={T.mini.glow0}/><stop offset=".5" stopColor={T.mini.core}/><stop offset="1" stopColor={T.mini.core} stopOpacity="0"/></radialGradient></defs>
    {all.map((x, i) => {
      const a = i / Math.max(all.length, 1) * Math.PI * 2 - Math.PI / 2, n = graph.index.get(x.id);
      const px = C + Math.cos(a) * R, py = C + Math.sin(a) * R;
      return <g key={x.id} style={{'--d': i * 60 + 'ms'}} className={`mg-link dir-${x.dir}`}>
        <line x1={C} y1={C} x2={px} y2={py} stroke={x.dir === 'both' ? T.mini.mutual : KINDS[n.kind].color}/>
        <circle cx={px} cy={py} r={n.kind === 'ghost' ? 3.5 : 4.5} fill={n.kind === 'ghost' ? 'none' : KINDS[n.kind].color} stroke={KINDS[n.kind].color} strokeDasharray={n.kind === 'ghost' ? '2 2' : undefined}/>
        {x.dir !== 'in' && <circle r="2.2" fill={T.mini.pulseOut} className="mg-pulse"><animateMotion dur={2 + i % 3 * .4 + 's'} repeatCount="indefinite" path={`M${C},${C} L${px},${py}`}/></circle>}
        {x.dir !== 'out' && <circle r="2" fill={T.mini.pulseIn} className="mg-pulse"><animateMotion dur={2.4 + i % 2 * .5 + 's'} repeatCount="indefinite" path={`M${px},${py} L${C},${C}`}/></circle>}
      </g>;
    })}
    <circle cx={C} cy={C} r="26" fill="url(#mg-core)"/>
    <circle cx={C} cy={C} r="8" fill={T.mini.dot}/>
  </svg>;
}

export function Drafts({graph, drafts, setDrafts, active, setActive, onNew, onDelete, onGo, posts: list = posts}) {
  const draft = drafts.find(d => d.id === active) || drafts[0];
  const area = useRef(null);
  const [suggest, setSuggest] = useState(null);
  const [pick, setPick] = useState(0);
  const change = (key, value) => setDrafts(drafts.map(d => d.id === draft.id ? {...d, [key]: value} : d));
  const titles = useMemo(() => graph.nodes.filter(n => CONTENT.has(n.kind) && n.id !== 'draft:' + draft?.id).map(n => ({id: n.id, title: n.path?.split('/').pop().replace(/\.md$/, '') || n.title, short: n.short || n.title, kind: n.kind})), [graph, draft?.id]);
  const check = el => {
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/\[\[([^\]\n]*)$/);
    if (!m) { setSuggest(null); return; }
    const q = m[1].toLowerCase();
    const list = titles.filter(t => t.title.toLowerCase().includes(q) || t.short.toLowerCase().includes(q)).slice(0, 7);
    setSuggest({q: m[1], start: el.selectionStart - m[1].length, list}); setPick(0);
  };
  const insert = t => {
    const el = area.current, s = suggest.start, e = el.selectionStart;
    const value = el.value.slice(0, s) + t.title + ']]' + el.value.slice(e).replace(/^\]\]/, '');
    change('body', value); setSuggest(null);
    requestAnimationFrame(() => { el.focus(); const pos = s + t.title.length + 2; el.setSelectionRange(pos, pos); });
  };
  const node = draft && graph.index.get('draft:' + draft.id);
  const nb = node ? neighbors(graph, node.id) : null;
  const wiki = node ? graph.links.filter(l => l.kind === 'wiki' && l.s === node.id).map(l => graph.index.get(l.t)) : [];
  return <div className="page page-drafts">
    <PageHead zh="原文台" en="Log" sub="把对话，写回原文。" subEn="Write with [[links]] — every link grows a backlink.">
      <button className="pill primary" onClick={() => onNew()}><Icon name="plus" size={15}/>新建原文 <em>New utterance</em></button>
    </PageHead>
    <div className="drafts-layout">
      <aside className="draft-list glass">
        <h3>我的原文 <em>My log</em><b>{drafts.length}</b></h3>
        {drafts.map(d => <button key={d.id} className={d.id === draft?.id ? 'active' : ''} onClick={() => setActive(d.id)}>
          <i/><span>{d.title || '未命名原文'}<small>{(d.body || '').length} 字 chars · {graph.index.get('draft:' + d.id)?.deg || 0} 连接 links</small></span>
        </button>)}
        {!drafts.length && <p className="empty-line">还没有原文 <em>No utterances yet</em></p>}
      </aside>
      {draft ? <section className="editor glass">
        <div className="editor-meta"><span>03-原文台 / 正在记录 <em>Writing</em></span><span><Icon name="check" size={13}/>已保存到此浏览器 <em>Saved locally</em></span></div>
        <input className="editor-title" value={draft.title} onChange={e => change('title', e.target.value)} placeholder="给这条原文一个标题 Title" aria-label="原文标题"/>
        <div className="editor-area">
          <textarea ref={area} value={draft.body} aria-label="原文正文" placeholder="开始记录… 输入 [[ 链接到其他场景记忆 Type [[ to link a scene"
            onChange={e => { change('body', e.target.value); check(e.target); }} onClick={e => check(e.target)}
            onKeyDown={e => {
              if (!suggest?.list.length) return;
              if (e.key === 'ArrowDown') { e.preventDefault(); setPick((pick + 1) % suggest.list.length); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setPick((pick - 1 + suggest.list.length) % suggest.list.length); }
              else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); insert(suggest.list[pick]); }
              else if (e.key === 'Escape') setSuggest(null);
            }}/>
          {suggest && <div className="suggest glass" role="listbox" aria-label="链接建议">
            <p>链接到场景记忆 <em>Link to scene</em>{suggest.q && <> · “{suggest.q}”</>}</p>
            {suggest.list.map((t, i) => <button key={t.id} role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''} onMouseDown={e => { e.preventDefault(); insert(t); }} style={{'--kc': KINDS[t.kind].color}}><i/>{t.short}<small>{KINDS[t.kind].label} {KINDS[t.kind].en}</small></button>)}
            {!suggest.list.length && <span className="none">没有匹配，将成为未点亮的场景记忆 <em>Will be unlit</em></span>}
          </div>}
        </div>
        <footer className="editor-foot">
          <span>{(draft.body || '').length} 字 <em>chars</em> · {wiki.length} 个双链 <em>wikilinks</em></span>
          <button className="pill ghost danger" onClick={() => onDelete(draft.id)}><Icon name="trash" size={14}/>删除 <em>Delete</em></button>
        </footer>
      </section> : <section className="editor glass empty"><p>新建一条原文开始记录 <em>Create a log entry to begin</em></p></section>}
      {node && <aside className="draft-links glass">
        <h3><Icon name="pulse" size={15}/>神经连接 <em>Neural links</em></h3>
        <MiniGraph graph={graph} node={node}/>
        <div className="dl-legend"><span><i className="out"/>出链 <em>Out</em> {nb.out.length}</span><span><i className="in"/>反链 <em>In</em> {nb.back.length}</span><span><i className="both"/>双向 <em>Mutual</em> {nb.mutual.length}</span></div>
        {[['[[双链]]', 'Wikilinks', wiki.map(n => n.id)], ['提及人物', 'Persons', nb.out.filter(x => graph.index.get(x.id).kind === 'concept').map(x => x.id)], ['双向共振', 'Resonance', nb.mutual.map(x => x.id)], ['反链 · 来源', 'Backlinks', nb.back.map(x => x.id)]].filter(g => g[2].length).map(([zh, en, ids]) => <div className="dl-group" key={zh}>
          <p>{zh} <em>{en}</em></p>
          <div className="chip-row">{ids.map(id => { const n = graph.index.get(id); const go = CONTENT.has(n.kind) || n.kind === 'concept'; return go ? <button key={id} className="chip" style={{'--kc': KINDS[n.kind].color}} onClick={() => onGo(id)}>{n.short || n.title}</button> : <span key={id} className={`chip static ${n.kind === 'ghost' ? 'ghost' : ''}`} style={{'--kc': KINDS[n.kind].color}}>{n.short || n.title}</span>; })}</div>
        </div>)}
        {!node.deg && <p className="empty-line">写下内容或 [[链接]] 后，这里会长出连接。<em>Links appear as you write.</em></p>}
      </aside>}
    </div>
  </div>;
}

// —— 核心池 Cores ——
const LANES = [['待写', 'To write'], ['待扩展', 'To expand'], ['已转草稿', 'Drafted']];
// status 是数据契约值（sample.js 原样），展示层按词表换名：草稿 → 原文
const LANE_ZH = {待写: '待写', 待扩展: '待扩展', 已转草稿: '已转原文'};
const PRI = {高: ['High', 'high'], 中: ['Medium', 'mid'], 低: ['Low', 'low']};

export function Ideas({graph, ideas, onEdit, onNew, onGraph, posts: list = posts}) {
  return <div className="page page-ideas">
    <PageHead zh="核心池" en="Cores" sub="下一条，从这里开始。" subEn="Core memories linked to what you have already saved.">
      <button className="pill primary" onClick={onNew}><Icon name="plus" size={15}/>添加核心记忆 <em>New core</em></button>
    </PageHead>
    <div className="lanes">{LANES.map(([zh, en], li) => {
      const list = ideas.filter(i => i.status === zh);
      return <section className="lane glass" key={zh} style={{animationDelay: li * 90 + 'ms'}}>
        <header><span className={`lane-dot l${li}`}/>{LANE_ZH[zh] || zh} <em>{en}</em><b>{list.length}</b></header>
        {list.map((idea, i) => {
          const n = graph.index.get('idea:' + idea.id);
          const lat = n ? latent(graph, n.id) : [];
          const works = lat.filter(x => graph.index.get(x.id).kind === 'post');
          const [pen, pc] = PRI[idea.priority] || PRI['中'];
          return <article className={`idea-card pri-${pc}`} key={idea.id} style={{animationDelay: li * 90 + i * 70 + 140 + 'ms'}}>
            <div className="ic-top"><span className="ic-pri"><i/>{idea.priority} <em>{pen}</em></span><span className="ic-plat">{idea.platform}</span></div>
            <h3>{idea.title || '未命名核心记忆'}</h3>
            <p>{idea.note || '还没有记忆备注。'}</p>
            {n?.shared?.length > 0 && <div className="chip-row">{n.shared.slice(0, 5).map(c => <span key={c} className="chip static" style={{'--kc': KINDS.concept.color}}>{c}</span>)}</div>}
            <div className="ic-reach"><Icon name="link" size={13}/>{works.length ? <>可延伸 {works.length} 条原子记忆 <em>builds on {works.length} atoms</em></> : <>暂无关联原子记忆 <em>No related atoms</em></>}</div>
            <footer>
              <button className="pill ghost" onClick={() => n && onGraph(n.id)}><Icon name="concept" size={14}/>图谱 <em>Graph</em></button>
              <button className="pill" onClick={() => onEdit(idea)}>编辑 <em>Edit</em><Icon name="chevron" size={13}/></button>
            </footer>
          </article>;
        })}
        {!list.length && <p className="empty-line">「{LANE_ZH[zh] || zh}」下还没有核心记忆 <em>Nothing here yet</em></p>}
      </section>;
    })}</div>
  </div>;
}
