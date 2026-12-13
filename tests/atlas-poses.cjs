// node tests/atlas-poses.cjs /path/to/saved-project.json
const fs=require('node:fs'),assert=require('node:assert/strict');
const R=require('../web/rig.js'),O=require('../web/editor-ops.js'),StreamRig=require('../web/stream-rig.js');
const p=JSON.parse(fs.readFileSync(process.argv[2]));
assert.equal(p.assembly.template,'atlas-v1');
assert.deepEqual(StreamRig.inspect(p),[]);
const broken=JSON.parse(JSON.stringify(p));
broken.layers.find(l=>l.part==='irisL').masks=[];
broken.layers.find(l=>l.part==='waveR').visible=false;
assert.deepEqual(StreamRig.inspect(broken).sort(),['Кисть R · wave','Маска irisL → whiteL'].sort());
let bad={},n=0;
function test(values,label){
 const pose={...p,parameters:p.parameters.map(q=>({...q,value:values[q.id]??q.default}))};
 const world=R.evaluator(pose);
 for(const d of O.diagnostics(pose,world)){
 const l=p.layers.find(l=>l.id===d.id);if(!l.visible||R.opacity(l,pose.parameters)<.01)continue;
 bad[l.part]??=[label,d.count,0];bad[l.part][2]++;
 }
 n++;
}
for(const angleX of [-30,-15,0,15,30])for(const angleY of [-30,-15,0,15,30])for(const e of [...p.expressions,{values:{}}]){
 test({...e.values,ParamAngleX:angleX,ParamAngleY:angleY},[angleX,angleY,e.name])
}
for(const [clip,v] of Object.entries(p.clips)){
 const ph=new R.PhysicsPreview({...p,...v});
 for(let j=0;j<=v.duration*10;j++){
 const t=j/10,values=Object.fromEntries(p.parameters.map(q=>[q.id,R.sample(v.tracks[q.id],t,q.default)]));
 test(ph.apply(values,t),[clip,t]);
 }
}
console.log(n,JSON.stringify(bad).slice(0,600));
if (!n || Object.keys(bad).length) process.exitCode = 1;
