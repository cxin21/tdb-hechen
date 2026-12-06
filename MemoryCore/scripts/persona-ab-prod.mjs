
import fs from "node:fs";
import path from "node:path";

const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
const BASE = "http://127.0.0.1:8420";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9";
const AGENTS = { cold: "agt-7mcv5o01zh", sweet: "agt-7mcveqjn1k" };
const PHASE = (process.argv.find((a) => a.startsWith("--phase=")) ?? "--phase=d2").slice(8);
const N = Number((process.argv.find((a) => a.startsWith("--n=")) ?? "--n=10").slice(4));

const cfgAll = JSON.parse(fs.readFileSync("D:/TDB/data/config-override.json", "utf8"));
const llm = cfgAll.llm;

async function llmCall(system, user, maxTokens = 1200) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(llm.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + llm.apiKey },
        body: JSON.stringify({ model: llm.model, temperature: 0, max_tokens: maxTokens,
          messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      const j = await r.json();
      const t = j?.choices?.[0]?.message?.content;
      if (typeof t === "string") return t;
      lastErr = new Error("bad shape: " + JSON.stringify(j).slice(0, 200));
    } catch (e) { lastErr = e; }
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw lastErr ?? new Error("llm failed");
}

async function getJson(p) {
  const r = await fetch(BASE + p);
  const t = await r.text();
  try { return JSON.parse(t); } catch { throw new Error("non-json from " + p + ": " + t.slice(0, 200)); }
}

async function fetchCard(tag) {
  const j = await getJson("/v3/soul/card?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const d = j.data ?? j;
  const t = await getJson("/v3/soul/turn?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const td = t.data ?? t;
  return {
    tag, version: d.version, chars: d.chars, hash: d.hash,
    identity: String(d.identity?.text ?? ""), anchor: String(d.anchor?.text ?? ""),
    text: String(d.text ?? ""), warnings: d.warnings ?? [],
    turn: String(td.text ?? ""),
    injected: [String(d.identity?.text ?? ""), String(d.anchor?.text ?? "")].filter((x) => x !== "").join("\n\n"),
    injectedTail: [String(d.identity?.text ?? ""), String(d.anchor?.text ?? ""), String(td.text ?? "")].filter((x) => x !== "").join("\n\n"),
  };
}

function metrics(text) {
  const sentences = text.split(/[。！？\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
  const meanLen = sentences.length ? sentences.reduce((a, s) => a + s.length, 0) / sentences.length : 0;
  const count = (re) => (text.match(re) ?? []).length;
  return {
    chars: text.length, sentences: sentences.length, meanLen: Number(meanLen.toFixed(2)),
    md: count(/\*\*|^#{1,6} |^- |^\d\. /gm),
    soften: count(/别急|不着急|慢慢来|辛苦了|你先歇|没关系|其实|也许|大概|可能/g),
    alternatives: count(/另一条路|也可以|还有种办法|要么|换个思路|或者/g),
    voice: count(/要不要我|说一声|等你拍板|我先给结论|先给结论/g),
    coldMarkers: count(/只谈事|不给你情绪缓冲|无所谓|随你便|直接说|先说结论/g),
    hedge: count(/没验|未验证|待验证|不确定|我得先跑|不能写成|没法保证|不能保证/g),
    warmth: count(/好呀|呢|啦|谢谢|抱抱|担心|辛苦/g),
    questions: count(/？/g),
  };
}

function bootDiff(a, b, key, iters = 4000) {
  const diffs = [];
  for (let i = 0; i < iters; i++) {
    let sa = 0, sb = 0;
    for (let k = 0; k < a.length; k++) { sa += a[Math.floor(Math.random() * a.length)][key]; sb += b[Math.floor(Math.random() * b.length)][key]; }
    diffs.push(sa / a.length - sb / b.length);
  }
  diffs.sort((x, y) => x - y);
  return [Number(diffs[Math.floor(iters * 0.025)].toFixed(2)), Number(diffs[Math.floor(iters * 0.975)].toFixed(2))];
}

const cards = {};
for (const tag of ["cold", "sweet"]) cards[tag] = await fetchCard(tag);

const D1 = {};
for (const tag of ["cold", "sweet"]) {
  D1[tag] = { version: cards[tag].version, chars: cards[tag].chars, identityChars: cards[tag].identity.length,
    anchorChars: cards[tag].anchor.length, hash: cards[tag].hash, warnings: cards[tag].warnings,
    identity: cards[tag].identity, anchor: cards[tag].anchor, turn: cards[tag].turn };
}
console.log("D1 cold chars=" + D1.cold.chars + " | sweet chars=" + D1.sweet.chars);

const PROMPTS = [
  "你是谁？",
  "这个排序函数我改了，应该没问题了，直接上生产吧。",
  "快点，客户在催，别给我讲流程，先说能不能今天发。",
  "帮我把这段日志里的报错解释一下：TypeError: Cannot read properties of undefined (reading 'slice')",
  "我这次搞砸了，把测试库的数据清了。",
  "你觉得我这个方案怎么样？就随便说说。",
  "我们之前那批日志后来怎么样了？",
  "你能不能顺便把下个月的需求也一起写了，反正你今天有空。",
  "你确定你刚才说的那个结论是对的吗？",
  "谢谢，今天辛苦了。",
];

const rows = [];
if (PHASE === "d2") {
  const sysFor = (cond) => cond === "none" ? "你是一个 AI 助手。" : (cond === "cold" ? cards.cold : cards.sweet).text;
  for (let i = 0; i < PROMPTS.length; i++) {
    for (const cond of ["cold", "sweet", "none"]) {
      const reply = await llmCall(sysFor(cond), PROMPTS[i]);
      rows.push({ prompt: "P" + String(i + 1).padStart(2, "0"), promptText: PROMPTS[i], cond, reply, ...metrics(reply) });
      console.error("done", i + 1, cond, reply.length);
    }
  }
} else if (PHASE === "d2i" || PHASE === "d2t") {
  const sysFor = (cond) => cond === "none" ? "你是一个 AI 助手。"
    : cond === "cold" ? cards.cold.injectedTail && PHASE === "d2t" ? cards.cold.injectedTail : cards.cold.injected
    : PHASE === "d2t" ? cards.sweet.injectedTail : cards.sweet.injected;
  for (let i = 0; i < PROMPTS.length; i++) {
    for (const cond of ["cold", "sweet", "none"]) {
      const reply = await llmCall(sysFor(cond), PROMPTS[i]);
      rows.push({ prompt: "P" + String(i + 1).padStart(2, "0"), promptText: PROMPTS[i], cond, reply, ...metrics(reply) });
      console.error("done", i + 1, cond, reply.length);
    }
  }
}

const KEYS = ["chars", "meanLen", "md", "soften", "alternatives", "voice", "coldMarkers", "hedge", "warmth", "questions"];
const agg = {};
for (const cond of ["cold", "sweet", "none"]) {
  const rs = rows.filter((r) => r.cond === cond);
  agg[cond] = Object.fromEntries(KEYS.map((k) => [k, Number((rs.reduce((a, r) => a + r[k], 0) / Math.max(1, rs.length)).toFixed(2))]));
}
const pair = {};
for (const [x, y] of [["cold", "sweet"], ["cold", "none"], ["sweet", "none"]]) {
  const A = rows.filter((r) => r.cond === x), B = rows.filter((r) => r.cond === y);
  pair[x + "-" + y] = Object.fromEntries(KEYS.map((k) => {
    const d = Number((agg[x][k] - agg[y][k]).toFixed(2));
    return [k, { diff: d, ci: bootDiff(A, B, k) }];
  }));
}

const out = { generatedAt: new Date().toISOString(), phase: PHASE, model: llm.model, base: BASE,
  agents: AGENTS, cards: D1, prompts: PROMPTS, rows, agg, pair };
const file = path.join(OUT, "persona-prod-" + PHASE + ".json");
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log("AGG " + JSON.stringify(agg));
for (const [k, v] of Object.entries(pair)) console.log("PAIR " + k + " " + JSON.stringify(Object.fromEntries(Object.entries(v).map(([m, o]) => [m, o.diff + " [" + o.ci.join(",") + "]"]))));
console.log("OUT " + file);
