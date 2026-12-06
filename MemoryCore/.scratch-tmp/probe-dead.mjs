import { openSync, readSync, fstatSync, closeSync } from 'node:fs';
const p='C:/Users/Administrator/.dsh/agemem/outbox.dead.jsonl';
const fd=openSync(p,'r'); const size=fstatSync(fd).size; const len=Math.min(8_000_000,size);
const b=Buffer.alloc(len); readSync(fd,b,0,len,size-len); closeSync(fd);
const lines=b.toString('utf8').split('\n').filter(Boolean).slice(1);
const out=[];
for (const l of lines) { try { out.push(JSON.parse(l)); } catch {} }
console.log('parsed', out.length);
const hist={};
for (const e of out){ const r=e.reason; const k=(r&&(r.reasonClass||r.reason||r))||'?'; const key=typeof k==='string'?k:JSON.stringify(k); hist[key]=(hist[key]||0)+1; }
console.log('reasons', JSON.stringify(hist,null,1));
const last8=out.slice(-8).map(e=>({key:String(e.key||e.id||'').slice(0,40), sessionId:String(e.payload?.sessionId||e.sessionId||'').slice(0,32), at:e.at||e.queuedAt||'', endpoint:e.payload?e.endpoint||'':'', reason:JSON.stringify(e.reason).slice(0,120)}));
console.log('last8', JSON.stringify(last8,null,1));
