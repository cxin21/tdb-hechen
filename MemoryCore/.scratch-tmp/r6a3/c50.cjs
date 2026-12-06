const fs=require('fs'),path=require('path');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const blockText={};
for(const f of fs.readdirSync(base+'/scene_blocks')){if(f.endsWith('.md'))blockText[f]=fs.readFileSync(base+'/scene_blocks/'+f,'utf8')}
const gone=[];
for(const r of rows){let f=blockText[r.block];if(f===undefined)continue;
 for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();if(!k)continue;if(!f.includes(k.slice(0,20))&&!gone.includes(k))gone.push(k)}}
const norm=s=>String(s).replace(/[\s，。；：、（）「」“”"'\-\/]/g,'');
function kw(s){const n=norm(s);return n.length>=10?n.slice(0,10):n}
const step=Math.max(1,Math.floor(gone.length/40));const sample=[];for(let i=0;i<gone.length&&sample.length<40;i+=step)sample.push(gone[i]);
let rescued=0,dead=[];const detail=[];
for(const s of sample){
  const k=kw(s);
  const l1=all("select count(*) n from l1_records where team_id=? and instr(replace(replace(replace(content,' ',''),char(10),''),char(9),''),?)>0",T,k)[0].n||0;
  const ar=all("select count(*) n from l1_archive where team_id=? and instr(data,?)>0",T,k)[0].n||0;
  const l0=all("select count(*) n from l0_conversations where team_id=? and instr(replace(message_text,' ',''),?)>0",T,k)[0].n||0;
  const inBlocks=Object.values(blockText).some(t=>norm(t).includes(k));
  const ok=l1||ar||l0||inBlocks; if(ok)rescued++; else dead.push({claim:s.slice(0,50),kw:k});
  detail.push({kw:k,l1,ar,l0,inBlocks});
}
console.log('LOOSE_SAMPLE',sample.length,'rescued',rescued,'dead',dead.length);
console.log('DEAD',JSON.stringify(dead.slice(0,12),null,0));
