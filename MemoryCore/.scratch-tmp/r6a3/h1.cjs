(async()=>{
const j=async(u)=>{const r=await fetch(u);return {st:r.status,body:await r.json()}};
const s=await j('http://127.0.0.1:8420/v3/soul/scene-ledger?hours=24');
const h=await j('http://127.0.0.1:8420/health');
console.log('SCENE_STATUS',s.st);
const d=s.body;console.log('TOPKEYS',Object.keys(d));
const c=d.compaction||{};console.log('COMPACTION',JSON.stringify({present:c.present,rows:c.rows,droppedClaims:c.droppedClaims,droppedEvents:c.droppedEvents,nblocks:(c.blocks||[]).length,keys:Object.keys(c)}));
console.log('BLOCK0',JSON.stringify((c.blocks||[])[0]).slice(0,700));
const t=d.tags||{};console.log('TAGS',JSON.stringify({present:t.present,rows:t.rows,nblocks:(t.blocks||[]).length,keys:Object.keys(t),net:t.net}));
console.log('HEALTH',JSON.stringify(h.body.pipelineWorker||{}));
console.log('UPTIME',h.body.uptime);
})().catch(e=>console.log('ERR',e.message))