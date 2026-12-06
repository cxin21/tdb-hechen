
import fs from "node:fs";
const led="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl";
const base="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const rows=fs.readFileSync(led,"utf8").trim().split(/\r?\n/).map(JSON.parse);
const agg={};
for(const r of rows){ const b=agg[r.block]??={tot:0,missing:0,sample:[]};
  for(const t of (r.droppedClaimTexts||[])){ b.tot++; }
}
// use only latest row per block for "currently lost" test
const last={}; for(const r of rows) last[r.block]=r;
let tot=0, lost=0; const lostSamples=[];
for(const [blk,r] of Object.entries(last)){
  const p=base+"/"+blk; if(!fs.existsSync(p)) continue;
  const t=fs.readFileSync(p,"utf8");
  for(const c of (r.droppedClaimTexts||[])){ tot++; const key=c.slice(0,25); if(!t.includes(key)){ lost++; if(lostSamples.length<5) lostSamples.push([blk,key]); } }
}
console.log("latest-row droppedClaims total",tot,"notRecoverableInBlock",lost);
console.log(JSON.stringify(lostSamples));
