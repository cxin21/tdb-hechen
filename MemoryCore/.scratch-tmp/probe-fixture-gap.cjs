const fs=require('node:fs');
const f=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
let turns=0, blank=0, blankSample=[];
const ids=new Set(); let dupId=0;
for (const s of f.sessions) {
  (s.turns||[]).forEach((t,i)=>{
    turns++;
    const id=s.sessionKey+'-l0-'+(i+1);
    if (ids.has(id)) dupId++; else ids.add(id);
    if (typeof t.text!=='string' || t.text.trim()==='') { blank++; if(blankSample.length<10) blankSample.push([id, JSON.stringify(t.text).slice(0,40), t.role]); }
  });
}
console.log('turns',turns,'blank',blank,'dupId',dupId,'sessions',f.sessions.length);
console.log('blankSample',JSON.stringify(blankSample));
const roles={}; for (const s of f.sessions) for (const t of s.turns) roles[t.role]=(roles[t.role]||0)+1;
console.log('roles',JSON.stringify(roles));