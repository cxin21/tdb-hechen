
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const A='m_d17f71aae4e615befeb551ea';
const B='m_1795160901488_c86257a3';
function vecOf(id){
  const r=db.prepare('SELECT embedding FROM l1_vec WHERE record_id=?').get(id);
  return r ? r.embedding : null;
}
const va=vecOf(A), vb=vecOf(B);
console.log('embedding blob bytes A', va?Buffer.from(va).length:'null', 'B', vb?Buffer.from(vb).length:'null');
function arr(b){const f=new Float32Array(Buffer.from(b).buffer,Buffer.from(b).byteOffset,Buffer.from(b).length/4);return Array.from(f);}
const ja=arr(va), jb=arr(vb);
console.log('A norm', Math.hypot(...ja).toFixed(4), 'B norm', Math.hypot(...jb).toFixed(4));
let d=0,a=0,b=0; for(let i=0;i<ja.length;i++){d+=ja[i]*jb[i];a+=ja[i]*ja[i];b+=jb[i]*jb[i];}
console.log('direct blob cosine', (d/Math.sqrt(a*b)).toFixed(4));
// vec0 self query: nearest to A
const rows=db.prepare('SELECT record_id, distance FROM l1_vec WHERE embedding MATCH ? AND k = 6').all(JSON.stringify(ja));
for(const r of rows) console.log('  nearA', r.record_id, 'dist', Number(r.distance).toFixed(4), 'score', (1-Number(r.distance)).toFixed(4), r.record_id===B?'<== B':'' );
db.close();
