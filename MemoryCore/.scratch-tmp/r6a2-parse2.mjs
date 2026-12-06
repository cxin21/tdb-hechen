import fs from "node:fs";
const raw = fs.readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r6a2-turns.txt","utf8");
const lines = raw.split(/\r?\n/).filter(s=>s.trim());
const out = [];
for (const [i,l] of lines.entries()) {
  try { const j = JSON.parse(l); const d = j.data || j;
    out.push({i, text:d.text, chars:d.chars, stateHash:d.stateHash, asOf:d.state&&d.state.asOf,
      mood:d.state&&d.state.mood, dynamicText:d.state&&d.state.dynamicText});
  } catch(e){ out.push({i, parseErr:String(e).slice(0,100), head:l.slice(0,120)}); }
}
console.log(JSON.stringify(out,null,1));