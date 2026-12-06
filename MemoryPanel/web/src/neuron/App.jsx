import React, {useCallback, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {seedIdeas, seedDrafts, snapshot, notes as sampleNotes, concepts as sampleConcepts} from './data';
import {posts, workContent, computeMonthPosts} from './works';
import {CONFIG, asset} from './config';
import {buildGraph, forceLayout, radialLayout, stats, KINDS} from './graph';
import {Home} from './Home';
import {Library, Drafts, Ideas} from './pages';
import {Count} from './Analysis';
import {Icon} from './icons';
import {T} from './theme';

/* TDB 口径的品牌与页脚文案：结构与参考仓一致（name / sub / tagline · taglineEn），只换词。 */
const BRAND = {name: 'NEURAL', sub: 'MEMORY', tagline: '记忆神经网络', taglineEn: 'Memory neural studio'};

/* 增量加载：loadNeuronData 每拿到一批就回调 partial，这里按 id 去重合并 ——
   空数组代表「这一层暂时没有」，不能把已经加载到的更多数据清掉。 */
const DATA_KEYS = ['posts', 'notes', 'seedIdeas', 'seedDrafts', 'concepts'];

function mergeChunk(prev, partial) {
  const next = {...(prev || {})};
  if (!partial || typeof partial !== 'object') return next;
  ['snapshot', 'postContent'].forEach(key => {
    const incoming = partial[key];
    if (incoming == null) return;
    const before = next[key];
    if (Array.isArray(incoming)) next[key] = Array.isArray(before) ? before.concat(incoming) : incoming;
    else if (typeof incoming === 'object') next[key] = {...(before || {}), ...incoming};
    else next[key] = incoming;
  });
  DATA_KEYS.forEach(key => {
    const incoming = partial[key];
    if (!Array.isArray(incoming)) return;
    const before = Array.isArray(next[key]) ? next[key] : [];
    const seen = new Set(before.map(item => item && item.id).filter(id => id !== undefined));
    next[key] = before.concat(incoming.filter(item => !item || item.id === undefined || !seen.has(item.id)));
  });
  return next;
}

/* 已加载条数：六类实体（含正文条目）一起数，用于页脚的「已加载 N / 共 M」。 */
function countRecords(data) {
  if (!data) return 0;
  const size = key => (Array.isArray(data[key]) ? data[key].length : 0);
  const content = data.postContent
    ? (Array.isArray(data.postContent) ? data.postContent.length : Object.keys(data.postContent).length)
    : 0;
  return size('posts') + size('notes') + size('seedIdeas') + size('seedDrafts') + size('concepts') + content;
}

/* 布局门控：加载期间不做全量力导向。
   forceLayout（graph.js:224）是 520 次迭代 × O(N²) 双循环，同步阻塞；
   每收到一批 chunk 就重算一次，成本随已加载量超线性累积（10× 数据下整轮 250s+）。
   所以加载中先用 graph.js 现成的 radialLayout（BFS 同心环，O(N)）占位，
   只在**数据流结束**（loaded.done）跑唯一一次 forceLayout —— 最终坐标与改前完全一致，
   因为 forceLayout 每次调用都会重置全部节点初值再迭代，是同一 graph 输入的纯函数。

   触发点只认 done，不认 stage === 'team-assets'：最后一支 chunk 还在 120ms 缓冲里，
   此时 graph 会在缓冲落地后再变一次；若按 stage 先跑一遍，终态就要跑两遍全量力导向
   （10× 数据下单遍约 19s），正好是要消灭的成本。done 与最后一次 flush 同一批渲染，
   所以整轮只算一次。

   这一次也不是 520 轮照跑：迭代数是 O(N²) 成本的主因子，10× 数据（1020 节点）单遍 19s
   仍然超出预算，所以按节点数自适应降迭代（forceItersFor）。小图（参考仓 52 节点、
   1× 数据 210 节点）仍取满 520 轮，坐标与改前逐位一致。 */
export function shouldForceLayout(loaded) {
  if (!loaded || typeof loaded !== 'object') return false;
  return !!loaded.done;
}

/* 力导向迭代预算：以「节点数 × 迭代次数」为常数来分配。
   graph.js 的 forceLayout 是 520 轮 × O(N²)，成本≈N²·iters；把 iters 压成 520·预算/N，
   整体成本就退化成 O(N·预算)，大图不再爆炸。N ≤ 300 时与参考仓原值 520 完全相同。 */
export const FORCE_FULL_ITERS = 520;
export const FORCE_ITER_BUDGET = 300;

export function forceItersFor(nodeCount) {
  if (!Number.isFinite(nodeCount) || nodeCount <= FORCE_ITER_BUDGET) return FORCE_FULL_ITERS;
  return Math.max(80, Math.round(FORCE_FULL_ITERS * FORCE_ITER_BUDGET / nodeCount));
}

/* onChunk 合并节流：一个窗口内到达的多个 chunk 先并成一片再 setState，
   避免每片都重建一次 graph。footer 读数（setLoaded）不走这里，仍是逐片更新。 */
export const CHUNK_FLUSH_MS = 120;

export function createChunkBuffer(flush, delay = CHUNK_FLUSH_MS) {
  let pending = null;
  let timer = null;
  const fire = () => {
    timer = null;
    const buf = pending;
    pending = null;
    if (buf) flush(buf);
  };
  return {
    push(partial) {
      pending = pending ? mergeChunk(pending, partial) : partial;
      if (!timer) timer = setTimeout(fire, delay);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      fire();
    },
    cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
      pending = null;
    },
  };
}

// 核心记忆、原文与目标保存在当前浏览器（localStorage），作为远端数据的本地覆盖层。
function useSaved(key, fallback) {
  const [v, set] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} }, [key, v]);
  return [v, set];
}

function Modal({title, en, onClose, children, wide}) {
  const ref = useRef(null), closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.focus({preventScroll: true});
    const key = e => {
      if (e.key === 'Escape' && !e.isComposing) closeRef.current();
      if (e.key === 'Tab') {
        const list = [...ref.current.querySelectorAll('button,input,textarea,select,a[href]')].filter(n => !n.disabled);
        const first = list[0], last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); if (before?.isConnected) before.focus({preventScroll: true}); };
  }, []);
  return <div className="veil" onClick={onClose}>
    <section ref={ref} tabIndex={-1} className={`modal glass ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
      <header><h2>{title} <em>{en}</em></h2><button className="icon-btn" onClick={onClose} aria-label="关闭弹窗"><Icon name="close" size={16}/></button></header>
      {children}
    </section>
  </div>;
}

const navs = [['home', '工作台', 'Workspace'], ['library', '记忆库', 'Works'], ['drafts', '原文台', 'Log'], ['ideas', '核心池', 'Cores']];
/* 页脚的人类可读阶段名：适配层的层名（L1/L0/persons/…）对读者没有意义。 */
const STAGE_LABEL = {L3: '核心记忆', L2: '场景记忆', L1: '原子记忆', L0: '对话原文', persons: '人物', 'team-assets': '团队资产', done: '完成'};
// 页面切换只走内部 state：本壳已挂在 hash 路由下，再改写 location.hash 会把 react-router 的路径改掉。
const initialPage = () => 'home';

/* snapshot / sample 两个 prop 决定卡头那行字：
   真实链路用适配层给的真 source + 本轮收口时间；示例回落必须自报家门，
   不能继续借用 sample 的「完全合成的演示内容与指标 · 2026-06-30」。 */
function Snapshot({posts: list, month, resonance, goal, onGoal, ideas, drafts, onIdea, onDraft, onLibrary, snapshot: remoteSnapshot, sample}) {
  /* 卡头三种状态各有各的实话：真数据（适配层给的 source/capturedAt）、
     读取中（还没到快照那一片）、示例回落（失败或显式 sample）。 */
  const card = useMemo(() => {
    const stamp = () => {
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    };
    if (remoteSnapshot && remoteSnapshot.source) return remoteSnapshot;
    if (!sample) return {source: '正在读取 TDB 记忆内核', capturedAt: stamp()};
    return {source: '示例数据（未连到内核实库）', capturedAt: stamp()};
  }, [remoteSnapshot, sample]);
  const total = list.reduce((s, p) => s + (p.views ?? 0), 0);
  const adopted = list.reduce((s, p) => s + (p.saves ?? 0), 0);
  const stats4 = [['原子记忆', 'Atomic', list.length], ['累计召回', 'Total recalls', total], ['累计采纳', 'Total adopted', adopted], ['双向共振', 'Resonance', resonance]];
  const max = Math.max(1, ...list.map(p => p.views ?? 0));
  return <section className="snapshot" aria-label="记忆库数据快照">
    <div className="snapshot-head"><p className="eyebrow">SNAPSHOT <span>记忆库快照</span></p><p className="quiet">{card.source} · {card.capturedAt} <em>Local memory data</em></p></div>
    <div className="kpi-band glass">{stats4.map(([zh, en, v]) => <div key={zh}><span>{zh} <em>{en}</em></span><strong><Count value={v}/></strong></div>)}</div>
    <div className="snapshot-grid">
      <section className="glass card perf">
        <header><h2>记忆表现 <em>Performance</em></h2><button className="text-btn" onClick={() => onLibrary()}>全部记忆 <em>All memories</em><Icon name="arrow" size={14}/></button></header>
        <table><thead><tr><th>记忆 <em>Memory</em></th><th>召回 <em>Recalls</em></th><th>采纳 <em>Adopted</em></th><th>关联 <em>Links</em></th></tr></thead>
          <tbody>{[...list].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 6).map(p => <tr key={p.id} onClick={() => onLibrary(p.id)}><td><span className="t-title">{p.title}</span><span className="t-bar"><i style={{'--w': (p.views ?? 0) / max}}/></span></td><td>{(p.views ?? 0).toLocaleString('zh-CN')}</td><td>{p.saves ?? '—'}</td><td>{p.links ?? '—'}</td></tr>)}</tbody></table>
        <p className="quiet">最近 6 条 · 共 {list.length} 条 · 缺失数据保留为「—」<em>Latest 6 of {list.length}</em></p>
      </section>
      <section className="glass card plan">
        <header><h2>记忆计划 <em>Plan</em></h2></header>
        <div className="plan-body">
          <button className="ring" onClick={onGoal} aria-label={`修改目标，本月 ${month} 篇，目标 ${goal} 篇`}>
            <svg viewBox="0 0 180 180"><defs><linearGradient id="ring-g" x1="0" x2="1"><stop offset="0" stopColor={T.ring[0]}/><stop offset="1" stopColor={T.ring[1]}/></linearGradient></defs><circle cx="90" cy="90" r="72" className="track"/><circle cx="90" cy="90" r="72" className="value" strokeDasharray={`${Math.min(month / goal, 1) * 452.39} 452.39`}/></svg>
            <span><strong>{month}</strong>/{goal}<small>本月目标 Goal</small></span>
          </button>
          <div className="plan-ideas"><h3>接下来记什么 <em>Up next</em></h3>{ideas.slice(0, 3).map((idea, i) => <button key={idea.id} onClick={() => onIdea(idea)}><b>{i + 1}</b><span>{idea.title}</span></button>)}</div>
        </div>
        <button className="plan-draft" onClick={() => onDraft(drafts[0]?.id)}><Icon name="draft" size={15}/>继续记录 <em>Continue</em><span>{drafts[0]?.title || '开始第一条原文'}</span><Icon name="arrow" size={15}/></button>
      </section>
    </div>
  </section>;
}

export default function NeuronApp({teamId, agentId, blockId}) {
  const [page, setPage] = useState(initialPage);
  /* 三个 useSaved 是「本地覆盖层」：人在面板上改过的目标/核心记忆/原文，
     优先于远端加载进来的默认值（首次进面板时 localStorage 里还没有它们）。 */
  const [goal, setGoal] = useSaved(CONFIG.storagePrefix + '-goal-v1', 8);
  const [ideas, setIdeas] = useSaved(CONFIG.storagePrefix + '-ideas-v1', seedIdeas);
  const [drafts, setDrafts] = useSaved(CONFIG.storagePrefix + '-drafts-v1', seedDrafts);
  const [active, setActive] = useState(() => drafts[0]?.id);
  const [focus, setFocus] = useState({mod: null, sel: null});
  const [libSel, setLibSel] = useState(posts[1]?.id ?? null);
  const [modal, setModal] = useState(null);
  const [editing, setEditing] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [goalInput, setGoalInput] = useState(String(goal));
  const [toast, setToast] = useState('');
  /* remote：loadNeuronData 分批喂进来的 TDB 数据（增量合并）；
     loaded：页脚「已加载 N / 共 M」读数，N/M 取适配层每批给的 progress（当前阶段的 loaded / total）。 */
  const [remote, setRemote] = useState(null);
  const [loaded, setLoaded] = useState({stage: null, loaded: 0, total: null, done: false, failed: false, sample: false});
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const slowDrafts = useDeferredValue(drafts);
  /* 远端数据落到图上：每一类都「远端有值才用远端，否则回落 sample」，
     首次加载 L3 之前 remote 为空，图仍然有内容，不会突然变空。 */
  const remotePosts = remote?.posts?.length ? remote.posts : posts;
  const remoteNotes = remote?.notes?.length ? remote.notes : sampleNotes;
  const remoteConcepts = remote?.concepts?.length ? remote.concepts : sampleConcepts;
  const remoteContent = remote?.postContent?.length ? remote.postContent : workContent;
  const graph = useMemo(
    () => buildGraph({ideas, drafts: slowDrafts, posts: remotePosts, notes: remoteNotes, concepts: remoteConcepts, content: remoteContent}),
    [ideas, slowDrafts, remotePosts, remoteNotes, remoteConcepts, remoteContent],
  );
  /* 「本月」跟着当前展示的数据走（远端换了月份，进度环也跟着换）。 */
  const monthPosts = useMemo(() => computeMonthPosts(remotePosts), [remotePosts]);
  /* 加载中走 radialLayout 占位，终态才跑唯一一次 forceLayout（见 shouldForceLayout 注释）。
     draftsSettled 是第二道闸：远端核心记忆/原文落地后 useDeferredValue 还会再渲染一帧
     （slowDrafts 追平 drafts），那一帧 graph 会再变一次。若不等它追平，终态就会连跑两遍
     全量力导向（10× 数据下每遍约 19s）。追平后 slowDrafts === drafts，只算一次。 */
  /* 加载期不按「每一片都变的整图」重算布局：radialLayout 自己也是 O(N) 全量重排，
     真实块 12884 条内容时每 120ms 重排一次同样会把主线程占满（实测 44s 只推进 4600 条）。 */
  const MAX_LAYOUT_NODES = 1200;
  const layout = useMemo(() => {
    const full = shouldForceLayout(loaded) && slowDrafts === drafts;
    if (full) return forceLayout({...graph, __iters: forceItersFor(graph.nodes.length)});
    const slice = graph.nodes.length > MAX_LAYOUT_NODES
      ? Object.assign({}, graph, {
          nodes: graph.nodes.slice(0, MAX_LAYOUT_NODES),
          links: graph.links.filter(l => {
            const ids = new Set(graph.nodes.slice(0, MAX_LAYOUT_NODES).map(n => n.id));
            return ids.has(l.a) && ids.has(l.b);
          }),
        })
      : graph;
    return radialLayout(slice);
  }, [graph, slowDrafts, loaded]);
  const loadedCount = useMemo(() => countRecords(remote), [remote]);
  /* 只读一次：挂载时 localStorage 里是否已经有本地覆盖层（决定远端默认值能不能落地）。 */
  const hasLocal = useRef(null);
  if (hasLocal.current === null) {
    const read = key => { try { return localStorage.getItem(key) != null; } catch { return false; } };
    hasLocal.current = {ideas: read(CONFIG.storagePrefix + '-ideas-v1'), drafts: read(CONFIG.storagePrefix + '-drafts-v1')};
  }

  useEffect(() => { window.scrollTo({top: 0}); }, [page]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 2800); return () => clearTimeout(t); }, [toast]);

  /* 增量加载：L3 → L2 → L1 → L0 → persons → team-assets，每批一次 onChunk。
     适配层发的是累积快照（7 字段齐全），所以直接 merge 进 remote 即可；
     本地已有覆盖层（localStorage 有值）时不被远端默认值盖掉。 */
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setRemote(null);
    setLoaded({stage: null, loaded: 0, total: null, done: false, failed: false, sample: false});
    /* chunk 合并节流：一个 120ms 窗口内的多片先合并再落 setRemote，页面卸载/重载时取消。 */
    const chunks = createChunkBuffer(partial => {
      if (!alive) return;
      setRemote(prev => mergeChunk(prev, partial));
      /* 只在本地没有覆盖层时，才让远端的核心记忆 / 原文做初值。 */
      if (Array.isArray(partial?.seedIdeas) && partial.seedIdeas.length && !hasLocal.current.ideas) setIdeas(partial.seedIdeas);
      if (Array.isArray(partial?.seedDrafts) && partial.seedDrafts.length && !hasLocal.current.drafts) setDrafts(partial.seedDrafts);
    });
    (async () => {
      let loadNeuronData = null;
      try { ({loadNeuronData} = await import('./data/tdb')); } catch { loadNeuronData = null; }
      if (!alive) return;
      if (typeof loadNeuronData !== 'function') { setLoaded({stage: null, loaded: 0, total: null, done: true, failed: true, sample: true}); return; }
      try {
        const res = await loadNeuronData({
          teamId, agentId, blockId, signal: controller.signal,
          onChunk: partial => {
            if (!alive) return;
            /* 数据侧（graph 重建的来源）走合并节流；页脚读数逐片更新，保持既有时间线粒度。 */
            chunks.push(partial);
            const pr = partial?.progress;
            if (pr) setLoaded(l => ({...l, stage: pr.stage ?? l.stage, loaded: pr.loaded ?? l.loaded, total: pr.total ?? l.total, sample: !!pr.sample}));
          },
        });
        /* 流结束：先冲掉最后一片（含终态 snapshot），再标记 done 触发唯一一次 forceLayout。 */
        chunks.flush();
        if (alive) setLoaded(l => ({...l, done: true, sample: !!res?.sample || l.sample}));
      } catch (e) {
        chunks.flush();
        if (alive) setLoaded(l => ({...l, done: true, failed: true, sample: true}));
        if (alive) console.warn('[neuron] loadNeuronData 失败，回落本地示例数据', e);
      }
    })();
    return () => { alive = false; chunks.cancel(); controller.abort(); };
  }, [teamId, agentId, blockId]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => setModal(null), []);
  function newDraft(title = '未命名原文', body = '', source) {
    const id = 'draft-' + Date.now();
    setDrafts(d => [{id, title, body, source}, ...d]);
    setActive(id); setPage('drafts'); setModal(null);
    setToast('原文已创建，只保存在此浏览器 · Utterance saved locally');
  }
  function editIdea(idea) { setEditing({...idea}); setModal('idea'); }
  function saveIdea() {
    if (!editing.title.trim()) return;
    setIdeas(ideas.some(i => i.id === editing.id) ? ideas.map(i => i.id === editing.id ? editing : i) : [...ideas, editing]);
    setModal(null); setToast('核心记忆已保存 · Core memory saved');
  }
  function toDraft(idea) {
    const existing = drafts.find(d => d.source === idea.id);
    if (existing) { setActive(existing.id); setPage('drafts'); setModal(null); setToast('已打开关联原文 · Linked utterance opened'); return; }
    /* status 的取值必须保持 '已转草稿'：pages.jsx 的泳道与 graph.js 的双向共振都按这个字面量判定，
       本任务只换展示词，不改数据契约。 */
    const item = {...idea, status: '已转草稿'};
    setIdeas(ideas.some(i => i.id === item.id) ? ideas.map(i => i.id === item.id ? item : i) : [...ideas, item]);
    newDraft(item.title, `【根据核心记忆创建的提纲，未调用 AI】\n\n记忆方向：${item.note}\n\n开场：\n\n核心观点：\n\n操作示例：\n\n结尾：`, item.id);
  }
  /* 删除原文走内置 Modal 二次确认（不用浏览器原生确认框：它会阻塞且样式与看板不统一）。 */
  function askDeleteDraft(id) {
    setPendingDelete(drafts.find(x => x.id === id) ?? {id});
    setModal('deleteDraft');
  }
  function confirmDeleteDraft() {
    const id = pendingDelete?.id;
    setPendingDelete(null);
    setModal(null);
    if (!id) return;
    const rest = drafts.filter(x => x.id !== id);
    setDrafts(rest); setActive(rest[0]?.id); setToast('原文已删除 · Utterance deleted');
  }
  const onAction = useCallback(a => {
    if (a.type === 'page') { if (a.page === 'library') setLibSel(a.id); if (a.page === 'drafts') setActive(a.id); setPage(a.page); }
    if (a.type === 'read') setModal({read: graph.index.get(a.id)});
    if (a.type === 'editIdea') editIdea(a.idea);
    if (a.type === 'ideaToDraft') toDraft(a.idea);
  }, [graph, drafts, ideas]); // eslint-disable-line react-hooks/exhaustive-deps
  const openInGraph = id => { const n = graph.index.get(id); const mod = {post: 'works', note: 'methods', idea: 'ideas', draft: 'drafts', concept: 'concepts'}[n?.kind]; if (mod) { setFocus({mod, sel: id}); setPage('home'); } };
  const s = stats(graph);
  /* 展示数据：远端一旦喂进 posts 就用远端，否则沿用 sample（本地覆盖层只管 ideas/drafts/goal）。
     与上面 remotePosts 同源，这里保留 showPosts 这个名字给快照卡与各页传参。 */
  const showPosts = remotePosts;
  /* 页脚读数：全程可见「已加载 N / 共 N」；失败或示例回落时如实标注，不假装已连线。
     stage 是适配层的英文层名，页脚给人读，所以换成中文阶段名（未知层原样透出）。
     截断标记取快照卡上的真值：触顶时必须让读者看见，不能静默。 */
  const loadLabel = loaded.failed
    ? `示例数据 · 已加载 ${loadedCount} 条`
    : !loaded.stage
      ? '正在加载 · Loading'
      : `已加载 ${loaded.loaded} / 共 ${loaded.total ?? loaded.loaded} · ${STAGE_LABEL[loaded.stage] || loaded.stage}${remote?.snapshot?.truncated ? ' · 已截断' : ''}`;

  return <div className={`neural page-${page}`}>
    <header className="topbar">
      <a className="brand" href={asset('')} onClick={e => { e.preventDefault(); setPage('home'); setFocus({mod: null, sel: null}); }}>
        <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 28" width="18" height="21"><path fill={T.logo[0]} d="m14 1 8 7-2 12-7 7-10-5L1 12 8 4Z"/><path fill={T.logo[1]} d="m14 1-3 10 2 16 7-7 2-12Z"/><path fill={T.logo[2]} d="m14 1-3 10 11-3Z"/><path fill={T.logo[3]} d="m1 12 10-1 2 16-10-5Z"/></svg></span>
        <span className="brand-text">{BRAND.name} <b>/ {BRAND.sub}</b><small>{BRAND.tagline} · {BRAND.taglineEn}</small></span>
      </a>
      <nav aria-label="主导航">{navs.map(([id, zh, en]) => <button key={id} className={page === id ? 'active' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>{zh}<em>{en}</em></button>)}</nav>
      <div className="top-actions">
        <button className="pill primary" onClick={() => newDraft()}><Icon name="plus" size={14}/>新建原文 <em>New</em></button>
        <button className="avatar" onClick={() => setModal('about')} aria-label={`${snapshot.account}，查看账号与数据来源`}><img src={asset(CONFIG.avatar)} alt=""/></button>
      </div>
    </header>

    <main>
      {page === 'home' && <>
        <Home graph={graph} layout={layout} focus={focus} setFocus={setFocus} onAction={onAction} onAbout={() => setModal('about')} reduced={reduced}/>
        <Snapshot posts={showPosts} snapshot={remote?.snapshot} sample={loaded.failed || loaded.sample} month={monthPosts.length} resonance={s.mutual} goal={goal} onGoal={() => { setGoalInput(String(goal)); setModal('goal'); }} ideas={ideas} drafts={drafts} onIdea={editIdea} onDraft={id => { setActive(id); setPage('drafts'); }} onLibrary={id => { if (typeof id === 'string') setLibSel(id); setPage('library'); }}/>
      </>}
      {page === 'library' && <Library graph={graph} selected={libSel} setSelected={setLibSel} onGo={openInGraph} onAction={onAction} posts={showPosts}/>}
      {page === 'drafts' && <Drafts graph={graph} drafts={drafts} setDrafts={setDrafts} active={active} setActive={setActive} onNew={() => newDraft()} onDelete={askDeleteDraft} onGo={openInGraph} posts={showPosts}/>}
      {page === 'ideas' && <Ideas graph={graph} ideas={ideas} posts={showPosts} onEdit={editIdea} onGraph={openInGraph} onNew={() => editIdea({id: Math.max(0, ...ideas.map(i => i.id)) + 1, title: '', platform: '小红书', priority: '中', status: '待写', note: ''})}/>}
    </main>

    <footer className="site-foot">
      <button onClick={() => setModal('about')}><Icon name="info" size={13}/>当前展示的是本地记忆库数据 <em>Local memory store</em></button>
      <span className="load-count" role="status" aria-live="polite">{loadLabel}</span>
      <span>{CONFIG.footer.zh}<em>{CONFIG.footer.en}</em></span>
    </footer>

    {toast && <div className="toast glass" role="status"><Icon name="check" size={15}/>{toast}</div>}

    {modal === 'about' && <Modal title="关于这份数据" en="About the data" onClose={close}>
      <div className="about">
        <p>团队 <em>Team</em>：<strong>{snapshot.account}</strong> · 读取日期 <em>Captured</em>：{snapshot.capturedAt}</p>
        <p>数据来源 <em>Source</em>：{loaded.failed ? '本地示例数据（远端未连线）' : '本地记忆库 /v3 分层接口'}；记忆首发 {snapshot.publishedFrom} — {snapshot.publishedTo}。</p>
        <hr/>
        <h3>图谱怎么来的 <em>How the graph is built</em></h3>
        <p>全部由记忆库返回的数据在浏览器中推导，不读取外部笔记仓库：</p>
        <ul>
          <li><b>[[双链]] Wikilinks</b>：场景记忆与对话原文正文中的双链；找不到对应场景的记为「未点亮」。</li>
          <li><b>标签 Topics</b>：原子记忆正文里的 # 标签。</li>
          <li><b>正文提及 Mentions</b>：内容中出现人物词（如「模板」「口播」），且至少两条内容提及才成为人物节点。</li>
          <li><b>双向共振 Resonance</b>：两条内容共同提及 ≥2 个人物，或核心记忆与对话原文互相记录。</li>
          <li><b>核心记忆来源 Source</b>：对话原文记录来源核心记忆；核心记忆状态为「已转原文」时反向成立。</li>
        </ul>
        <p>记忆库：{showPosts.length} 条<b>原子记忆</b>，团队、标题、日期与指标均来自记忆库或示例数据。</p>
        <p>当前：{s.content} 条内容 · {s.links} 条连接 · {s.mutual} 组双向 · {s.ghosts} 个未点亮双链。</p>
        <p className="quiet">图谱分析是本地规则检索，未调用 AI。核心记忆、对话原文与目标保存在当前浏览器，不写入记忆库、不外发。<em>Local rules only · no AI · nothing leaves the store.</em></p>
      </div>
    </Modal>}
    {modal === 'goal' && <Modal title="本月记忆目标" en="Monthly goal" onClose={close}>
      <form className="form" onSubmit={e => { e.preventDefault(); const n = Number(goalInput); if (Number.isInteger(n) && n >= 1 && n <= 100) { setGoal(n); setModal(null); setToast('记忆目标已更新 · Goal updated'); } }}>
        <p className="quiet">本月已记 {monthPosts.length} 条。目标只保存在当前浏览器。</p>
        <label>目标条数 <em>Target</em><input autoFocus type="number" min="1" max="100" step="1" required value={goalInput} onChange={e => setGoalInput(e.target.value)}/></label>
        <div className="form-actions"><button type="button" className="pill ghost" onClick={close}>取消 <em>Cancel</em></button><button className="pill primary">保存目标 <em>Save</em></button></div>
      </form>
    </Modal>}
    {modal === 'idea' && editing && <Modal title="核心记忆详情" en="Core memory" onClose={close}>
      <div className="form">
        <p className="quiet">编辑后保存在此浏览器 <em>Saved locally</em></p>
        <label>核心记忆标题 <em>Title</em><input autoFocus value={editing.title} onChange={e => setEditing({...editing, title: e.target.value})}/></label>
        <div className="form-row">
          <label>优先级 <em>Priority</em><select value={editing.priority} onChange={e => setEditing({...editing, priority: e.target.value})}><option>高</option><option>中</option><option>低</option></select></label>
          <label>状态 <em>Status</em><select value={editing.status} onChange={e => setEditing({...editing, status: e.target.value})}><option>待写</option><option>待扩展</option><option>已转草稿</option></select></label>
        </div>
        <label>记忆备注 <em>Brief</em><textarea value={editing.note} onChange={e => setEditing({...editing, note: e.target.value})}/></label>
        <div className="form-actions">
          <button className="pill ghost" disabled={!editing.title.trim()} onClick={saveIdea}>保存核心记忆 <em>Save</em></button>
          <button className="pill primary" disabled={!editing.title.trim()} onClick={() => toDraft(editing)}><Icon name="draft" size={14}/>{drafts.some(d => d.source === editing.id) ? '打开关联原文' : '转为原文'} <em>{drafts.some(d => d.source === editing.id) ? 'Open utterance' : 'To utterance'}</em></button>
        </div>
        <p className="quiet">转为原文只生成本地提纲，不模拟 AI 生成结果。</p>
      </div>
    </Modal>}
    {modal?.read && <Modal title={modal.read.short || modal.read.title} en={KINDS[modal.read.kind].en} onClose={close} wide>
      <div className="reader"><p className="quiet">{modal.read.path}</p><pre>{modal.read.body}</pre></div>
    </Modal>}
    {modal === 'deleteDraft' && <Modal title="删除这条原文" en="Delete utterance" onClose={() => { setPendingDelete(null); setModal(null); }}>
      <div className="form">
        <p>确定删除原文「<strong>{pendingDelete?.title || '未命名原文'}</strong>」？删除后不再出现在原文台与图谱里。</p>
        <p className="quiet">只影响当前浏览器里的本地覆盖层，不会改动记忆库。<em>Local overlay only</em></p>
        <div className="form-actions">
          <button type="button" className="pill ghost" onClick={() => { setPendingDelete(null); setModal(null); }}>取消 <em>Cancel</em></button>
          <button type="button" className="pill primary" onClick={confirmDeleteDraft}>确认删除 <em>Delete</em></button>
        </div>
      </div>
    </Modal>}
  </div>;
}
