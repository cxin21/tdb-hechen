
import { VectorStore } from "../src/core/store/sqlite.ts";
import { assembleSoulCard } from "../src/core/soul/card-service.ts";
const store = new VectorStore("D:/TDB/data/vectors.db");
await store.init();
const tenant = { teamId: "team-2k12lgb650", userId: "usr-2m7b1144d9", agentId: "agt-2m7buribzz" };
const card = await assembleSoulCard({ store, tenant, persist: false });
console.log("version", card.version, "chars", card.chars);
console.log("coverage", JSON.stringify(card.coverage));
console.log("identityChars", card.identity?.chars, "anchorChars", card.anchor?.chars);
const idt = String(card.identity?.text ?? "");
console.log("lifeInIdentity", idt.includes("生活"), "memoryInIdentity", idt.includes("记得"));
console.log("blockIds", (card.blocks ?? []).map(b => b.id + ":" + b.chars).join(" "));
process.exit(0);
