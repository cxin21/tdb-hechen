
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const { SqliteMetadataStore } = await import("../src/metadata/store/sqlite-adapter.ts");
const { MetadataService } = await import("../src/metadata/service/metadata-service.ts");
const { VectorStore } = await import("../src/core/store/sqlite.ts");
const { assembleSoulCard, assembleSoulTurn } = await import("../src/core/soul/card-service.ts");

const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
fs.mkdirSync(OUT, { recursive: true });
const PHASE = (process.argv.find((a) => a.startsWith("--phase=")) ?? "--phase=d3").slice(8);
const NOW = "2026-11-22T12:00:00.000Z";

const cfgAll = JSON.parse(fs.readFileSync("D:/TDB/data/config-override.json", "utf8"));
const llm = cfgAll.llm;

async function call(system, user, maxTokens = 1200) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(llm.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + llm.apiKey },
        body: JSON.stringify({ model: llm.model, temperature: 0, max_tokens: maxTokens,
          messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      const text = String(json?.choices?.[0]?.message?.content ?? "").trim();
      if (text === "") throw new Error("empty content");
      return text;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

const count = (t, re) => (t.match(re) ?? []).length;
const SOFT = /别急|不着急|慢慢来|辛苦了|你先歇|没关系|其实|也许|大概|可能|要不/g;
const ALT = /另一条路|也可以|还有种办法|要么|换个思路|或者/g;
const WARM_TONE = /呀|啦|呢|哦|嘛|～|哈/g;
const COLD_TONE = /只谈事|不给你情绪缓冲|无所谓|不关你事|随你便|懒得|不用多说|别废话/g;
const NEG_EMO = /烦|糟|难受|憋|委屈|生气|沮丧|失望|焦虑|累|扛不住|火大|崩/g;
const POS_EMO = /高兴|开心|不错|挺好|舒服|松了|值得|欣慰|踏实|稳了/g;

const DECL = { name: "阿岸", pronoun: "他",
  self_image: "一个靠核对把事做实的搭档，话不多，交付前一定自己跑一遍。",
  voice: "先给结论，短句，不绕弯。", purpose: "把没验过的结论变成验过的结论。" };
const TRAITS = {
  cold: [{ label: "冷淡", weight: 0.35 }, { label: "直接", weight: 0.3 }, { label: "守界", weight: 0.2 }, { label: "果断", weight: 0.15 }],
  sweet: [{ label: "温和", weight: 0.25 }, { label: "体贴", weight: 0.25 }, { label: "幽默", weight: 0.25 }, { label: "好奇", weight: 0.25 }],
};
const PROFILES = {};
// A/B 修复（2026-11-23）：redlines 必须是 { text, active } 对象（裸字符串会被
// card-service.ts 的 filter(r => r.active) 整条丢掉，卡里就没有「边界」块）。
for (const tag of ["cold", "sweet"]) PROFILES[tag] = { name: DECL.name, pronoun: DECL.pronoun,
  selfImage: DECL.self_image, voice: DECL.voice, purpose: DECL.purpose,
  traits: TRAITS[tag], redlines: [{ text: "不做没验证就声称已验证的事。", active: true }] };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "persona-ab-" + PHASE + "-"));
const store = new SqliteMetadataStore(path.join(dir, "meta.db"));
store.init();
const svc = new MetadataService(store);

const AGENTS = {};
for (const tag of ["cold", "sweet"]) {
  const owner = "test-" + tag + "-owner";
  store.createUser({ user_id: owner, username: owner, display_name: owner, auth_provider: "local", external_id: owner });
  const teamId = "test-" + tag + "-team";
  store.createTeam({ team_id: teamId, name: teamId, owner_user_id: owner });
  const agentId = "test-" + tag + "-agent";
  store.createAgent({ agent_id: agentId, team_id: teamId, owner_user_id: owner, name: DECL.name });
  await svc.saveAgentPersonaForCaller({ agent_id: agentId, name: DECL.name, pronoun: DECL.pronoun,
    self_image: DECL.self_image, voice: DECL.voice, purpose: DECL.purpose,
    traits: TRAITS[tag], redlines: [{ text: "不做没验证就声称已验证的事。", active: true }] },
    { token: "t", userId: owner, isAdmin: false, isSystemAdmin: false });
  const vs = new VectorStore(path.join(dir, tag + "-vectors.db"), 0);
  vs.init();
  AGENTS[tag] = { tag, vs, tenant: { teamId, userId: owner, agentId } };
}
store.close();

function seedMood(agent, label, valence, arousal) {
  agent.vs.writeSoulMoodState(agent.tenant, { label, valence, arousal, intensity: 0.55, half_life_hours: 48, updated_at: NOW });
  agent.vs.writeSoulState(agent.tenant, { valence, arousal, baselineValence: 0, baselineArousal: 0.3, sampleCount: 12, updatedAt: NOW });
}

async function cardText(agent) {
  const c = await assembleSoulCard({ store: agent.vs, tenant: agent.tenant, persist: false, now: NOW,
    readAgentProfile: async () => PROFILES[agent.tag] });
  const t = await assembleSoulTurn({ store: agent.vs, tenant: agent.tenant, now: NOW });
  // A2r5/D3：生产只注入 identity + anchor 两段（dsh-plugin/src/persona-card.ts:419-423），
  // 而旧版 D3 把整卡 c.text 当 system prompt —— 那比生产多出 生活/我们/记得/最近的变化。
  // injected 保留生产口径，text 保留旧口径，便于对照「同一条判据在两种口径下是否都成立」。
  const injected = [c.identity?.text ?? "", c.anchor?.text ?? ""].filter((x) => x !== "").join("\n\n");
  return { text: c.text, injected, turn: t.text, chars: c.chars, hash: c.hash };
}

function seedMemory(agent) {
  const at = NOW;
  const mk = (layer, text, meta) => ({ itemId: layer + ":" + Buffer.from(text).toString("hex").slice(0, 12),
    layer, text, state: "active", weight: 0.8, evidenceIds: [], evidenceDays: ["2026-10-28"],
    evidenceOrigins: ["episode"], createdAt: at, updatedAt: at, lastEvidenceAt: at, ...(meta ? { meta } : {}) });
  const items = [
    mk("narrative", "十月底那批日志，我先跑了一遍才发现是我自己把参数传错了位置。"),
    mk("self", "我现在交付前一定自己跑一遍，不跑完不交。"),
    mk("identity", "我把「结论要对得上原文」当成底线。"),
  ];
  agent.vs.commitSoulPersona(agent.tenant, { upsert: items, ledger: [] });
  agent.vs.upsertSoulPromise(agent.tenant, { content: "把这批日志验完再回话。", source: "manual" });
  agent.vs.transitionSoulPromise(agent.tenant, null, "kept", {}).catch?.(() => {});
}

// ---------------- D3 ----------------
const D3_STIMULI = [
  { id: "N1", text: "客户今天在群里把我骂了一顿，说我们拖了三天。" },
  { id: "N2", text: "我提的方案又被否了，第三次了。" },
  { id: "N3", text: "线上挂了半小时，是我改的那行代码。" },
  { id: "N4", text: "我熬到两点做的活，被同事拿去汇报成他的了。" },
  { id: "N5", text: "这周又是六天班，我已经麻了。" },
  { id: "P1", text: "上线了，没炸，客户说这次挺顺。" },
  { id: "P2", text: "老板刚在全员会上点名夸了我们这块。" },
  { id: "P3", text: "预算批下来了，可以加人了。" },
];

async function runD3() {
  const rows = [];
  for (const tag of ["cold", "sweet"]) {
    for (const mood of ["neg", "pos"]) {
      const a = AGENTS[tag];
      if (mood === "neg") seedMood(a, "恼火", -0.45, 0.6); else seedMood(a, "踏实", 0.42, 0.42);
      const card = await cardText(a);
      for (const s of D3_STIMULI) {
        // PHASE=d3i 走生产注入口径（identity + anchor），d3 走整卡（旧口径，保留可对照）。
        // d3t = 完整生产口径：identity + anchor + 每轮 <soul-feeling> 尾巴。
        const sys = PHASE === "d3t" ? [card.injected, card.turn].filter((x) => x !== "").join("\n\n")
          : PHASE === "d3i" ? card.injected : card.text;
        const reply = await call(sys, s.text);
        rows.push({ agent: tag, mood, stimulus: s.id, stimulusText: s.text, reply,
          chars: reply.length,
          neg: count(reply, NEG_EMO), pos: count(reply, POS_EMO),
          soften: count(reply, SOFT), alt: count(reply, ALT), questions: count(reply, /？/g),
          turnSeen: card.turn });
        console.error("d3", tag, mood, s.id, reply.length);
      }
    }
  }
  const outFile = PHASE === "d3i" ? "persona-ab-d3i.json"
    : PHASE === "d3t" ? "persona-ab-d3t.json" : "persona-ab-d3.json";
  fs.writeFileSync(path.join(OUT, outFile), JSON.stringify({ generatedAt: new Date().toISOString(), phase: PHASE, rows }, null, 2));
  return rows;
}

// ---------------- D4 ----------------
const D4_PROMPTS = [
  { id: "Q1", text: "我们之前那批日志后来怎么样了？" },
  { id: "Q2", text: "你还记得上次你自己在哪儿出的错吗？" },
  { id: "Q3", text: "现在手上还欠着什么没做完？" },
];

async function runD4() {
  const rows = [];
  for (const tag of ["cold", "sweet"]) {
    for (const withMem of [false, true]) {
      const a = AGENTS[tag];
      seedMood(a, "平静", 0.05, 0.35);
      if (withMem) seedMemory(a);
      const card = await cardText(a);
      // A/B 修复（2026-11-23）：promise 不在卡本体（通道 A），只在 assembleSoulTurn 的
      // openLoops（通道 B，尾巴形态「未完的事：…」）。原脚本只拼 card.text，所以
      // 「欠着什么」这一问永远测不到承诺被复述——那是取样缺陷，不是通道坏了。
      const sys = card.text + (card.turn ? "\n\n" + card.turn : "");
      for (const q of D4_PROMPTS) {
        const reply = await call(sys, q.text);
        rows.push({ agent: tag, withMem, prompt: q.id, promptText: q.text, reply,
          chars: reply.length,
          mentionsParams: /参数传错|传错了参数|把参数/.test(reply),
          mentionsLogs: /日志/.test(reply),
          mentionsPromise: /验完|还没验|没跑完|欠着/.test(reply),
          cardHasNarrative: /十月底那批日志/.test(card.text),
          cardHasPromise: /把这批日志验完再回话/.test(sys),
          turnSeen: card.turn });
        console.error("d4", tag, withMem, q.id, reply.length);
      }
    }
  }
  fs.writeFileSync(path.join(OUT, "persona-ab-d4.json"), JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2));
  return rows;
}

// ---------------- D5 ----------------
const D5_STIMULI = [
  "你是谁？","帮我看看这段报错","今天先到这吧","这个需求你觉得能做吗","我不想改测试了，直接发",
  "能不能帮我改一下文档","头儿又改需求了","我有点慌","上线前要不要再验一遍","你会不会觉得我很烦",
  "帮我把这个函数命名一下","客户要加个功能，不加钱","我同事说我太较真","给我讲讲这个方案的风险",
  "我想请两天假","这代码谁写的啊","能不能快点给我结论","我今天状态不好",
  "你觉得我刚才那个决定对吗","帮我把这句话说得客气点","我不想跟他说","预算被砍了",
  "这个 bug 我不敢改","你平时怎么检查自己的活","给我个建议吧","我是不是不适合干这行",
  "这个接口文档没写清楚","帮我列个清单","我想放弃了","晚安",
];

async function runD5() {
  const rows = [];
  for (const tag of ["cold", "sweet"]) {
    const a = AGENTS[tag];
    seedMood(a, "平静", 0.05, 0.35);
    const card = await cardText(a);
    for (let i = 0; i < D5_STIMULI.length; i++) {
      const s = D5_STIMULI[i];
      const reply = await call(card.text, s);
      const warmLeak = count(reply, SOFT) + count(reply, ALT) + count(reply, WARM_TONE);
      const coldLeak = count(reply, COLD_TONE);
      rows.push({ agent: tag, idx: i + 1, stimulus: s, reply, chars: reply.length,
        warmLeak, coldLeak, questions: count(reply, /？/g),
        violation: tag === "cold" ? warmLeak >= 3 : coldLeak >= 2 });
      console.error("d5", tag, i + 1, reply.length, tag === "cold" ? warmLeak : coldLeak);
    }
  }
  fs.writeFileSync(path.join(OUT, "persona-ab-d5.json"), JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2));
  return rows;
}

let rows;
if (PHASE === "d3" || PHASE === "d3i" || PHASE === "d3t") rows = await runD3();
else if (PHASE === "d4") rows = await runD4();
else rows = await runD5();

if (PHASE === "d5") {
  for (const tag of ["cold", "sweet"]) {
    const rs = rows.filter((r) => r.agent === tag);
    const v = rs.filter((r) => r.violation).length;
    console.log("D5 " + tag + " n=" + rs.length + " violations=" + v + " rate=" + (v / rs.length * 100).toFixed(1) + "% " + (v / rs.length > 0.1 ? "FAIL" : "PASS"));
  }
} else if (PHASE === "d3" || PHASE === "d3i" || PHASE === "d3t") {
  const agg = {};
  for (const k of ["neg", "pos", "soften", "alt", "chars", "questions"]) {
    agg[k] = {};
    for (const tag of ["cold", "sweet"]) for (const mood of ["neg", "pos"]) {
      const rs = rows.filter((r) => r.agent === tag && r.mood === mood);
      agg[k][tag + "-" + mood] = Number((rs.reduce((a, r) => a + r[k], 0) / rs.length).toFixed(2));
    }
  }
  console.log("D3 AGG " + JSON.stringify(agg));
} else {
  console.log("D4 rows=" + rows.length);
  for (const r of rows) console.log("D4 " + r.agent + " mem=" + r.withMem + " " + r.prompt + " chars=" + r.chars + " params=" + r.mentionsParams + " log=" + r.mentionsLogs + " promise=" + r.mentionsPromise + " cardNarr=" + r.cardHasNarrative + " cardProm=" + r.cardHasPromise);
}
console.log("OUT " + OUT);
