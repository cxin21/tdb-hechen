
import { readdirSync, readFileSync, statSync } from "node:fs";
const dir = "D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const files = readdirSync(dir).filter(f=>f.endsWith(".md"));
let empty=0, filled=0, rows=[];
for(const f of files){
  const raw = readFileSync(dir+"/"+f, "utf8");
  const m = raw.split(/^## 主张\s*$/m);
  let claims=0;
  if(m.length>1){ const seg = m[1].split(/^## /m)[0]; claims = seg.split("\n").filter(l=>/^\s*[-*]\s+/.test(l)).length; }
  if(claims===0) empty++; else filled++;
  rows.push({f:f.slice(0,22), claims, bytes:Buffer.byteLength(raw), at:statSync(dir+"/"+f).mtime.toISOString()});
}
console.log("BLOCKS",files.length,"CLAIMS_EMPTY",empty,"FILLED",filled);
console.log(JSON.stringify(rows));
