const AXES=["warmth","agency","rigor","openness","stability","boundary"];
function matrixB8(axis, seedAxis){
  const axisKeys=Object.keys(axis??{});
  const seedOf=(k)=>Number(Array.isArray(seedAxis)?seedAxis[AXES.indexOf(k)]:(seedAxis?.[k]??0))||0;
  const axisDeltas=axisKeys.map((k)=>[k,Number((Number(axis[k]??0)-seedOf(k)).toFixed(4))]);
  const moved=axisDeltas.filter(([,d])=>Math.abs(d)>0.05);
  return {keys:axisKeys,moved:moved.length,detail:moved.map(([k,d])=>k+":"+d)};
}
function correctDelta(axis, seedAxis){
  // axis/seed are JSON arrays in the product DB; index by SOUL_AXES order
  const pairs=AXES.map((n,i)=>[n,Number((Number(axis[i]??0)-Number(seedAxis[i]??0)).toFixed(4))]);
  return pairs.filter(([,d])=>Math.abs(d)>0.05);
}
const seed=[0.1221,0.0443,0.1454,0.1156,0.0723,0];
const cases={
  "zero_drift(same as seed)": seed.slice(),
  "micro(+0.001)": seed.map(v=>Number((v+0.001).toFixed(4))),
  "real_db": [0.0287,0.1688,0.2402,0.0454,0.0166,0],
};
for(const [name,axis] of Object.entries(cases)){
  console.log(name, "matrixB8=", JSON.stringify(matrixB8(axis,seed)), "correct=", JSON.stringify(correctDelta(axis,seed)));
}
