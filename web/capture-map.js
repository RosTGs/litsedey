'use strict';
const CaptureMap=(()=>{
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,Number.isFinite(x)?x:0));
 function signals(result,aspect=4/3){
  const face=result.faceLandmarks?.[0],categories=result.faceBlendshapes?.[0]?.categories;
  if(!face?.length||!categories?.length)return null;
  const b=Object.fromEntries(categories.map(c=>[c.categoryName,c.score])),get=k=>clamp(b[k]||0,0,1);
  // Landmarks are unmirrored; mirroring affects the preview only. Eyes use subject L/R.
  const a=face[33],z=face[263],matrix=result.facialTransformationMatrixes?.[0]?.data;
  const pitch=matrix?.length===16?Math.atan2(matrix[9], Math.hypot(matrix[8],matrix[10]))*180/Math.PI:null;
  // A relative translation proxy, not a skeleton estimate. Use both outer
  // cheeks, not the nose, to reduce false translation during head turns.
  const left=face[234],right=face[454];
  const width=left&&right?Math.hypot((right.x-left.x)*aspect,right.y-left.y):0;
  const anchor=Number.isFinite(width)&&width>.045&&width<aspect*1.1?
    {_headX:(left.x+right.x)*.5*aspect,_headY:(left.y+right.y)*.5,_headWidth:width}:{};
  return {...anchor,ParamEyeLOpen:1-get('eyeBlinkLeft'),ParamEyeROpen:1-get('eyeBlinkRight'),ParamMouthOpenY:get('jawOpen'),
   ...(Object.hasOwn(b,'cheekPuff')?{ParamCheekPuff:get('cheekPuff')}:{}),
   ...(Object.hasOwn(b,'mouthSmileLeft')&&Object.hasOwn(b,'mouthSmileRight')?{
    ParamMouthForm:(get('mouthSmileLeft')+get('mouthSmileRight')-get('mouthFrownLeft')-get('mouthFrownRight'))*.5}:{}),
   ...(Object.hasOwn(b,'mouthStretchLeft')?{ParamMouthStretch:(get('mouthStretchLeft')+get('mouthStretchRight'))*.5}:{}),
   ...(Object.hasOwn(b,'eyeWideLeft')?{ParamEyeLWide:get('eyeWideLeft')}:{}),
   ...(Object.hasOwn(b,'eyeWideRight')?{ParamEyeRWide:get('eyeWideRight')}:{}),
   ...(Object.hasOwn(b,'tongueOut')?{ParamTongueOut:get('tongueOut')}:{}),
   ...(Object.hasOwn(b,'mouthPucker')?{ParamMouthPucker:get('mouthPucker')}:{}),
   ...(Object.hasOwn(b,'cheekSquintLeft')?{ParamEyeLSmile:get('cheekSquintLeft')}:{}),
   ...(Object.hasOwn(b,'cheekSquintRight')?{ParamEyeRSmile:get('cheekSquintRight')}:{}),
   ...(Object.hasOwn(b,'browDownLeft')?{ParamBrowLAngle:get('browInnerUp')-get('browDownLeft')}:{}),
   ...(Object.hasOwn(b,'browDownRight')?{ParamBrowRAngle:get('browInnerUp')-get('browDownRight')}:{}),
   ParamEyeBallX:(get('eyeLookOutLeft')-get('eyeLookInLeft')+get('eyeLookInRight')-get('eyeLookOutRight'))/2,
   ParamEyeBallY:(get('eyeLookUpLeft')+get('eyeLookUpRight')-get('eyeLookDownLeft')-get('eyeLookDownRight'))/2,
   ParamBrowLY:get('browOuterUpLeft')+get('browInnerUp')*.5-get('browDownLeft'),ParamBrowRY:get('browOuterUpRight')+get('browInnerUp')*.5-get('browDownRight'),
   ParamBrowY:get('browInnerUp')*.5+(get('browOuterUpLeft')+get('browOuterUpRight')-get('browDownLeft')-get('browDownRight'))/2,
   // Landmark depth uses the same scale as x. The eye line estimates yaw;
   // use its 2D length so rolling the head does not change the yaw magnitude.
   ParamAngleX:a&&z&&Number.isFinite(a.z)&&Number.isFinite(z.z)?Math.atan2((z.z-a.z)*aspect,Math.hypot((z.x-a.x)*aspect,z.y-a.y))*180/Math.PI:0,
   ...(Number.isFinite(pitch)?{ParamAngleY:pitch}:{}),
   ParamAngleZ:a&&z?Math.atan2(z.y-a.y,(z.x-a.x)*aspect)*180/Math.PI:0};
 }
 function map(raw,params,{blink=1.5,mouth=2,gaze=2,neutral=null,previous={},smoothing=.35,body=0}={}){
  // Only calibrated rigs with a step input opt in. Never override an author's
  // dedicated body channels or infer a body angle from a face rotation.
  if(body>0&&neutral?._headWidth>0&&raw._headWidth>0&&params.some(q=>q.id==='ParamBounce')){
   const offset=(v,sensitivity)=>{
    const x=v/neutral._headWidth;
    return clamp(Math.sign(x)*Math.max(0,Math.abs(x)-.018)*sensitivity*body,-1,1);
   };
   const sway=offset(raw._headX-neutral._headX,2.1);
   raw={ParamBounce:offset(raw._headY-neutral._headY,2.7),ParamHips:sway,ParamLean:sway,...raw};
  }
  const out={};for(const q of params){if(!(q.id in raw))continue;let v=raw[q.id];
   if(q.id.includes('Eye')&&q.id.endsWith('Open'))v=1-clamp((1-v)*blink,0,1);
   else if(q.id==='ParamMouthOpenY')v=clamp((v-(neutral?.[q.id]||0))*mouth,0,1);
   else if(['ParamMouthForm','ParamMouthPucker','ParamMouthStretch','ParamEyeLWide','ParamEyeRWide','ParamTongueOut','ParamCheekPuff','ParamEyeLSmile','ParamEyeRSmile','ParamBrowLAngle','ParamBrowRAngle'].includes(q.id))v-=neutral?.[q.id]||0;
   else if(q.id.startsWith('ParamEyeBall'))v=clamp((v-(neutral?.[q.id]||0))*gaze,-1,1);
   else if(['ParamAngleX','ParamAngleY','ParamAngleZ'].includes(q.id))v-=neutral?.[q.id]||0;
   const softness=['ParamBounce','ParamHips','ParamLean'].includes(q.id)?Math.max(.5,smoothing):smoothing;
   v=clamp(v,q.min,q.max);const old=previous[q.id];out[q.id]=old===undefined?v:old+(v-old)*(1-clamp(softness,0,.9));
  }return out;
 }
 return {signals,map};
})();
if(typeof module!=='undefined')module.exports=CaptureMap;
