const fs=require('fs');
const j=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-h2.json','utf8'));
console.log('top keys:', Object.keys(j).join(','));
if (j.timeline) console.log('timeline len', j.timeline.length, 'first', JSON.stringify(j.timeline[0]).slice(0,200), 'last', JSON.stringify(j.timeline.at(-1)).slice(0,200));
if (j.span) console.log('span', JSON.stringify(j.span));
console.log('days', j.days, 'fixtureTurns', j.fixtureTurns, 'expectedL0', j.expectedL0);
