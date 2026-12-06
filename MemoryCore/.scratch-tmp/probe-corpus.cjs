const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
console.log('keys', Object.keys(c));
const sessions = c.sessions || c.scenes || [];
console.log('sessions', sessions.length);
const people = c.people || c.persons || [];
console.log('people', JSON.stringify(people).slice(0,1200));
