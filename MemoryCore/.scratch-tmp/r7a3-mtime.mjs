
import fs from "node:fs"; import path from "node:path";
const base="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const rows=[];
for (const f of fs.readdirSync(base).filter(x=>x.endsWith(".md"))) {
  const st=fs.statSync(path.join(base,f)); const t=fs.readFileSync(path.join(base,f),"utf8");
  const claims=(t.split(/^## /m).find(s=>s.startsWith("主张"))||"").split("\n").slice(1).join("\n");
  rows.push({f, mtime:new Date(st.mtimeMs).toISOString(), claims:(claims.match(/^- /gm)||[]).length, bytes:Buffer.byteLength(t)});
}
rows.sort((a,b)=>a.mtime<b.mtime?1:-1);
console.log(JSON.stringify(rows,null,0));
