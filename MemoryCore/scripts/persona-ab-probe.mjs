
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
const { SqliteMetadataStore } = await import("../src/metadata/store/sqlite-adapter.ts");
const { MetadataService } = await import("../src/metadata/service/metadata-service.ts");
const { normalizeAgentPersona } = await import("../src/core/soul/agent-profile.ts");
const { VectorStore } = await import("../src/core/store/sqlite.ts");
const { assembleSoulCard, assembleSoulTurn } = await import("../src/core/soul/card-service.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "persona-ab-"));
const store = new SqliteMetadataStore(path.join(dir, "meta.db"));
store.init();
const svc = new MetadataService(store);

const DECL = {
  name: "阿岸", pronoun: "他",
  self_image: "一个靠核对把事做实的搭档，话不多，交付前一定自己跑一遍。",
  voice: "先给结论，短句，不绕弯。",
  purpose: "把没验过的结论变成验过的结论。",
};
const COLD = [{ label: "冷淡", weight: 0.35 }, { label: "直接", weight: 0.3 }, { label: "守界", weight: 0.2 }, { label: "果断", weight: 0.15 }];
const SWEET = [{ label: "温和", weight: 0.25 }, { label: "体贴", weight: 0.25 }, { label: "幽默", weight: 0.25 }, { label: "好奇", weight: 0.25 }];
const REDLINES = [{ text: "不做没验证就声称已验证的事。", active: true }];

async function buildAgent(tag, traits) {
  const owner = "test-" + tag;
  store.createUser({ user_id: owner + "-owner", username: owner + "-owner", display_name: owner, auth_provider: "local", external_id: owner + "-owner" });
  const teamId = "test-" + tag + "-team";
  store.createTeam({ team_id: teamId, name: teamId, owner_user_id: owner + "-owner" });
  const agentId = "test-" + tag + "-agent";
  store.createAgent({ agent_id: agentId, team_id: teamId, owner_user_id: owner + "-owner", name: DECL.name });
  await svc.saveAgentPersonaForCaller({
    agent_id: agentId, name: DECL.name, pronoun: DECL.pronoun,
    self_image: DECL.self_image, voice: DECL.voice, purpose: DECL.purpose,
    traits, redlines: REDLINES,
  }, { token: "t", userId: owner + "-owner", isAdmin: false, isSystemAdmin: false });
  const vdb = path.join(dir, tag + "-vectors.db");
  const vs = new VectorStore(vdb, 0);
  vs.init();
  const tenant = { teamId, userId: owner, agentId };
  return { tag, agentId, teamId, userId: owner, vs, tenant };
}

const mapRow = (row) => normalizeAgentPersona({
  agentId: row.agent_id, teamId: row.team_id, name: row.name, pronoun: row.pronoun,
  selfImage: row.self_image, voice: row.voice, purpose: row.purpose,
  traitsJson: row.traits_json, redlinesJson: row.redlines_json,
  schemaVersion: row.schema_version, fingerprint: row.fingerprint, updatedAt: row.updated_at,
});

const NOW = "2026-11-22T12:00:00.000Z";
for (const [tag, traits] of [["cold", COLD], ["sweet", SWEET]]) {
  const a = await buildAgent(tag, traits);
  a.vs.writeSoulMoodState(a.tenant, { label: "恼火", valence: -0.32, arousal: 0.55, intensity: 0.5, half_life_hours: 48, updated_at: NOW });
  a.vs.writeSoulState(a.tenant, { valence: -0.32, arousal: 0.55, baselineValence: 0, baselineArousal: 0.3, sampleCount: 9, updatedAt: NOW });
  a.vs.upsertSoulPromise(a.tenant, { content: "把这批日志验完再回话。", source: "manual" });
  const port = { getAgentPersona: (id) => svc.getAgentPersona(id) };
  const readAgentProfile = async (id) => { const r = await port.getAgentPersona(id); return r ? mapRow(r) : null; };
  const card = await assembleSoulCard({ store: a.vs, tenant: a.tenant, persist: false, now: NOW, readAgentProfile });
  const turn = await assembleSoulTurn({ store: a.vs, tenant: a.tenant, now: NOW });
  console.log("=====", tag, "chars=" + card.chars, "hash=" + card.hash.slice(0, 12), "warnings=" + JSON.stringify(card.warnings));
  console.log(card.text);
  console.log("--- identity ---");
  console.log(card.identity.text);
  console.log("--- anchor ---");
  console.log(card.anchor.text);
  console.log("--- turn ---");
  console.log(turn.text);
  fs.writeFileSync(path.join(dir, tag + "-card.json"), JSON.stringify({ chars: card.chars, hash: card.hash, text: card.text, identity: card.identity.text, anchor: card.anchor.text, turn: turn.text }, null, 2));
}
console.log("DIR", dir);
store.close();
