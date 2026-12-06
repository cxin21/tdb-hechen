const fs=require('node:fs');
const p=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/tmp/panel-card.json','utf8'));
const d=p.data??p;
console.log('TEXT>>>');
console.log(String(d.text).slice(0,700));
console.log('<<<');
console.log('blocks', JSON.stringify((d.blocks??[]).map(b=>({t:b.title,ch:b.chars}))));
console.log('sources', JSON.stringify(d.sources).slice(0,300));
console.log('warnings', JSON.stringify(d.warnings));