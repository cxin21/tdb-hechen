(async()=>{
const q='team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz&hours=24';
const r=await fetch('http://127.0.0.1:8420/v3/soul/scene-ledger?'+q);const b=await r.json();
const d=b.data;console.log('SCOPE',d.scope,'SINCE',d.window.since);
const c=d.compaction||{};console.log('COMPACTION',JSON.stringify({present:c.present,rows:c.rows,droppedClaims:c.droppedClaims,droppedEvents:c.droppedEvents,nblocks:(c.blocks||[]).length}));
for(const bl of (c.blocks||[]).slice(0,20)) console.log(' BLK',JSON.stringify(bl).slice(0,240));
const t=d.tags||{};console.log('TAGS',JSON.stringify({present:t.present,rows:t.rows,nblocks:(t.blocks||[]).length,net:t.net}));
})().catch(e=>console.log('ERR',e.message))