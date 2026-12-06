
import fs from 'node:fs';
const now = Date.now();
const H = 6*3600*1000;
const since = now - H;
function lines(p){ try { return fs.readFileSync(p,'utf8').split('\n').filter(Boolean); } catch(e){ return []; } }
const inj = lines('D:/TDB/data/logs/persona-injection.jsonl').map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean).filter(o=>Date.parse(o.ts)>=since);
const isHex64 = s => typeof s==='string' && /^[0-9a-f]{64}$/.test(s);

// A. section-read with cardHash: chars / reason distribution, per-session dedupe
const sr = inj.filter(o=>o.event==='section-read');
const withHash = sr.filter(o=>isHex64(o.cardHash));
const dist = {};
for (const o of withHash){ const k = 'section='+o.section+'|chars='+o.chars+'|reason='+(o.reason||'-'); dist[k]=(dist[k]||0)+1; }
const sessWithHash = new Set(withHash.map(o=>o.sessionId));
const sessCardBound = new Set(inj.filter(o=>o.event==='card-bound').map(o=>o.sessionId));
const intersect = [...sessWithHash].filter(s=>sessCardBound.has(s));
// do matched-cardHash sessions have any card-bound at all (in whole file, not just window)?
const all = lines('D:/TDB/data/logs/persona-injection.jsonl').map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const allCardBoundSessions = new Set(all.filter(o=>o.event==='card-bound'&&o.chars>0).map(o=>o.sessionId));
const hashSessNoBindEver = [...sessWithHash].filter(s=>!allCardBoundSessions.has(s));

// B. render ledger
const renders = lines('D:/TDB/data/logs/soul-card-renders.jsonl').map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const rWin = renders.filter(o=>Date.parse(o.ts)>=since);
const byTenant = {};
for (const o of rWin){ const k=(o.teamId||'?')+'/'+(o.agentId||'?'); byTenant[k]=(byTenant[k]||0)+1; }
const prod = rWin.filter(o=>o.teamId==='team-2k12lgb650');
const prodHashes = {}; for (const o of prod) prodHashes[o.textHash]=(prodHashes[o.textHash]||0)+1;
const prodVers = prod.map(o=>o.version);
const firstTs = rWin.length? rWin.map(o=>Date.parse(o.ts)).sort((a,b)=>a-b)[0] : null;
// version monotonic per tenant across whole file?
const allProd = renders.filter(o=>o.teamId==='team-2k12lgb650');
let nonMono=0; for(let i=1;i<allProd.length;i++) if(allProd[i].version<=allProd[i-1].version) nonMono++;
const winMatched = new Set(rWin.map(o=>o.textHash));
const proofMatches = [...sessWithHash].filter(s=>{ const hs=sr.filter(o=>o.sessionId===s&&isHex64(o.cardHash)).map(o=>o.cardHash); return hs.some(h=>winMatched.has(h)); });

// C. same textHash rendered many times in window? (ledger self-consistency)
const hashCounts={}; for(const o of rWin) hashCounts[o.textHash]=(hashCounts[o.textHash]||0)+1;

console.log(JSON.stringify({
  window:{since:new Date(since).toISOString(), now:new Date(now).toISOString()},
  injRows: inj.length, sectionRead: sr.length, withHash: withHash.length, hashDist: dist,
  sessWithHash: sessWithHash.size, sessCardBound: sessCardBound.size, sessBoth: intersect.length,
  hashSessNoCardBoundEver: hashSessNoBindEver.length, sampleNoBind: hashSessNoBindEver.slice(0,3),
  cardBoundRowsChars: inj.filter(o=>o.event==='card-bound').map(o=>({chars:o.chars,ident:o.identity,session:o.sessionId})),
  renderRowsWin: rWin.length, byTenant, prodRows: prod.length, prodDistinctHashes: Object.keys(prodHashes).length,
  prodHashTop: Object.entries(prodHashes).sort((a,b)=>b[1]-a[1]).slice(0,3),
  prodVersMinMax: [Math.min(...prodVers), Math.max(...prodVers)], prodNonMonotonicInWholeFile: nonMono,
  ledgerFirstTsWin: firstTs? new Date(firstTs).toISOString(): null,
  proofMatchSessions: proofMatches.length,
}, null, 1));
