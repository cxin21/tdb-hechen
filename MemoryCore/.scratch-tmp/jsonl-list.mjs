import fs from "node:fs";
const dir="D:/TDB/data/logs";
const files=fs.readdirSync(dir).filter(f=>f.endsWith(".jsonl"));
console.log(JSON.stringify({jsonl:files}));
for(const f of files){
  const p=dir+"/"+f; const st=fs.statSync(p);
  console.log(f, st.size);
}
