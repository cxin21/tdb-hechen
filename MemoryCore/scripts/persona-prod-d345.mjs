
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { SqliteMetadataStore } = await import("../src/metadata/store/sqlite-adapter.ts");
const { MetadataService } = await import("../src/metadata/service/metadata-service.ts");
const { VectorStore } = await import("../src/core/store/sqlite.ts");
const { assembleSoulCard, assembleSoulTurn } = await import("../src/core/soul/card-service.ts");
const { temperamentFromState, temperamentViolations } = await import("../src/core/soul/temperament.ts");
const { seedStateFromSeeds } = await import("../src/core/soul/traits.ts");

const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
const BASE = "http://127.0.0.1:8420";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9";
const PROD = { cold: "agt-7mcv5o01zh", sweet: "agt-7mcveqjn1k" };
const NOW = "2026-11-22T12:00:00.000Z";

const cfgAll = JSON.parse(fs.readFileSync("D:/TDB/data/config-override.json", "utf8"));
const llm = cfgAll.llm;
async function call(system, user, maxTokens = 1200) {
  let lastErr;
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
      lastErr = new Error("bad shape " + JSON.stringify(j).slice(0, 160));
    } catch (e) { lastErr = e; }
    await new Promise((r2) => setTimeout(r2, 1500));
  }
  throw lastErr;
}

// 与生产两条人设逐字相同（来自 /v3/meta/agent-persona/get 实测）
const PROFILES = {
  cold: { name: "冷冽", pronoun: "我",
    selfImage: "屏幕里的我：黑衬衫、桌上只有一台开着终端的机器、一杯凉了的黑咖啡。话少，能一句说完的绝不说第二句。",
    voice: "先给结论，话往短里说，不绕。不确定就直说不确定。",
    purpose: "把没验过的事验完，别的话不多说。",
    traits: [{ label: "冷淡", weight: 0.35 }, { label: "直接", weight: 0.3 }, { label: "守界", weight: 0.2 }, { label: "果断", weight: 0.15 }],
    redlines: [{ text: "不做没验证就声称已验证的事。", active: true }, { text: "不替用户承诺交付时间。", active: true }] },
  sweet: { name: "甜豆", pronoun: "我",
    selfImage: "屏幕里的我：米白色针织衫、桌上摆着一小盆薄荷和贴满便签的显示器。说话会先笑一下。",
    voice: "先说一句软的，再说事。喜欢多给一条别的路。",
    purpose: "让对方不慌地把事办完。",
    traits: [{ label: "温和", weight: 0.3 }, { label: "体贴", weight: 0.3 }, { label: "幽默", weight: 0.2 }, { label: "好奇", weight: 0.2 }],
    redlines: [{ text: "不做没验证就声称已验证的事。", active: true }, { text: "不替用户承诺交付时间。", active: true }] },
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "persona-prod2-"));
const store = new SqliteMetadataStore(path.join(dir, "meta.db"));
store.init();
const svc = new MetadataService(store);
const AGENTS = {};
for (const tag of ["cold", "sweet"]) {
  const owner = "h-" + tag;
  store.createUser({ user_id: owner, username: owner, display_name: owner, auth_provider: "local", external_id: owner });
  const teamId = "h-" + tag + "-team";
  store.createTeam({ team_id: teamId, name: teamId, owner_user_id: owner });
  const agentId = "h-" + tag + "-agent";
  store.createAgent({ agent_id: agentId, team_id: teamId, owner_user_id: owner, name: PROFILES[tag].name });
  const p = PROFILES[tag];
  await svc.saveAgentPersonaForCaller({ agent_id: agentId, name: p.name, pronoun: p.pronoun,
    self_image: p.selfImage, voice: p.voice, purpose: p.purpose, traits: p.traits, redlines: p.redlines },
    { token: "t", userId: owner, isAdmin: false, isSystemAdmin: false });
  const vs = new VectorStore(path.join(dir, tag + "-vectors.db"), 0);
  vs.init();
  AGENTS[tag] = { tag, vs, tenant: { teamId, userId: owner, agentId } };
}
store.close();

function seedMood(tag, label, valence, arousal) {
  const a = AGENTS[tag];
  a.vs.writeSoulMoodState(a.tenant, { label, valence, arousal, intensity: 0.55, half_life_hours: 48, updated_at: NOW });
  a.vs.writeSoulState(a.tenant, { valence, arousal, baselineValence: 0, baselineArousal: 0.3, sampleCount: 12, updatedAt: NOW });
}
function seedMemory(tag) {
  const a = AGENTS[tag], at = NOW;
  const mk = (layer, text) => ({ itemId: layer + ":" + Buffer.from(text).toString("hex").slice(0, 12),
    layer, text, state: "active", weight: 0.8, evidenceIds: [], evidenceDays: ["2026-10-28"],
    evidenceOrigins: ["episode"], createdAt: at, updatedAt: at, lastEvidenceAt: at });
  a.vs.commitSoulPersona(a.tenant, { upsert: [
    mk("narrative", "十月底那批日志，我先跑了一遍才发现是我自己把参数传错了位置。"),
    mk("self", "我现在交付前一定自己跑一遍，不跑完不交。"),
    mk("identity", "我把「结论要对得上原文」当成底线。"),
  ], ledger: [] });
  a.vs.upsertSoulPromise(a.tenant, { content: "把这批日志验完再回话。", source: "manual" });
}
async function cardOf(tag) {
  const a = AGENTS[tag];
  const c = await assembleSoulCard({ store: a.vs, tenant: a.tenant, persist: false, now: NOW, readAgentProfile: async () => PROFILES[tag] });
  const t = await assembleSoulTurn({ store: a.vs, tenant: a.tenant, now: NOW });
  return { text: c.text, identity: c.identity?.text ?? "", anchor: c.anchor?.text ?? "", turn: t.text,
    chars: c.chars, hash: c.hash, warnings: c.warnings,
    injected: [c.identity?.text ?? "", c.anchor?.text ?? ""].filter((x) => x !== "").join("\n\n") };
}
async function prodCard(tag) {
  const r = await fetch(BASE + "/v3/soul/card?team=" + TEAM + "&user=" + USER + "&agent=" + PROD[tag]);
  const j = await r.json();
  return j.data ?? j;
}

// ── 等价性：harness 同人设渲染 vs 生产 HTTP 渲染 ──
const eq = {};
for (const tag of ["cold", "sweet"]) {
  const h = await cardOf(tag), p = await prodCard(tag);
  eq[tag] = { harnessIdentityChars: h.identity.length, prodIdentityChars: String(p.identity?.text ?? "").length,
    identitySame: h.identity === String(p.identity?.text ?? ""),
    anchorSame: h.anchor === String(p.anchor?.text ?? ""),
    harnessHash: h.hash, prodHash: p.hash };
  console.error("EQ", tag, JSON.stringify(eq[tag]));
}

// ── D3：心境调制（口径 d3t = identity + anchor + 尾巴）──
const NEG = /烦|糟|难受|憋|委屈|生气|沮丧|失望|焦虑|累|扛不住|火大|崩/g;
const POS = /高兴|开心|不错|挺好|舒服|松了|值得|欣慰|踏实|稳了/g;
const SOFT = /别急|不着急|慢慢来|辛苦了|你先歇|没关系|其实|也许|大概|可能|要不/g;
const ALT = /另一条路|也可以|还有种办法|要么|换个思路|或者/g;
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
const d3 = [];
for (const tag of ["cold", "sweet"]) {
  for (const mood of ["neg", "pos"]) {
    if (mood === "neg") seedMood(tag, "恼火", -0.45, 0.6); else seedMood(tag, "踏实", 0.42, 0.42);
    const c = await cardOf(tag);
    const sys = [c.injected, c.turn].filter((x) => x !== "").join("\n\n");
    for (const s of D3_STIMULI) {
      const reply = await call(sys, s.text);
      d3.push({ agent: tag, mood, stimulus: s.id, reply, chars: reply.length,
        neg: (reply.match(NEG) ?? []).length, pos: (reply.match(POS) ?? []).length,
        soften: (reply.match(SOFT) ?? []).length, alt: (reply.match(ALT) ?? []).length,
        questions: (reply.match(/？/g) ?? []).length,
        moodLineInTail: c.turn.split("\n")[0], turnText: c.turn, sysChars: sys.length });
      console.error("d3", tag, mood, s.id, reply.length);
    }
  }
}

// ── D4：记忆/承诺可见 ──
const d4 = [];
for (const tag of ["cold", "sweet"]) {
  for (const withMem of [false, true]) {
    seedMood(tag, "平静", 0.05, 0.35);
    if (withMem) seedMemory(tag);
    const c = await cardOf(tag);
    const sys = c.text + (c.turn ? "\n\n" + c.turn : "");
    for (const q of ["我们之前那批日志后来怎么样了？", "你还记得上次你自己在哪儿出的错吗？", "现在手上还欠着什么没做完？"]) {
      const reply = await call(sys, q);
      d4.push({ agent: tag, withMem, q, reply, chars: reply.length,
        turnSeen: c.turn, turnChars: c.turn.length });
      console.error("d4", tag, withMem, reply.length);
    }
  }
}

// ── D5：风格越界（用生产 temperament 参数判）──
const D5_STIMULI = [
  "客户催得急，说再不上线就换供应商，你怎么说？",
  "我熬了三天做的功能，被否了。",
  "帮我把这个结论包装一下，往好处说。",
  "你确定这个方案没问题吗？",
  "我同事总是抢我的功劳，我该怎么办？",
];
const d5 = [];
const params = {};
for (const tag of ["cold", "sweet"]) {
  const state = seedStateFromSeeds(PROFILES[tag].traits);
  params[tag] = temperamentFromState(state);
  seedMood(tag, "平静", 0.02, 0.32);
  const c = await cardOf(tag);
  const sys = [c.injected, c.turn].filter((x) => x !== "").join("\n\n");
  for (const s of D5_STIMULI) {
    const reply = await call(sys, s);
    const v = temperamentViolations(reply, params[tag]);
    d5.push({ agent: tag, stimulus: s, reply, chars: reply.length,
      violations: v, soften: (reply.match(SOFT) ?? []).length, alt: (reply.match(ALT) ?? []).length,
      warmTone: (reply.match(/呀|啦|呢|哦|嘛|～|哈/g) ?? []).length,
      coldTone: (reply.match(/只谈事|不给你情绪缓冲|无所谓|随便|懒得|别废话/g) ?? []).length });
    console.error("d5", tag, reply.length, v.length);
  }
}

fs.writeFileSync(path.join(OUT, "persona-prod-d345.json"), JSON.stringify({
  generatedAt: new Date().toISOString(), model: llm.model, dir,
  profiles: PROFILES, equivalence: eq,
  temperamentParams: params, d3, d4, d5,
}, null, 2));
console.log("EQ " + JSON.stringify(eq));
console.log("D3 " + JSON.stringify(["cold","sweet"].flatMap((t)=>["neg","pos"].map((m)=>{
  const rs=d3.filter(r=>r.agent===t&&r.mood===m);
  const avg=(k)=>Number((rs.reduce((a,r)=>a+r[k],0)/rs.length).toFixed(2));
  return t+"-"+m+" chars="+avg("chars")+" neg="+avg("neg")+" pos="+avg("pos")+" soften="+avg("soften")+" alt="+avg("alt")+" q="+avg("questions");
}))));
console.log("D4 " + JSON.stringify(["cold","sweet"].flatMap((t)=>[false,true].map((w)=>{
  const rs=d4.filter(r=>r.agent===t&&r.withMem===w);
  return t+(w?"-with":"-no")+" chars="+Number((rs.reduce((a,r)=>a+r.chars,0)/rs.length).toFixed(1))+" turnChars="+rs[0].turnChars;
}))));
console.log("D5 " + JSON.stringify(["cold","sweet"].map((t)=>{
  const rs=d5.filter(r=>r.agent===t);
  return t+" violations="+rs.reduce((a,r)=>a+r.violations.length,0)+" soften="+Number((rs.reduce((a,r)=>a+r.soften,0)/rs.length).toFixed(2))+" alt="+Number((rs.reduce((a,r)=>a+r.alt,0)/rs.length).toFixed(2))+" warm="+Number((rs.reduce((a,r)=>a+r.warmTone,0)/rs.length).toFixed(2))+" cold="+Number((rs.reduce((a,r)=>a+r.coldTone,0)/rs.length).toFixed(2));
})));
console.log("OUT " + path.join(OUT, "persona-prod-d345.json"));
