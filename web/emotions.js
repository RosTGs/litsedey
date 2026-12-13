'use strict';

// Signed proportions of each bound parameter's range measured from its neutral value.
const EmotionPresets = (() => {
  const templates = [
    ['joy','Радость',{brow:.3,smile:.95,open:.33,eyes:-.30,eyeSmile:.9}],
    ['anger','Сердость',{brow:-.88,browAngle:-.9,smile:-.7,open:.27,eyes:-.32}],
    ['sad','Грусть',{brow:-.3,browAngle:.75,smile:-.92,open:.04,eyes:-.45,gazeY:-.5}],
    ['surprise','Изумление',{brow:1,open:.92,eyes:.45,smile:-.09}],
    ['doubt','Сомнение',{browLeft:.72,browRight:-.5,brow:.15,eyeLeft:-.55,eyeRight:-.12,gazeX:.6,smile:-.2}],
    ['shy','Смущение',{brow:.42,smile:.5,open:.08,eyes:-.36,gazeX:-.62,gazeY:-.48,blush:.85}],
    ['sleepy','Сонливость',{brow:-.4,eyes:-.78,open:.14,gazeY:-.28}]
  ];
  const channels = {
    ParamBrowY:'brow',ParamBrowLY:'browLeft',ParamBrowRY:'browRight',
    ParamBrowLAngle:'browAngle',ParamBrowRAngle:'browAngle',
    ParamMouthForm:'smile',ParamMouthOpenY:'open',ParamEyeLOpen:'eyeLeft',ParamEyeROpen:'eyeRight',
    ParamEyeLSmile:'eyeSmile',ParamEyeRSmile:'eyeSmile',ParamEyeBallX:'gazeX',ParamEyeBallY:'gazeY',ParamCheek:'blush'
  };
  const fallback = {browLeft:'brow',browRight:'brow',eyeLeft:'eyes',eyeRight:'eyes'};
  function bound(p){
    const ids=new Set();
    for(const n of [...p.layers,...(p.deformers||[])]){
      for(const d of n.dynamics||[])for(const id of d.outputs)ids.add(id);
      for(const link of n.strand?.links||[])ids.add(link.id);
      for(const pose of n.normal_poses||[])ids.add(pose.parameter);
      for(const keys of [n.keys,n.opacity_keys])for(const [id,forms] of Object.entries(keys||{}))if(forms.length)ids.add(id);
      for(const c of n.combinations||[])if(c.keys.length)c.parameters.forEach(id=>ids.add(id));
    }
    return ids;
  }
  function available(p){
    const ids=bound(p);
    return templates.map(([id,name,shape])=>{
      const values={};
      for(const q of p.parameters){
        const key=channels[q.id],v=shape[key]??shape[fallback[key]];
        if(!ids.has(q.id)||v===undefined)continue;
        values[q.id]=q.default+v*(v<0?q.default-q.min:q.max-q.default);
      }
      return {id,name,values};
    }).filter(e=>Object.keys(e.values).some(id=>e.values[id]!==p.parameters.find(q=>q.id===id).default));
  }
  function scaled(p,values,strength){
    return Object.fromEntries(p.parameters.filter(q=>Object.hasOwn(values,q.id)).map(q=>[
      q.id,Number((q.default+strength*(values[q.id]-q.default)).toFixed(8))
    ]));
  }
  function capture(p,pose){
    const facial=q=>/^Param(Pupil|Eye|Brow|Mouth|Cheek|Tear|Tongue|Lip|Nose)/.test(q.id);
    const used=bound(p);
    return Object.fromEntries(pose.parameters.filter(q=>facial(q)&&used.has(q.id)&&Math.abs(q.value-q.default)>1e-6).map(q=>[q.id,q.value]));
  }
  return {available,scaled,capture,bound};
})();

// Each channel is represented as base * (1 - weight) + contribution.
// The base can keep moving with the camera throughout an interrupted fade.
class EmotionTransition {
  constructor(){this.channels=new Map();this.previousIds=new Set();}
  static duration(expression,field){
    return expression?.[field] ?? (field==='fade_in_ms'?220:280);
  }
  sample(segment,now){
    const t=segment.duration?Math.max(0,Math.min(1,(now-segment.start)/segment.duration)):1;
    const u=t*t*(3-2*t),weight=segment.to?.blend==='Add'?0:segment.to?.blend==='Multiply'?1-segment.to.value:segment.to?1:0;
    return {weight:segment.from.weight*(1-u)+weight*u,
      contribution:segment.from.contribution*(1-u)+(segment.to?.blend==='Multiply'?0:(segment.to?.value??0))*u,done:t===1};
  }
  evaluate(base,expressions,now){
    const targets=new Map();
    // Held gestures can temporarily override an emotion such as anger or joy.
    const ordered=[...expressions.filter(e=>e.kind==='state'),...expressions.filter(e=>e.kind!=='state')];
    for(const e of ordered)for(const [id,value] of Object.entries(e.values))targets.set(id,{expression:e,value,blend:e.blends?.[id]});
    const activeIds=new Set(expressions.map(e=>e.id));
    const sources=new Map(base.sources);
    let moving=false;
    const parameters=base.pose.parameters.map(q=>{
      const target=targets.get(q.id),prior=this.channels.get(q.id);
      if(!prior&&!target)return q;
      let s=prior;
      if(prior?.to?.expression.id!==target?.expression.id||prior?.to?.value!==target?.value||prior?.to?.blend!==target?.blend){
        const from=prior?this.sample(prior,now):{weight:0,contribution:0};
        const releasing=prior?.to&&!activeIds.has(prior.to.expression.id)&&(!target||this.previousIds.has(target.expression.id));
        const duration=releasing?EmotionTransition.duration(prior.to.expression,'fade_out_ms'):EmotionTransition.duration(target?.expression,'fade_in_ms');
        s={from,to:target,start:now,duration,label:target?.expression.name??prior.label};
        this.channels.set(q.id,s);
      }else if(target){s.to=target;s.label=target.expression.name;}
      const value=this.sample(s,now);
      if(value.done&&!s.to){this.channels.delete(q.id);return q;}
      if(!value.done)moving=true;
      if(value.weight>0)sources.set(q.id,s.label);
      return {...q,value:Math.min(q.max,Math.max(q.min,q.value*(1-value.weight)+value.contribution))};
    });
    this.previousIds=activeIds;
    return {pose:{...base.pose,parameters},sources,moving};
  }
}
if(typeof module!=='undefined')module.exports={EmotionPresets,EmotionTransition};
