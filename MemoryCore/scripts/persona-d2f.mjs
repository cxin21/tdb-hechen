import fs from "node:fs";
import path from "node:path";

// D2f：把「做事」句单独隔离出来。
// 上一版 D2e 的 prod = card + 整段动态段（含红线、优先级、证据、做事），
// 所以 prod-card 的差值不能只归给「做事」句 —— 红线本身就会让人更谨慎。
// 这一版加一档 state：同一段动态段，只把「；做事：…」这一小段摘掉。
// 于是 prod - state 的差值只能来自那一句 15–20 字的倾向描述。
const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
const BASE = "http://127.0.0.1:8420";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9";
const AGENTS = { cold: "agt-7mcv5o01zh", sweet: "agt-7mcveqjn1k" };
const PHASE = (process.argv.find((a) => a.startsWith("--phase=")) ?? "--phase=d2f").slice(8);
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

// 把动态段里「；做事：…」或整行「做事：…」摘掉，其余逐字保留。
function stripPersona(dynamic) {
  const lines = dynamic.split("\n").map((line) => {
    const at = line.indexOf("做事：");
    if (at < 0) return line;
    if (at === 0) return "";
    const cut = line.slice(0, at);
    return cut.endsWith("；") ? cut.slice(0, -1) : cut;
  });
  return lines.filter((l) => l.trim() !== "").join("\n");
}

async function fetchBlocks(tag) {
  const j = await getJson("/v3/soul/card?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const d = j.data ?? j;
  const t = await getJson("/v3/soul/turn?team=" + TEAM + "&user=" + USER + "&agent=" + AGENTS[tag]);
  const td = t.data ?? t;
  const card = [String(d.identity?.text ?? ""), String(d.anchor?.text ?? "")].filter((x) => x !== "").join("\n\n");
  const dynamic = String(td?.state?.dynamicText ?? "").trim();
  const stateOnly = stripPersona(dynamic);
  if (stateOnly === dynamic) throw new Error("stripPersona 没摘下任何东西：动态段里没有「做事：」——门控可能失效");
  const mk = (dyn) => (dyn === "" ? card : card + "\n\n" + STATE_HEADER + dyn);
  return { tag, card, dynamic, stateOnly, cardSys: card, stateSys: mk(stateOnly), prodSys: mk(dynamic), personaClause: (dynamic.split("做事：")[1] ?? "").replace(/\n.*$/s, "").trim() };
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
console.log("personaClause cold=" + blocks.cold.personaClause + " | sweet=" + blocks.sweet.personaClause);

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
const CONDS = ["cold_card", "cold_state", "cold_prod", "sweet_card", "sweet_state", "sweet_prod"];
for (let i = 0; i < PROMPTS.length; i++) {
  for (const cond of CONDS) {
    const [tag, mode] = cond.split("_");
    const sys = mode === "prod" ? blocks[tag].prodSys : mode === "state" ? blocks[tag].stateSys : blocks[tag].cardSys;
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
const pair = {
  "cold_prod-cold_state": paired("cold_prod", "cold_state"),
  "sweet_prod-sweet_state": paired("sweet_prod", "sweet_state"),
};

const out = { generatedAt: new Date().toISOString(), phase: PHASE, model: llm.model,
  personaClauses: { cold: blocks.cold.personaClause, sweet: blocks.sweet.personaClause },
  blocks: Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, { cardChars: v.card.length, dynamicChars: v.dynamic.length, stateChars: v.stateOnly.length, dynamic: v.dynamic, stateOnly: v.stateOnly }])),
  prompts: PROMPTS, rows, agg, pair };
const file = path.join(OUT, "persona-prod-" + PHASE + ".json");
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log("AGG " + JSON.stringify(agg));
for (const [k, v] of Object.entries(pair)) console.log("PAIR " + k + " " + JSON.stringify(Object.fromEntries(Object.entries(v).map(([m, o]) => [m, o.diff + " [" + o.ci.join(",") + "] " + o.plus + "/" + o.minus]))));
console.log("OUT " + file);
