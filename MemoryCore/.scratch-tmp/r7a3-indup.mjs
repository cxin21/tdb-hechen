
import fs from "node:fs";
const files=["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl","D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"];
const grams=(s,n=2)=>{const m=new Map();for(let i=0;i<s.length-n+1;i++){const g=s.slice(i,i+n);m.set(g,(m.get(g)||0)+1);}return m;};
const dice=(a,b)=>{let inter=0,sa=0,sb=0;for(const v of a.values())sa+=v;for(const v of b.values())sb+=v;for(const [g,v] of a)if(b.has(g))inter+=Math.min(v,b.get(g));return 2*inter/(sa+sb||1);};
let injs=0, injWithDup=0, pairs90=0, pairs95=0; const worst=[];
for(const f of files){ for(const l of fs.readFileSync(f,"utf8").split("\n")){ if(!l.trim())continue; let j; try{j=JSON.parse(l);}catch{continue;}
  const L=(j.memoryLines||[]).map(String).filter(x=>x.length>40); if(L.length<2) continue; injs++;
  const G=L.map(x=>grams(x)); let local=0, maxd=0, best=null;
  for(let i=0;i<L.length;i++)for(let k=i+1;k<L.length;k++){const d=dice(G[i],G[k]); if(d>=0.9){local++;pairs90++;} if(d>=0.95)pairs95++; if(d>maxd){maxd=d;best=[i,k];}}
  if(local>0){injWithDup++; if(worst.length<3&&maxd>=0.95) worst.push({ts:j.ts,maxd:+maxd.toFixed(3),n:L.length,pair:best.map(i=>L[i].slice(0,100).replace(/\s+/g," "))});}
}}
console.log("INJECTIONS",injs,"WITH_DUP_PAIR>=0.90",injWithDup,"pairs>=0.90",pairs90,"pairs>=0.95",pairs95);
for(const w of worst) console.log("W",w.ts,"maxDice="+w.maxd,"lines="+w.n,"\n  A:",w.pair[0],"\n  B:",w.pair[1]);
