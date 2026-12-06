(async()=>{const r=await fetch('http://127.0.0.1:8420/health');const b=await r.json();
const walk=(o,p='')=>{for(const k of Object.keys(o)){const v=o[k];if(v&&typeof v==='object'&&!Array.isArray(v))walk(v,p+k+'.');else console.log(p+k,'=',JSON.stringify(v).slice(0,120))}};
walk(b);})().catch(e=>console.log('ERR',e.message))