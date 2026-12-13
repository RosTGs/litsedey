'use strict';
// Authoring operations are shared by the GUI, fixture builders and regression tests.
const Armature=(()=>{
  const core=typeof module!=='undefined'?require('./dynamics.js'):DynamicsCore;
  const presets={
    hair:['Локон','pendulum',16,3.8,2.1,.72,.48,.32,.96],
    cord:['Шнур','pendulum',26,5,1.9,.68,.39,.2,.96],
    wing:['Крыло','wave',24,4,2.7,.72,.52,.86,1],
    tail:['Хвост','wave',21,5.6,2.9,.76,.5,.5,.98],
    soft:['Упругая область','elastic',0,4.2,2.1,.77,.48,.4,.97]
  };
  const names={spring:'Инерция',pendulum:'Маятник',wave:'Бегущая волна',fk:'Прямое управление · FK',ik:'К цели · IK',elastic:'Упругий объём'};
  const round=x=>Math.round(x*1e6)/1e6;
  const count=d=>d.outputs.length/(d.kind==='soft'?2:1);
  const groups=(p,d)=>d.outputs.map(k=>p.physics.find(g=>g.output===k));
  function bounds(n){
    const x=n.vertices.map(v=>v[0]),y=n.vertices.map(v=>v[1]);
    return [Math.min(...x),Math.min(...y),Math.max(4,Math.max(...x)-Math.min(...x)),Math.max(4,Math.max(...y)-Math.min(...y))];
  }
  function inputs(p){
    const used=new Set((p.physics||[]).map(g=>g.output));
    return p.parameters.filter(q=>!used.has(q.id));
  }
  function profile(p,d,key,a,b,curve=d.curve){
    const n=count(d);
    groups(p,d).forEach((g,i)=>{
      const t=Math.floor(i/(d.kind==='soft'?2:1))/Math.max(1,n-1);
      g[key]=round(a+(b-a)*t**curve);
    });
  }
  function gradient(p,d,config){
    for(const [k,[a,b]] of Object.entries(config))profile(p,d,k,a,b);
  }
  function bind(p,node,type,options={}){
    const soft=type==='soft',strip=node.strand&&!soft;
    const kind=strip?'strip':soft?'soft':'chain';
    if(node.type==='rotation')throw Error('Выберите слой или сеточный деформер.');
    if((node.dynamics||[]).length>=16)throw Error('На объекте уже 16 привязок.');
    if(!soft&&node.dynamics?.some(d=>d.kind!=='soft'))throw Error('На этой детали уже есть цепь. Выберите её в списке.');
    const [label,mode,bend,fa,fb,da,db,sa,sb]=presets[type];
    const num=strip?node.strand.links.length:options.points?options.points.length-1:options.count??(soft?4:5);
    const stride=soft?2:1,extra=strip?0:num*stride;
    if(!Number.isInteger(num)||num<(soft?2:1)||num>(soft?8:64))throw Error('Проверьте число звеньев.');
    p.physics??=[];
    if(p.physics.length+extra>128||p.parameters.length+extra>192)throw Error('Не хватает свободных параметров или групп. Уменьшите число звеньев.');
    const id=options.id||('Dyn'+crypto.randomUUID().replaceAll('-','').slice(0,12));
    const name=options.name||[label,node.name].join(' · ').slice(0,85);
    const allowed=inputs(p).map(q=>q.id);
    const axes=options.axes||[['ParamAngleX','ParamBodyAngleX'],['ParamBounce','ParamAngleY']].map((keys,i)=>keys.find(k=>allowed.includes(k))||allowed[i%allowed.length]);
    if(axes.some(key=>!allowed.includes(key)))throw Error('Сначала создайте хотя бы один входной параметр.');
    const d={id,name,kind,mode,axes,outputs:[],gain:1,curve:1};
    const [x,y,w,h]=bounds(node);
    if(soft){
      Object.assign(d,{center:[x+w/2,y+h/2],radii:[w*.54,h*.54],travel:Math.min(120,Math.min(w,h)*.068),pressure:.55,rotation:0,radial:.15,falloff:1.55});
    }else{
      Object.assign(d,{bend,pin:.17,inertia:.58,wave:.64,speed:.8,delay:type==='wing'?.28:.78,phase:0,gravity:1.5,reach:.42,aim:[0,0],control:.65});
      if(!strip)d.points=options.points||Array.from({length:num+1},(_,i)=>type==='wing'?[x+w*(.05+.9*i/num),y+h*(.5-.14*Math.sin(Math.PI*i/num))]:[x+w/2,y+h*(.05+.9*i/num)]);
    }
    Object.assign(d,options.settings||{});
    if(strip){
      d.outputs=node.strand.links.map(l=>l.id);
      if(groups(p,d).some(g=>!g||g.response!=='inertia')||core.collect(p).some(({d:a})=>a.outputs.some(k=>d.outputs.includes(k))))throw Error('Этой полосой уже управляет другая цепь или отсутствуют выходы инерции.');
    }else{
      if(!soft&&d.points.some(([u,v],j)=>j&&Math.hypot(u-d.points[j-1][0],v-d.points[j-1][1])<1))throw Error('Слишком короткий участок. Уменьшите число звеньев.');
      const params=[],springs=[];
      for(let j=0;j<num*stride;j++){
        const i=Math.floor(j/stride),axis=j%stride;
        const suffix=String(i+1).padStart(2,'0')+(soft?'XY'[axis]:'');
        const key='Param'+id+suffix,title=name+' · '+suffix;
        if(p.parameters.some(q=>q.id===key))throw Error('Такой канал уже существует.');
        const mix=options.inputs?.[axis]||{[axes[axis]]:axis?1:soft?.67:-.87};
        const sources=Object.entries(mix).map(([id,weight])=>({id,weight}));
        if(sources.some(ch=>!allowed.includes(ch.id)||Math.abs(ch.weight)>1))throw Error('Проверьте вес или имя входа.');
        params.push({id:key,name:title,min:-1,max:1,value:0,default:0});
        const g={id:id+suffix,name:title,input:sources[0].id,inputs:sources,output:key,response:'inertia',enabled:true,limit:.9};
        if(i){g.parent_output=d.outputs[j-stride];g.coupling=soft?.39:.73}
        springs.push(g);d.outputs.push(key);
      }
      p.parameters.push(...params);p.physics.push(...springs);
      gradient(p,d,{frequency:[fa,fb],damping:[da,db],strength:[sa,sb],...options.profile});
    }
    (node.dynamics??=[]).push(d);p.feature_version=7;
    return d;
  }
  function detach(p,node,d){
    node.dynamics=node.dynamics.filter(r=>r!==d);
    if(!node.dynamics.length)delete node.dynamics;
    if(d.kind==='strip')return;
    const ids=new Set(d.outputs);
    p.physics=p.physics.filter(g=>!ids.has(g.output));
    for(const g of p.physics)if(ids.has(g.parent_output)){delete g.parent_output;delete g.coupling}
    // Preserve user-authored tracks, expressions, skinning and forms when unbinding.
    const used=new Set([...Object.keys(p.tracks||{}),...Object.values(p.clips||{}).flatMap(c=>Object.keys(c.tracks||{})),...(p.expressions||[]).flatMap(e=>Object.keys(e.values)),...(p.timeline||[]).flatMap(f=>Object.keys(f.values||{}))]);
    for(const n of [...p.layers,...p.deformers]){
      for(const keys of [n.keys,n.opacity_keys])Object.keys(keys||{}).forEach(k=>used.add(k));
      for(const a of n.combinations||[])a.parameters.forEach(k=>used.add(k));
      for(const a of n.normal_poses||[])used.add(a.parameter);
      for(const a of n.strand?.links||[])used.add(a.id);
    }
    p.parameters=p.parameters.filter(q=>!ids.has(q.id)||used.has(q.id));
  }
  return {presets,names,bind,groups,inputs,gradient,profile,bounds,detach,count};
})();
if(typeof module!=='undefined')module.exports=Armature;
