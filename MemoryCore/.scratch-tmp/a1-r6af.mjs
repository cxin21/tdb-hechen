
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const cards = [1,2,3].map(i=>{ try { return JSON.parse(readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/a1card"+i+".json","utf8")); } catch(e){ return null; } });
console.log("=== card samples ===");
for (const c of cards) if(c) console.log("v"+c.data.version, "chars="+c.data.chars, "hash="+String(c.data.hash).slice(0,12), "textHash="+String(c.data.textHash).slice(0,12));
const texts = cards.map(c=>c?c.data.text:"");
console.log("same text 1v2:", texts[0]===texts[1], "2v3:", texts[1]===texts[2]);
function diff(A,B){ const a=A.split("\n"), b=B.split("\n"); const setB=new Set(b); const setA=new Set(a);
  const removed=a.filter(x=>!setB.has(x)), added=b.filter(x=>!setA.has(x));
  return {removed, added}; }
for (const [i,j] of [[0,1],[1,2]]) { const d=diff(texts[i],texts[j]); console.log("--- diff "+(i+1)+"->"+(j+1)+" added="+d.added.length+" removed="+d.removed.length);
  for(const s of d.added.slice(0,6)) console.log("  + "+s.slice(0,110));
  for(const s of d.removed.slice(0,6)) console.log("  - "+s.slice(0,110)); }
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
const snapToday = q("SELECT count(*) c, count(DISTINCT content_hash) h, min(version) mn, max(version) mx FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts>='2026-11-20'",...T)[0];
console.log("\n=== snapshot churn today ===\n", JSON.stringify(snapToday));
const ledToday = q("SELECT action, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-20' GROUP BY action",...T);
console.log("ledger today:", JSON.stringify(ledToday));
const chgToday = q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-20' AND before_hash IS NOT NULL AND before_hash<>after_hash",...T)[0].c;
console.log("real content changes today (before<>after):", chgToday);
db.close();
