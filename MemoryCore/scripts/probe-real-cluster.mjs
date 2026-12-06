import { readFileSync } from "node:fs";
const raw = JSON.parse(readFileSync("D:/TDB/data/run/real-vec.json","utf8"));
console.log("loaded", raw.length, "dim", raw[0].e.length);
function cos(a,b){let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/(Math.sqrt(na)*Math.sqrt(nb)||1);}
function cluster(memories,minCos){
  const clusters=[];
  for(const m of memories){
    const v=m.v; if(!v||v.length===0){clusters.push({vecs:[]});continue;}
    const hits=[];
    for(let i=0;i<clusters.length;i++){const c=clusters[i];for(const cv of c.vecs){if(cos(cv,v)>=minCos){hits.push(i);break;}}}
    if(hits.length===0){clusters.push({vecs:[v]});continue;}
    const t=clusters[hits[0]];t.vecs.push(v);
    for(let k=hits.length-1;k>=1;k--)clusters.splice(hits[k],1);
  }
  return clusters;
}
for(const n of [200,500,1000,2000,4000]){
  const sample=raw.slice(0,n).map(r=>({v:Float32Array.from(r.e)}));
  const t=Date.now(); const c=cluster(sample,0.82);
  console.log("n="+n, "clusters="+c.length, "ms="+(Date.now()-t));
}
