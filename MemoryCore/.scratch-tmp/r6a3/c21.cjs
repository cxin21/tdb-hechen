const fs=require('fs');
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const lines=fs.readFileSync(p,'utf8').split('\n').filter(Boolean);
console.log('LINES',lines.length);
const sample=JSON.parse(lines[lines.length-1]);
console.log('LASTKEYS',Object.keys(sample));
console.log('LAST',JSON.stringify(sample).slice(0,700));
const perBlock={};const perDay={};
for(const l of lines){let o;try{o=JSON.parse(l)}catch{continue}
 const b=o.block||o.name||o.file||'?';
 const d=(o.ts||o.at||o.time||'').slice(0,10);
 perBlock[b]=perBlock[b]||{rows:0,droppedClaims:0,droppedEvents:0};
 perBlock[b].rows++; perBlock[b].droppedClaims+=Number(o.droppedClaims||o.dropped_claims||0); perBlock[b].droppedEvents+=Number(o.droppedEvents||o.dropped_events||0);
 perDay[d]=perDay[d]||{rows:0,dc:0,de:0}; perDay[d].rows++; perDay[d].dc+=Number(o.droppedClaims||o.dropped_claims||0); perDay[d].de+=Number(o.droppedEvents||o.dropped_events||0);
}
console.log('PERDAY',JSON.stringify(perDay,null,1));
console.log('TOPBLOCKS',JSON.stringify(Object.entries(perBlock).sort((a,b)=>b[1].droppedClaims-a[1].droppedClaims).slice(0,8)));
const dir='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks';
try{const files=fs.readdirSync(dir);console.log('BLOCKS_N',files.length);
 for(const f of files.slice(0,6)){const st=fs.statSync(dir+'/'+f);const c=fs.readFileSync(dir+'/'+f,'utf8');console.log(' F',f,st.size+'B','rows'+(c.match(/^\|/gm)||[]).length,'claims'+(c.match(/^- /gm)||[]).length)}}
catch(e){console.log('DIRERR',e.message)}
