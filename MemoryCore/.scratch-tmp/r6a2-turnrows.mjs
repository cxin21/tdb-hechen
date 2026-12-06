import fs from "node:fs";
const L = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").split("\n").filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const rows = L.filter(r=>r.event==="turn-append");
for (const r of rows) {
  const m = r.state?.mood;
  console.log([r.ts, r.sessionId?.slice(0,8), "chars="+r.chars, "derived="+m?.derived, "stale="+m?.stale,
    m? ("v="+(+m.valence).toFixed(5)+" a="+(+m.arousal).toFixed(5)+" label="+m.label) : "(no mood)",
    "stateHash="+r.stateHash, "lines="+r.injectedStateLines].join(" "));
}
