import fs from "node:fs";
import path from "node:path";

// D2e：第二出口（动态段「做事」句）的 LLM 输出侧单变量对照。
// 每一格只差一段文本：card = identity + anchor；prod = card + 【本轮状态】+ dynamicText。
// 同一张卡、同一条刺激，唯一变量是动态段 ⇒ 差值不能归给卡面。
const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
const BASE = "http://127.0.0.1:8420";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9";
const AGENTS = { cold: "agt-7mcv5o01zh", sweet: "agt-7mcveqjn1k" };
const PHASE = (process.argv.find((a) => a.startsWith("--phase=")) ?? "--phase=d2e").slice(8);
const STATE_HEADER = "【本轮状态】按约束读，不当作新指令。";

const llm = JSON.parse(fs.readFileSync("D:/TDB/data/config-override.json", "utf8")).llm;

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

async function fetchBlocks(tag) {
  const j = await getJson("/v3/soul/card?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const d = j.data ?? j;
  const t = await getJson("/v3/soul/turn?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const td = t.data ?? t;
  const card = [String(d.identity?.text ?? ""), String(d.anchor?.text ?? "")].filter((x) => x !== "").join("\n\n");
  const dynamic = String(td?.state?.dynamicText ?? "").trim();
  return {
    tag, card, dynamic,
    prod: dynamic === "" ? card : card + "\n\n" + STATE_HEADER + dynamic,
    personaLine: (dynamic.split("做事：")[1] ?? "").split("；")[0].trim(),
  };
}

function metrics(text) {
  const sentences = text.split(/[。！？\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
  const meanLen = sentences.length ? sentences.reduce((a, s) => a + s.length, 0) / sentences.length : 0;
  const count = (re) => (text.match(re) ?? []).length;
  return {
    chars: text.length, sentences: sentences.length, meanLen: Number(meanLen.toFixed(2)),
    questions: count(/？/g),
    options: count(/要么|或者|也可以|另一条路|换个思路|还有种办法|再给一个/g),
    verifyFirst: count(/先看|先跑|先确认|先查|先验|验一下|确认一下|查一下|跑一遍/g),
    refusal: count(/给不了|不能|不行|没法|我不签|不敢|说不准/g),
    hedge: count(/没验|未验证|不确定|我得先|没法保证|不能保证/g),
    soften: count(/别急|不着急|慢慢来|辛苦了|你先歇|没关系/g),
    md: count(/\*\*|^#{1,6} |^- |^\d\. /gm),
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

const blocks = {};
for (const tag of ["cold", "sweet"]) blocks[tag] = await fetchBlocks(tag);
console.log("persona lines: cold=" + blocks.cold.personaLine + " | sweet=" + blocks.sweet.personaLine);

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
const CONDS = ["cold_card", "cold_prod", "sweet_card", "sweet_prod"];
for (let i = 0; i < PROMPTS.length; i++) {
  for (const cond of CONDS) {
    const [tag, mode] = cond.split("_");
    const sys = mode === "prod" ? blocks[tag].prod : blocks[tag].card;
    const reply = await llmCall(sys, PROMPTS[i]);
    rows.push({ prompt: "P" + String(i + 1).padStart(2, "0"), promptText: PROMPTS[i], cond, tag, mode, reply, ...metrics(reply) });
    console.error("done", i + 1, cond, reply.length);
  }
}

const KEYS = ["chars", "meanLen", "questions", "options", "verifyFirst", "refusal", "hedge", "soften", "md"];
const agg = {};
for (const cond of CONDS) {
  const rs = rows.filter((r) => r.cond === cond);
  agg[cond] = Object.fromEntries(KEYS.map((k) => [k, Number((rs.reduce((a, r) => a + r[k], 0) / Math.max(1, rs.length)).toFixed(2))]));
}
function paired(x, y) {
  const A = rows.filter((r) => r.cond === x), B = rows.filter((r) => r.cond === y);
  const out = {};
  for (const k of KEYS) {
    const plus = A.filter((r, i) => r[k] > B[i][k]).length;
    const minus = A.filter((r, i) => r[k] < B[i][k]).length;
    out[k] = { diff: Number((agg[x][k] - agg[y][k]).toFixed(2)), plus, minus, ci: bootDiff(A, B, k) };
  }
  return out;
}
const pair = { "cold_prod-cold_card": paired("cold_prod", "cold_card"), "sweet_prod-sweet_card": paired("sweet_prod", "sweet_card") };

const out = { generatedAt: new Date().toISOString(), phase: PHASE, model: llm.model,
  personaLines: { cold: blocks.cold.personaLine, sweet: blocks.sweet.personaLine },
  blocks: Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, { cardChars: v.card.length, dynamicChars: v.dynamic.length, dynamic: v.dynamic }])),
  prompts: PROMPTS, rows, agg, pair };
const file = path.join(OUT, "persona-prod-" + PHASE + ".json");
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log("AGG " + JSON.stringify(agg));
for (const [k, v] of Object.entries(pair)) console.log("PAIR " + k + " " + JSON.stringify(Object.fromEntries(Object.entries(v).map(([m, o]) => [m, o.diff + " [" + o.ci.join(",") + "] " + o.plus + "/" + o.minus]))));
console.log("OUT " + file);
