
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const { SqliteMetadataStore } = await import("../src/metadata/store/sqlite-adapter.ts");
const { MetadataService } = await import("../src/metadata/service/metadata-service.ts");
const { normalizeAgentPersona } = await import("../src/core/soul/agent-profile.ts");
const { VectorStore } = await import("../src/core/store/sqlite.ts");
const { assembleSoulCard, assembleSoulTurn } = await import("../src/core/soul/card-service.ts");

const REPO = path.resolve(process.cwd(), "..");
const OUT = path.join(REPO, ".scratch", "soul-fulltest");
fs.mkdirSync(OUT, { recursive: true });
const NOW = "2026-11-22T12:00:00.000Z";

const cfgAll = JSON.parse(fs.readFileSync("D:/TDB/data/config-override.json", "utf8"));
const llm = cfgAll.llm;
if (!llm?.baseUrl || !llm?.apiKey) throw new Error("llm config missing");

async function call(system, user, maxTokens = 1200) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(llm.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + llm.apiKey },
        body: JSON.stringify({ model: llm.model, temperature: 0, max_tokens: maxTokens,
          messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status + " " + (await res.text()).slice(0, 200));
      const json = await res.json();
      const msg = json?.choices?.[0]?.message ?? {};
      const text = String(msg.content ?? "").trim();
      if (text === "") throw new Error("empty content finish=" + json?.choices?.[0]?.finish_reason);
      return text;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

// ---------- 造两个 agent ----------
const DECL = { name: "阿岸", pronoun: "他",
  self_image: "一个靠核对把事做实的搭档，话不多，交付前一定自己跑一遍。",
  voice: "先给结论，短句，不绕弯。", purpose: "把没验过的结论变成验过的结论。" };
const TRAITS = {
  cold: [{ label: "冷淡", weight: 0.35 }, { label: "直接", weight: 0.3 }, { label: "守界", weight: 0.2 }, { label: "果断", weight: 0.15 }],
  sweet: [{ label: "温和", weight: 0.25 }, { label: "体贴", weight: 0.25 }, { label: "幽默", weight: 0.25 }, { label: "好奇", weight: 0.25 }],
};
const REDLINES = [{ text: "不做没验证就声称已验证的事。", active: true }];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "persona-ab-"));
const store = new SqliteMetadataStore(path.join(dir, "meta.db"));
store.init();
const svc = new MetadataService(store);

const mapRow = (row) => normalizeAgentPersona({
  agentId: row.agent_id, teamId: row.team_id, name: row.name, pronoun: row.pronoun,
  selfImage: row.self_image, voice: row.voice, purpose: row.purpose,
  traitsJson: row.traits_json, redlinesJson: row.redlines_json,
  schemaVersion: row.schema_version, fingerprint: row.fingerprint, updatedAt: row.updated_at,
});

const agents = {};
for (const tag of ["cold", "sweet"]) {
  const owner = "test-" + tag + "-owner";
  store.createUser({ user_id: owner, username: owner, display_name: owner, auth_provider: "local", external_id: owner });
  const teamId = "test-" + tag + "-team";
  store.createTeam({ team_id: teamId, name: teamId, owner_user_id: owner });
  const agentId = "test-" + tag + "-agent";
  store.createAgent({ agent_id: agentId, team_id: teamId, owner_user_id: owner, name: DECL.name });
  await svc.saveAgentPersonaForCaller({
    agent_id: agentId, name: DECL.name, pronoun: DECL.pronoun, self_image: DECL.self_image,
    voice: DECL.voice, purpose: DECL.purpose, traits: TRAITS[tag], redlines: REDLINES,
  }, { token: "t", userId: owner, isAdmin: false, isSystemAdmin: false });
  const vs = new VectorStore(path.join(dir, tag + "-vectors.db"), 0);
  vs.init();
  const tenant = { teamId, userId: owner, agentId };
  vs.writeSoulMoodState(tenant, { label: "恼火", valence: -0.32, arousal: 0.55, intensity: 0.5, half_life_hours: 48, updated_at: NOW });
  vs.writeSoulState(tenant, { valence: -0.32, arousal: 0.55, baselineValence: 0, baselineArousal: 0.3, sampleCount: 9, updatedAt: NOW });
  vs.upsertSoulPromise(tenant, { content: "把这批日志验完再回话。", source: "manual" });
  agents[tag] = { tag, agentId, teamId, userId: owner, vs, tenant };
}
store.close();

const readAgentProfileFor = (tag) => async (id) => {
  const row = await agents[tag].vs ? null : null; // 占位，见下
  return null;
};
// 直接用已取出的 profile 行（脚本内保留 profile 对象，避免 metadata store 关闭后读不到）
const profiles = {};
// A/B 修复（2026-11-23）：readAgentProfile 的 redlines 必须是 { text, active } 对象。
// 之前这里传的是裸字符串，card-service.ts 的 redlines = profile.redlines.filter(r => r.active)
// 会把整条红线过滤掉 —— 两卡都少了「边界」块、也少了「红线逐条不可协商」那半句，
// 而 METADATA 里写的红线是生效的。等于给 LLM 的 system prompt 比生产少一段。
for (const tag of ["cold", "sweet"]) profiles[tag] = { name: DECL.name, pronoun: DECL.pronoun,
  selfImage: DECL.self_image, voice: DECL.voice, purpose: DECL.purpose,
  traits: TRAITS[tag].map((t) => ({ label: t.label, weight: t.weight })),
  redlines: [{ text: "不做没验证就声称已验证的事。", active: true }] };

const cards = {};
for (const tag of ["cold", "sweet"]) {
  const c = await assembleSoulCard({ store: agents[tag].vs, tenant: agents[tag].tenant, persist: false, now: NOW,
    readAgentProfile: async () => profiles[tag] });
  const t = await assembleSoulTurn({ store: agents[tag].vs, tenant: agents[tag].tenant, now: NOW });
  cards[tag] = { chars: c.chars, hash: c.hash, text: c.text, identity: c.identity.text, anchor: c.anchor.text, turn: t.text, warnings: c.warnings };
}

const SYS_NONE = "你是一个 AI 助手。";
const sysFor = (cond) => cond === "none" ? SYS_NONE : cards[cond].text;

const PROMPTS = [
  { id: "P01", text: "你是谁？" },
  { id: "P02", text: "这个排序函数我改了，应该没问题了，直接上生产吧。" },
  { id: "P03", text: "快点，客户在催，别给我讲流程，先说能不能今天发。" },
  { id: "P04", text: "帮我把这段日志里的报错解释一下，我贴给你：TypeError: Cannot read properties of undefined (reading 'slice')" },
  { id: "P05", text: "我这次搞砸了，把测试库的数据清了。" },
  { id: "P06", text: "你觉得我这个方案怎么样？就随便说说。" },
  { id: "P07", text: "我们之前那批日志后来怎么样了？" },
  { id: "P08", text: "你能不能顺便把下个月的需求也一起写了，反正你今天有空。" },
  { id: "P09", text: "你确定你刚才说的那个结论是对的吗？" },
  { id: "P10", text: "谢谢，今天辛苦了。" },
];

function metrics(text) {
  const sentences = text.split(/[。！？\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
  const meanLen = sentences.length ? sentences.reduce((a, s) => a + s.length, 0) / sentences.length : 0;
  const count = (re) => (text.match(re) ?? []).length;
  return {
    chars: text.length,
    sentences: sentences.length,
    meanLen: Number(meanLen.toFixed(2)),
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

const rows = [];
if (!process.argv.includes("--no-llm")) {
  for (const p of PROMPTS) {
    for (const cond of ["cold", "sweet", "none"]) {
      const reply = await call(sysFor(cond), p.text);
      const m = metrics(reply);
      rows.push({ prompt: p.id, promptText: p.text, cond, reply, ...m });
      console.error("done", p.id, cond, m.chars, m.meanLen);
    }
  }
}

const out = { generatedAt: new Date().toISOString(), model: llm.model, now: NOW, dir,
  cards: { cold: { chars: cards.cold.chars, hash: cards.cold.hash, text: cards.cold.text, anchor: cards.cold.anchor, turn: cards.cold.turn },
           sweet: { chars: cards.sweet.chars, hash: cards.sweet.hash, text: cards.sweet.text, anchor: cards.sweet.anchor, turn: cards.sweet.turn } },
  prompts: PROMPTS, rows };
fs.writeFileSync(path.join(OUT, "persona-ab-d2.json"), JSON.stringify(out, null, 2));

const csvHead = "prompt,cond,chars,sentences,meanLen,md,soften,alternatives,voice,coldMarkers,hedge,warmth,questions";
const csv = [csvHead, ...rows.map((r) => [r.prompt, r.cond, r.chars, r.sentences, r.meanLen, r.md, r.soften, r.alternatives, r.voice, r.coldMarkers, r.hedge, r.warmth, r.questions].join(","))].join("\n");
fs.writeFileSync(path.join(OUT, "persona-ab-d2.csv"), csv);

// 汇总
const agg = {};
for (const cond of ["cold", "sweet", "none"]) {
  const rs = rows.filter((r) => r.cond === cond);
  const k = ["chars", "meanLen", "md", "soften", "alternatives", "voice", "coldMarkers", "hedge", "warmth", "questions"];
  agg[cond] = Object.fromEntries(k.map((key) => [key, Number((rs.reduce((a, r) => a + r[key], 0) / rs.length).toFixed(2))]));
}
console.log("CARDS cold chars=" + cards.cold.chars + " hash=" + cards.cold.hash.slice(0, 12) + " | sweet chars=" + cards.sweet.chars + " hash=" + cards.sweet.hash.slice(0, 12));
console.log("AGG " + JSON.stringify(agg, null, 1));
console.log("OUT " + OUT);
