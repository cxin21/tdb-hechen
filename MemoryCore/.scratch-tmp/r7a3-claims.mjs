
import fs from "node:fs";
import path from "node:path";
const base="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const out=[];
for (const f of fs.readdirSync(base).filter(x=>x.endsWith(".md"))) {
  const t=fs.readFileSync(path.join(base,f),"utf8");
  const m=t.split(/^## /m);
  let summary=0, claims=0, events=0;
  for (const seg of m) {
    const head=seg.split("\n")[0].trim();
    const body=seg.split("\n").slice(1).join("\n");
    if (head==="摘要") summary=body.trim().length;
    if (head==="主张") claims=(body.match(/^- \[heat:/gm)||[]).length;
    if (head==="事件流") events=(body.match(/^- /gm)||[]).length;
  }
  out.push({f, summary, claims, events, bytes: Buffer.byteLength(t,"utf8")});
}
out.sort((a,b)=>a.claims-b.claims);
console.log("BLOCKS", out.length, "zeroClaims", out.filter(x=>x.claims===0).length);
console.log(JSON.stringify(out.slice(0,8)));
console.log(JSON.stringify(out.slice(-3)));
