const fs=require('node:fs');
const f=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const byDay={};
for (const s of f.sessions){ const d=String(s.startAt).slice(0,10); byDay[d]=(byDay[d]||0)+(s.turns||[]).length; }
const days=[];
for(let t=Date.parse('2026-08-10T00:00:00.000Z'); t<=Date.parse('2026-11-08T00:00:00.000Z'); t+=86400000) days.push(new Date(t).toISOString().slice(0,10));
console.log('span days count', days.length, 'first', days[0], 'last', days[days.length-1], 'kept after splice90', days.slice(0,90).slice(-1)[0]);
const lost=days.slice(90);
console.log('dropped days', JSON.stringify(lost), 'turns on them', lost.reduce((n,d)=>n+(byDay[d]||0),0));
console.log('turns by last 3 days', JSON.stringify(Object.entries(byDay).slice(-3)));