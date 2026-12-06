import fs from "node:fs";
const lines = fs.readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r6a2-turns.txt","utf8").split(/\r?\n/).filter(s=>s.trim());
for (const [i,l] of lines.entries()) {
  try { const j = JSON.parse(l);
    console.log(JSON.stringify({i, text:j.text, chars:j.chars, stateHash:j.stateHash, asOf:j.asOf,
      mood:j.state&&j.state.mood, flag:j.state&&j.state.flagTrace, derived:j.state&&j.state.mood&&j.state.mood.derived, stale:j.state&&j.state.mood&&j.state.mood.stale}));
  } catch(e){ console.log(JSON.stringify({i, parseErr:String(e).slice(0,120), head:l.slice(0,150)})); }
}