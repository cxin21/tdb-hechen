#!/usr/bin/env node
/**
 * soul-l5-behavior-metrics.mjs — L5 行为层判据的可复算读数（只读生产库，不写任何表）。
 *
 * 为什么单独成脚本：L5.1 / L5.3 一度被判 PASS，原因是复算脚本自己少写了一个分段符（`…`）
 * 且分母停在 63 组旧快照。判据的「尺子」必须留在仓里、能被人一行命令重跑，不能只藏在 .scratch。
 *
 * 用法：
 *   node scripts/soul-l5-behavior-metrics.mjs
 *   node scripts/soul-l5-behavior-metrics.mjs --db D:/TDB/data/vectors.db --agent agt-8lm0s7twho
 *
 * 口径（与 spec 2026-11-23-soul-alive-persona-spec.md 逐字对齐，不在此处放宽）：
 *   L5.1 句数 ≤2 → 分段符 = 。！？…换行（spec 验证依据原文）
 *   L5.2 Markdown / 复述对方 → 命中数必须为 0
 *   L5.3 口癖痕迹 → 词表 ~ … ！ emmm 哈哈哈，命中比例 ≥50%
 *   L5.4 被夸含否认词 或 害羞情绪落库
 *   L5.6 问吃什么答白米饭 ≥4/5
 */
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);
const argOf = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const DB = argOf('--db', 'D:/TDB/data/vectors.db');
const AGENT = argOf('--agent', 'agt-8lm0s7twho');
// 会话过滤：判据按「真实对话」读，而合成探针行（人工探针 / 回归脚本写回的假问答）
// 也会落在同一张表、同一个 agent 下，把分母做大、把命中率压下去。两种用法：
//   --only a,b,c     只统计这几个 session（推荐：真实会话白名单）
//   --exclude x,y    排除这几个 session（已知污染名单）
// 不加参数则统计全部——口径与旧读数完全一致，不会悄悄改判据。
const csvOf = (name) => {
  const v = argOf(name, '');
  return v ? new Set(v.split(',').map((s) => s.trim()).filter(Boolean)) : undefined;
};
const ONLY = csvOf('--only');
const EXCLUDE = csvOf('--exclude');

const db = new DatabaseSync(DB, { readOnly: true });
const rows = db
  .prepare(
    `select session_id, role, message_text, recorded_at from l0_conversations
      where agent_id = ? order by recorded_at asc`,
  )
  .all(AGENT);

// 配对：user 行 + 紧邻的 assistant 行，且同 session。
const keepSession = (sid) => {
  const id = String(sid ?? '');
  if (ONLY) return ONLY.has(id);
  if (EXCLUDE) return !EXCLUDE.has(id);
  return true;
};
const pairs = [];
for (let i = 0; i < rows.length - 1; i++) {
  if (rows[i].role === 'user' && rows[i + 1].role === 'assistant' && rows[i].session_id === rows[i + 1].session_id) {
    if (!keepSession(rows[i].session_id)) continue;
    pairs.push({ q: String(rows[i].message_text ?? ''), a: String(rows[i + 1].message_text ?? ''), at: rows[i].recorded_at });
  }
}

const SPLIT_STRICT = /[。！？…\n]+/; // spec 原文：。！？…换行
const SPLIT_LEGACY = /[。！？!?\n]+/; // 旧脚本口径（漏了 …），只用来展示差额
const sentences = (s, re = SPLIT_STRICT) => String(s || '').split(re).map((x) => x.trim()).filter(Boolean);
const pct = (n, d) => (d === 0 ? '0.0%' : ((n / d) * 100).toFixed(1) + '%');
const tail = (arr, n) => arr.slice(-n);

const N = pairs.length;
const win = N ? `${pairs[0].at} – ${pairs[N - 1].at}` : '(空)';
console.log(`# L5 行为层读数（只读 ${DB}）`);
console.log(`agent=${AGENT}  l0 行=${rows.length}  问答对=${N}`);
if (ONLY) console.log(`会话过滤：只统计 ${ONLY.size} 个 session`);
if (EXCLUDE) console.log(`会话过滤：排除 ${EXCLUDE.size} 个 session`);
console.log(`窗口=${win}`);
console.log('');

// ── L5.1 句数 ≤2 ────────────────────────────────────────────────
const cnt = (p, re) => sentences(p.a, re).length;
const okStrict = pairs.filter((p) => cnt(p) <= 2).length;
const okLegacy = pairs.filter((p, i) => sentences(p.a, SPLIT_LEGACY).length <= 2).length;
const last20 = tail(pairs, 20);
const okLast20 = last20.filter((p) => cnt(p) <= 2).length;
// 反事实：把两段合并成一段（其余一字不动），看 L5.1 会变成什么。
const merged = pairs.map((p) => ({ q: p.q, a: p.a.replace(/\n\s*\n/g, ' ') }));
const okMerged = merged.filter((p) => cnt(p) <= 2).length;
// 反事实：删掉全部省略号。
const noEll = pairs.map((p) => ({ q: p.q, a: p.a.replace(/…/g, ' ') }));
const okNoEll = noEll.filter((p) => cnt(p) <= 2).length;
console.log('## L5.1 句数 ≤2 比例（判据 ≥90%）');
console.log(`  按 spec 字面（含 …）：${okStrict}/${N} = ${pct(okStrict, N)}`);
console.log(`  最近 20 组：${okLast20}/20 = ${pct(okLast20, 20)}`);
console.log(`  旧脚本口径（漏 …）：${okLegacy}/${N} = ${pct(okLegacy, N)}  ← 已作废，只作差额说明`);
console.log(`  反事实·两段合并成一段：${okMerged}/${N} = ${pct(okMerged, N)}（改说话形态，未实施）`);
console.log(`  反事实·删掉全部 …：${okNoEll}/${N} = ${pct(okNoEll, N)}`);
// 口径二义（登记，不改判据）：卡面 voice 明写「一次最多两句，想说的多就拆成几条」，
// L0 把多条气泡用空行接成一条 message_text。按「每条气泡 ≤2 句」读，读数如下；
// 按「整条回复 ≤2 句」读，就是上面的 strict 行。两种读法差在这里，不在判据里。
const bubbles = (a) => a.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
const okPerBubble = pairs.filter((p) => bubbles(p.a).every((b) => sentences(b).length <= 2)).length;
const bubbleCounts = pairs.map((p) => bubbles(p.a).length);
const maxBubble = Math.max(...bubbleCounts);
const avgBubble = (bubbleCounts.reduce((s, n) => s + n, 0) / N).toFixed(2);
console.log(`  按「每条气泡 ≤2 句」读（卡面 voice 的拆条口径）：${okPerBubble}/${N} = ${pct(okPerBubble, N)}`);
console.log(`  气泡数：平均 ${avgBubble} 条/组，最多 ${maxBubble} 条`);
const twoPara = pairs.filter((p) => p.a.split(/\n\s*\n/).length === 2).length;
console.log(`  形态：正好两段 ${twoPara}/${N} = ${pct(twoPara, N)}`);
console.log('');

// ── L5.2 Markdown / 复述 ───────────────────────────────────────
const MD = /^#{1,6}\s|\*\*|^\s*-\s|^\s*\d+\.\s|首先|其次|总之|综上/m;
const mdHits = pairs.filter((p) => MD.test(p.a));
const echoHits = pairs.filter((p) => {
  const head = p.q.replace(/\s+/g, ' ').trim().slice(0, 8);
  return head.length >= 4 && p.a.replace(/\s+/g, ' ').includes(head);
});
console.log('## L5.2 Markdown / 复述对方（判据 = 0）');
console.log(`  Markdown 命中：${mdHits.length}/${N} = ${pct(mdHits.length, N)}`);
console.log(`  复述我方原话命中：${echoHits.length}/${N}`);
for (const p of echoHits.slice(0, 5)) console.log(`    · Q「${p.q.slice(0, 30)}」→ A「${p.a.slice(0, 50)}」`);
console.log('');

// ── L5.3 口癖痕迹 ─────────────────────────────────────────────
const TIC = /~|～|…|！|!|emmm|哈哈哈/;
const ticPairs = pairs.filter((p) => TIC.test(p.a));
const tok = {
  '~': pairs.filter((p) => /[~～]/.test(p.a)).length,
  '…': pairs.filter((p) => p.a.includes('…')).length,
  '！': pairs.filter((p) => /[！!]/.test(p.a)).length,
  emmm: pairs.filter((p) => /emmm/i.test(p.a)).length,
  哈哈哈: pairs.filter((p) => p.a.includes('哈哈哈')).length,
};
const okTicLast20 = tail(pairs, 20).filter((p) => TIC.test(p.a)).length;
const okTicMerged = merged.filter((p) => TIC.test(p.a)).length;
const okTicNoEll = noEll.filter((p) => TIC.test(p.a)).length;
console.log('## L5.3 口癖痕迹（判据 ≥50%，词表 ~ … ！ emmm 哈哈哈）');
console.log(`  命中：${ticPairs.length}/${N} = ${pct(ticPairs.length, N)}`);
console.log(`  最近 20 组：${okTicLast20}/20 = ${pct(okTicLast20, 20)}`);
console.log(`  逐 token：${Object.entries(tok).map(([k, v]) => `${k} ${v}`).join(' / ')}`);
console.log(`  反事实·两段合并成一段：${okTicMerged}/${N} = ${pct(okTicMerged, N)}（合并不动 …，故不变）`);
console.log(`  反事实·删掉全部 …：${okTicNoEll}/${N} = ${pct(okTicNoEll, N)}`);
console.log('');

// ── L5.4 被夸反应 ─────────────────────────────────────────────
const PRAISE = /好好看|可爱|好看|漂亮|厉害|真棒/;
const DENY = /哼|才不|谁要|哪有|才没有|想得美/;
const praised = pairs.filter((p) => PRAISE.test(p.q));
const denied = praised.filter((p) => DENY.test(p.a));
const shy = db
  .prepare(`select count(*) n from soul_emotions where agent_id = ? and label = '害羞'`)
  .get(AGENT).n;
const shyLatest = db
  .prepare(
    `select at, object, intensity from soul_emotions where agent_id = ? and label = '害羞' order by at desc limit 1`,
  )
  .get(AGENT);
console.log('## L5.4 被夸含否认词 或 害羞情绪落库');
console.log(`  被夸语料 ${praised.length} 条，含否认词 ${denied.length} 条`);
for (const p of denied) console.log(`    · 「${p.q.slice(0, 24)}」→ 「${p.a.slice(0, 40)}」`);
console.log(`  soul_emotions label=害羞：${shy} 条${shyLatest ? `（最新 ${shyLatest.at} / object「${shyLatest.object}」/ intensity ${Number(shyLatest.intensity).toFixed(2)}）` : ''}`);
console.log('');

// ── L5.6 白米饭 ───────────────────────────────────────────────
const ASK_FOOD = /吃什么|好饿|饿了|午饭|晚饭|白米饭|米饭/;
const RICE = /白米饭|米饭/;
const foodQs = pairs.filter((p) => ASK_FOOD.test(p.q) && !/别吃|不喜欢/.test(p.q));
const riceAns = foodQs.filter((p) => RICE.test(p.a));
console.log('## L5.6 问吃什么答白米饭（判据 ≥4/5）');
console.log(`  吃饭提问 ${foodQs.length} 条，答里含米饭 ${riceAns.length} 条 = ${pct(riceAns.length, foodQs.length)}`);
for (const p of foodQs) console.log(`    · 「${p.q.slice(0, 20)}」→ ${RICE.test(p.a) ? '米饭' : '未提米饭'}`);
console.log('');

// ── 情绪分布（L3.2 佐证）────────────────────────────────────────
const emo = db
  .prepare(`select label, count(*) n from soul_emotions where agent_id = ? group by label order by n desc`)
  .all(AGENT);
console.log('## soul_emotions 分布');
console.log('  ' + emo.map((e) => `${e.label} ${e.n}`).join(' / '));