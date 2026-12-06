import { handleSoulSceneLedgerRoute, sceneLedgerDirOf } from "../src/gateway/soul-scene-ledger-endpoint.ts"

const dataDir = "D:/TDB/data"
const tenant = { teamId: "team-2k12lgb650", userId: "usr-2m7b1144d9", agentId: "agt-2m7buribzz" }
console.log("dir=", sceneLedgerDirOf(dataDir, tenant))
let out: any = null
const res: any = {}
const sendJson = (_r: any, status: number, payload: any) => { out = { status, payload } }
for (const hours of [24, 720, 8760]) {
  const url = new URL(`http://localhost/v3/soul/scene-ledger?team=${tenant.teamId}&user=${tenant.userId}&agent=${tenant.agentId}&hours=${hours}`)
  await handleSoulSceneLedgerRoute(url, "GET", sendJson, res, { dataDir })
  const d = out.payload.data
  console.log(`\n=== hours=${hours} status=${out.status}`)
  console.log("compaction:", JSON.stringify({ present: d.compaction.present, rows: d.compaction.rows, droppedClaims: d.compaction.droppedClaims, droppedEvents: d.compaction.droppedEvents }))
  console.log("blocks(top5):", JSON.stringify(d.compaction.blocks.slice(0, 5)))
  console.log("tags:", JSON.stringify({ present: d.tags.present, rows: d.tags.rows, blocks: d.tags.blocks, net: d.tags.net, added: d.tags.added.length, removed: d.tags.removed.length, addedSample: d.tags.added.slice(0, 8) }))
}
