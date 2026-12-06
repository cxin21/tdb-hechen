
import fs from "node:fs";
const led="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl";
const base="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const rows=fs.readFileSync(led,"utf8").trim().split(/\r?\n/).map(JSON.parse);
const lastByBlock={};
for(const r of rows) lastByBlock[r.block]=r;
let shown=0;
for(const [blk,r] of Object.entries(lastByBlock)){
  const p=base+"/"+blk; if(!fs.existsSync(p)) { console.log("MISSING",blk); continue; }
  const t=fs.readFileSync(p,"utf8");
  const inBlock=(r.droppedClaimTexts||[]).filter(x=>t.includes(x.slice(0,40)));
  const summary=(t.split(/^## /m).find(s=>s.startsWith("摘要"))||"").split("\n").slice(1).join("\n").trim();
  const dC=r.droppedClaimTexts||[];
  if(shown<4 && dC.length){
    console.log("BLOCK",blk,"dropped",dC.length,"presentInBlock",inBlock.length);
    for(const x of dC.slice(0,3)) console.log("  dropped:",x.slice(0,60),"| inSummary:",summary.includes(x.slice(0,20)));
  }
  shown++;
}
console.log("blocks",Object.keys(lastByBlock).length);
