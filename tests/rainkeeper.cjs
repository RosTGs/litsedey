'use strict';
// Input is the native project.json from the release archive. No browser or camera.
const assert = require('node:assert/strict');
const Rig = require('../web/rig.js');
const CaptureMap = require('../web/capture-map.js');
const p = Rig.normalize(JSON.parse(require('node:fs').readFileSync(0,'utf8')));
const layers = new Map(p.layers.map(l => [l.id,l]));
const params = new Map(p.parameters.map(q => [q.id,q]));
const pose = values => ({...p,parameters:p.parameters.map(q =>
  ({...q,value:values[q.id] ?? q.default}))});
const opacity = (q,id) => {
  const l = layers.get(id);
  assert.ok(l,'Missing layer '+id);
  return l.visible ? Rig.opacity(l,q.parameters) : 0;
};

// Feed the same signal mapper as live capture, including anatomical left and right.
const face = [];
face[33]={x:.3,y:.4,z:-.05};
face[263]={x:.7,y:.45,z:.05};
const categories = [
  'eyeBlinkLeft','eyeBlinkRight','jawOpen','cheekPuff','mouthSmileLeft','mouthSmileRight',
  'mouthStretchLeft','mouthStretchRight','eyeWideLeft','eyeWideRight','tongueOut',
  'mouthPucker','cheekSquintLeft','cheekSquintRight','browDownLeft','browDownRight'
].map(categoryName => ({categoryName,score:.45}));
const data = Array(16).fill(0);
data[9]=.2; data[10]=1;
const signals = CaptureMap.signals({faceLandmarks:[face],faceBlendshapes:[{categories}],
  facialTransformationMatrixes:[{data}]});
const mapped = CaptureMap.map(signals,p.parameters);
const drivers = new Set([...p.layers,...p.deformers].flatMap(n =>
  [...Object.keys(n.keys),...Object.keys(n.opacity_keys || {})]));
const camera = ['AngleX','AngleY','AngleZ','EyeBallX','EyeBallY','MouthOpenY','MouthForm',
  'MouthStretch','MouthPucker','CheekPuff','TongueOut',...['L','R'].flatMap(s =>
    ['Eye'+s+'Open','Eye'+s+'Smile','Eye'+s+'Wide','Brow'+s+'Y','Brow'+s+'Angle'])];
for(const suffix of camera){
  const id='Param'+suffix;
  assert.ok(Number.isFinite(mapped[id]) && drivers.has(id),'Unbound capture channel '+id);
}

// Every discrete pair must expose exactly one lens, rim and highlight.
const glasses = p.layers.filter(l => l.parent==='glasses');
for(let frame=0;frame<=8;frame++) for(let tint=1;tint<=8;tint++){
  const q = pose({ParamFrames:frame,ParamTint:tint});
  const active = glasses.filter(l => opacity(q,l.id)>0).map(l => l.id);
  const expected = frame ? ['temple','templeR','templeL','rim'+frame,'glare'+frame,'tint'+tint+'_'+frame] : [];
  assert.deepEqual(active.sort(),expected.sort(),'Frames '+frame+', tint '+tint);
  for(const id of active) assert.equal(opacity(q,id),1,id);
}
const fingers=['thumb','finger0','finger1','finger2','finger3'];
const z=id=>p.layers.indexOf(layers.get(id));
assert.ok(z('handBack')<z('tube') && fingers.every(id=>z(id)>z('tube')),'Staff grip draw order');
for(const free of [0,1]) for(const rain of [0,.6]){
  const q=pose({ParamNoStaff:free,ParamRain:rain});
  for(const id of ['tube','tie','handBack','bracelet',...fingers])
    assert.equal(opacity(q,id),1-free,id);
  assert.equal(opacity(q,'palmR'),free);
  assert.equal(opacity(q,'palmL'),1);
  for(let i=0;i<9;i++)assert.equal(opacity(q,'drop'+i)>0,!free && rain>0);
}

const rest=Rig.evaluator(pose({}));
function planted(q,label) {
  const evaluate=Rig.evaluator(q);
  for(const id of ['footL','footR']){
    const foot=layers.get(id);
    assert.equal(opacity(q,id),1,id+' hidden in '+label);
    assert.deepEqual(evaluate(foot),rest(foot),id+' moved in '+label);
  }
}
assert.ok(Object.keys(p.clips).length>=9,'Missing demo clips');
for(const [name,clip] of Object.entries(p.clips)){
  const times = new Set([0,clip.duration]);
  const tracks=Object.entries(clip.tracks);
  assert.ok(tracks.length,name);
  for(const [id,keys] of tracks){
    const label=name+' / '+id;
    assert.ok(params.has(id) && keys.length,label);
    for(const [i,key] of keys.entries()){
      if(i)assert.ok(key.time>keys[i-1].time,label);
      assert.equal(Rig.sample(keys,key.time),key.value,label);
      times.add(key.time);
      if(key.interpolation==='step' && keys[i+1])
        assert.equal(Rig.sample(keys,(key.time+keys[i+1].time)/2),key.value,label);
    }
    if(clip.loop)assert.equal(Rig.sample(keys,0),Rig.sample(keys,clip.duration),label);
  }
  for(const t of times)planted(pose(Object.fromEntries(tracks.map(([id,k]) =>
    [id,Rig.sample(k,t,params.get(id).default)]))),name+' @ '+t);
}
for(const sign of [-1,1]){
  const q=pose({ParamHips:sign,ParamSquat:1,ParamTwist:-sign,ParamKneeR:1,ParamKneeL:1,
    ParamAnkleR:sign,ParamAnkleL:-sign,ParamBounce:sign});
  planted(q,'full squat');
  for(const id of ['kneeL','kneeR'])
    assert.notDeepEqual(Rig.evaluator(q)(layers.get(id)),rest(layers.get(id)),id+' did not bend');
}

// Check every triangle of each visible layer, including its transparent margins.
const area=(v,[a,b,c])=>(v[b][0]-v[a][0])*(v[c][1]-v[a][1])-
  (v[b][1]-v[a][1])*(v[c][0]-v[a][0]);
const angles=[-30,-15,0,15,30];
const actions=[
  {},
  {ParamEyeLOpen:0,ParamEyeROpen:0,ParamEyeBallX:1,ParamEyeBallY:-1,
    ParamMouthOpenY:1,ParamMouthForm:1,ParamAngleZ:30},
  {ParamEyeLOpen:0,ParamMouthOpenY:.73,ParamMouthPucker:.6,ParamTongueOut:.4,
    ParamAngleZ:-30,ParamEyeBallX:-1,ParamEyeBallY:1},
  {ParamEyeROpen:0,ParamMouthOpenY:.55,ParamMouthStretch:.45,ParamCheekPuff:.5,ParamFrames:0}
];
let checked=0;
for(const x of angles)for(const y of angles)for(const action of actions){
  const q=pose({ParamAngleX:x,ParamAngleY:y,...action}),evaluate=Rig.evaluator(q);
  for(const s of ['L','R']){
    const blink=action['ParamEye'+s+'Open']===0;
    assert.equal(opacity(q,'blink'+s),Number(blink));
    assert.equal(opacity(q,'white'+s),Number(!blink));
  }
  assert.equal(opacity(q,'cavity'),Number(!!action.ParamMouthOpenY));
  for(const layer of p.layers){
    if(opacity(q,layer.id)<=0)continue;
    const v=evaluate(layer);
    for(const triangle of layer.triangles){
      const ratio=area(v,triangle)/area(layer.vertices,triangle);
      if(!(ratio>0 && Number.isFinite(ratio)))assert.fail(
        'Inverted '+layer.id+' ['+triangle+'] at ('+x+','+y+') '+JSON.stringify(action));
      checked++;
    }
  }
}
console.log('Rainkeeper checked',checked,'triangles in',angles.length**2*actions.length,'poses.');
