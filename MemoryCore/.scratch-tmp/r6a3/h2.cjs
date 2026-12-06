(async()=>{
const j=async(u)=>{const r=await fetch(u);return {st:r.status,body:await r.json()}};
const s=await j('http://127.0.0.1:8420/v3/soul/scene-ledger?hours=24');
const d=s.body.data;
console.log('DATAKEYS',Object.keys(d));
const dump=(o,p='')=>{ if(o&&typeof o==='object'&&!Array.isArray(o)){for(const k of Object.keys(o)){const v=o[k];if(v&&typeof v==='object'&&!Array.isArray(v)){dump(v,p+k+'.')}else if(Array.isArray(v)){console.log(p+k,'ARRAY len='+v.length, JSON.stringify(v[0]).slice(0,300))}else{console.log(p+k,'=',String(v).slice(0,200))}}} };
dump(d);
})().catch(e=>console.log('ERR',e.message))