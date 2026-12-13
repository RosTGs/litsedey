'use strict';
// The same non-destructive rig builder runs in the browser, MCP bridge and Node tests.
const Avatar = (() => {
  const R=typeof module==='undefined'?Rig:require('./rig.js');
  const H=typeof module==='undefined'?HeadTurn:require('./head-turn.js');
  const E=typeof module==='undefined'?EmotionPresets:require('./emotions.js').EmotionPresets;
  const copy=v=>JSON.parse(JSON.stringify(v));
  const role=l=>l.role?.split('.').at(-1);
  function head(l){
    const r=role(l);
    if(['white','upper','lower','closed','iris','glint','pupil','brow'].includes(r))return 'eye';
    if(['lip','toplip','inside','mouth','teeth','tongue'].includes(r))return 'mouth';
    if(['jaw','cheek'].includes(r))return 'face';
    return Object.hasOwn(H.roles,r)?r:'';
  }
  function protect(l,p){
    return [l,...R.chain(l,p)].some(n=>n.locked||n.parent||Object.keys(n.keys).length||
      n.combinations?.length||Object.keys(n.opacity_keys||{}).length||n.bind);
  }
  function appendClip(p,name,tracks,duration,activate=false){
    p.clips??={};
    if(activate){
      if(p.active_clip||Object.values(p.tracks).some(t=>t.length)){
        let prev=p.active_clip||'Исходная анимация';
        if(!p.active_clip)while(Object.hasOwn(p.clips,prev))prev+=' +';
        p.clips[prev]={tracks:copy(p.tracks),duration:p.duration,loop:p.loop,fps:p.fps};
      }
    }
    while(Object.hasOwn(p.clips,name))name+=' +';
    if(Object.keys(p.clips).length>=40)throw Error('Освободите место для клипа.');
    p.clips[name]={tracks,duration,fps:p.fps,loop:true};
    if(activate)Object.assign(p,copy(p.clips[name]),{active_clip:name});
    return name;
  }
  function build(source,info,options={}){
    const p=R.normalize(copy(source)), notes=[], selection={},params=new Map(p.parameters.map(q=>[q.id,q]));
    const originalTracks=copy(p.tracks);
    const degrees=options.degrees??22;
    const modules=new Set(options.modules||['eyes','mouth','head','body','physics','emotions','clip']);
    const available=new Map(info.layers.map(x=>[x.id,x]));
    const variant=options.variant||'';
    const eligible=p.layers.filter(l=>{
      const entry=available.get(l.id);
      if(!entry||protect(l,p)||l.mask_only)return false;
      if(entry.variant){
        l.variant=entry.variant;
        if(!variant)throw Error('Выберите комплект рисунков глаз.');
        if(entry.variant!==variant){l.visible=false;return false;}
      }
      const value=options.roles?.[l.id]??entry.role;
      if(typeof value!=='string'||!Object.hasOwn(info.labels,value))throw Error('Неизвестная роль слоя');
      l.role=value;
      if(entry.variant&&value)l.visible=true;
      return !!value;
    });
    const group=r=>eligible.filter(l=>l.role===r);
    const pick=r=>{
      const ls=group(r);
      if(ls.length>1){notes.push('Выберите один слой для роли «'+info.labels[r]+'»');return null;}
      return ls[0];
    };
    const box=l=>H.bounds(l.vertices);
    const union=ls=>H.extent(ls.map(box));
    function axis(id,name,min=-1,max=1,def=0){
      if(!params.has(id)){
        const q={id,name,min,max,default:def,value:def};
        params.set(id,q);p.parameters.push(q);p.tracks[id]=[];
      }
      const q=params.get(id);
      if(q.default!==def||q.min>min||q.max<max)throw Error('Несовместимый диапазон '+id);
      return id;
    }
    function key(l,id,value,fn){
      (l.keys[id]??=[]).push({value,delta:l.vertices.map(([x,y])=>fn(x,y))});
    }
    function ends(l,id,fn){for(const v of [-1,1])key(l,id,v,(x,y)=>fn(x,y,v));}
    function alpha(l,id,points){
      l.visible=true;l.opacity=1;l.opacity_keys??={};
      l.opacity_keys[id]=points.map(([value,opacity])=>({value,opacity}));
    }
    function pivot(ls,name,x,y,id,angle,values){
      const d=R.deformer('rotation',name,[x-32,y-32,64,64]);
      for(const v of values){
        const a=angle*v*Math.PI/180;
        key(d,id,v,(px,py)=>[(px-x)*(Math.cos(a)-1)-(py-y)*Math.sin(a),(px-x)*Math.sin(a)+(py-y)*(Math.cos(a)-1)]);
      }
      for(const l of ls)l.parent=d.id;
      p.deformers.push(d);
    }
    const faces=group('face').filter(l=>l.visible);
    let completed=0;
    if(modules.has('eyes'))for(const side of ['L','R']){
      const get=r=>pick(side+'.'+r);
      const [white,iris,upper,lower,closed,brow]=['white','iris','upper','lower','closed','brow'].map(get);
      const label=side==='L'?'Левый':'Правый';
      if(white&&iris&&upper&&closed){
        const [x,y,w,h]=box(white),cx=x+w/2,cy=y+h*.64;
        const open=axis('ParamEye'+side+'Open',label+' глаз',0,1,1);
        const gazeX=axis('ParamEyeBallX','Взгляд X'),gazeY=axis('ParamEyeBallY','Взгляд Y');
        for(const layer of [white,upper,lower,closed].filter(Boolean)){
          alpha(layer,open,layer===closed?[[0,1],[.13,0],[1,0]]:[[0,0],[.13,1],[1,1]]);
          if(layer===closed)continue;
          for(const v of [0,.5])key(layer,open,v,(px,py)=>{
            const u=Math.min(1,Math.abs((px-cx)/(w*.5)));
            const curve=cy+h*.12*(1-u*u);
            const target=layer===white?curve:curve+(layer===lower?h*.08:-h*.04);
            return [0,(target-py)*(1-v)*(layer===white?.95:.86)];
          });
        }
        for(const l of [iris,...group(side+'.pupil'),...group(side+'.glint')]){
          l.masks=[white.id];l.mask_invert=false;
          alpha(l,open,[[0,0],[.13,1],[1,1]]);
          ends(l,gazeX,(x,y,v)=>[v*w*.155,0]);ends(l,gazeY,(x,y,v)=>[0,-v*h*.19]);
        }
        completed++;
      }else notes.push(label+' глаз · нужны белок, радужка, верхнее и закрытое веки без готовых привязок.');
      if(brow){
        const [x,,w]=box(brow);
        ends(brow,axis('ParamBrow'+side+'Y',label+' · высота брови'),(x,y,v)=>[0,-w*.115*v]);
        ends(brow,axis('ParamBrow'+side+'Angle',label+' · угол брови'),(px,y,v)=>[0,(side==='L'?1:-1)*(px-x-w/2)*v*.22]);
        completed++;
      }
    }
    if(modules.has('mouth')){
      const mouth=pick('mouth'),inside=pick('inside');
      if(mouth&&inside){
        const open=axis('ParamMouthOpenY','Открытие рта',0), smile=axis('ParamMouthForm','Форма губ');
        const [x,y,w,h]=box(inside),cx=x+w/2;
        alpha(mouth,open,[[0,1],[.16,0],[1,0]]);
        for(const l of [inside,...group('teeth'),...group('tongue'),...group('lip'),...group('toplip')]){
          if(['teeth','tongue'].includes(role(l)))l.masks=[inside.id];
          alpha(l,open,[[0,0],[.16,1],[1,1]]);
          for (const v of [0,.5]) key(l,open,v,(px,py)=>[0,(y+h*.18-py)*.88*(1-v)]);
        }
        for(const l of [mouth,inside,...group('lip'),...group('toplip')])
          ends(l,smile,(px,py,v)=>[(px-cx)*.1*v,-Math.min(1,((px-cx)/(w*.5))**2)*w*.115*v]);
        for(const l of group('jaw'))key(l,open,1,()=>[0,h*.11]);
        completed++;
      }else notes.push('Для речи назначьте сомкнутые губы и полость рта.');
      for(const l of eligible.filter(l=>role(l)==='cheek'&&l.visible)){
        const [x,y,w,h]=box(l);
        key(l,axis('ParamCheekPuff','Надуть щёки',0),1,(px,py)=>[(px-x-w/2)*.18,(py-y-h/2)*.18]);
      }
    }
    if(modules.has('body')){
      for (const l of group('body')){
        const [x,y,w,h]=box(l);
        key(l,axis('ParamBreath','Дыхание',0),1,(px,py)=>[(px-x-w/2)*.01,-(y+h-py)*.014]);
        ends(l,axis('ParamBodyAngleX','Корпус X',-10,10),(px,py,v)=>[v*w*.055*(y+h-py)/h,0]);
        l.keys.ParamBodyAngleX.forEach(k=>k.value*=10);
        completed++;
      }
      for(const r of ['arm','leg'])for(const side of ['L','R']){
        const limbs=group(side+'.'+r).filter(l=>l.visible);
        if(!limbs.length)continue;
        const [x,y,w,h]=union(limbs),name=(r==='arm'?'Рука ':'Нога ')+side;
        const id=axis('Param'+(r==='arm'?'Arm':'Leg')+side+'Swing',name);
        pivot(limbs,name,x+w*.5,y+h*.08,id,(side==='L'?1:-1)*(r==='arm'?23:10),[-1,1]);
        completed++;
      }
    }
    if(modules.has('physics')){
      p.physics??=[];
      for(const r of ['fringe','back']){
        const strands=group(r).filter(l=>l.visible);
        if(!strands.length)continue;
        const id='ParamHair'+(r==='back'?'Back':'Front');
        if(p.physics.some(g=>g.output===id)||p.physics.length>=64)continue;
        const name=r==='back'?'Задние волосы':'Передние пряди';
        axis(id,name);axis('ParamAngleZ','Наклон головы',-30,30);
        p.physics.push({name,id:crypto.randomUUID(),input:'ParamAngleZ',output:id,frequency:r==='back'?1.6:2.2,damping:.6,strength:.83,enabled:true});
        for(const l of strands){
          const [,y,,h]=box(l);
          ends(l,id,(px,py,v)=>[v*h*.08*((py-y)/h)**2,0]);
        }
        completed++;
      }
    }
    if(modules.has('head')&&faces.length){
      for(const l of eligible)if(head(l))selection[l.id]=head(l);
      const index=p.deformers.length;
      H.create(p,selection,degrees);
      const [x,y,w,h]=union([...faces,...group('jaw')]);
      axis('ParamAngleZ','Наклон головы',-30,30);
      for(const l of group('neck')){
        const [,ny,,nh]=box(l);
        for(const id of ['ParamAngleX','ParamAngleY']){
          const q=p.parameters.find(q=>q.id===id);
          for(const t of [-1,1])key(l,id,t<0?q.min:q.max,(px,py)=>{
            const influence=(ny+nh-py)/nh*t*Math.sin(degrees*Math.PI/180);
            return id==='ParamAngleX'?[w*.16*influence,0]:[0,-h*.11*influence];
          });
        }
      }
      const roll=params.get('ParamAngleZ');
      pivot(p.deformers.slice(index),'Наклон головы',x+w/2,y+.94*h,'ParamAngleZ',.46,[roll.min,roll.max]);
      completed++;
    }else if(modules.has('head'))notes.push('Выберите основу лица без готового поворота.');
    const bound=E.bound(p);
    if(!completed&&(!modules.size||!bound.size||[...modules].some(m=>m!=='emotions'&&m!=='clip')))throw Error('Нет свободных деталей для сборки. Проверьте роли и фиксацию. '+notes.join(' '));
    if(modules.has('emotions')){
      p.expressions??=[];
      const candidates=E.available(p);
      if(bound.has('ParamEyeLOpen'))candidates.push({id:'wink',name:'Подмигивание',values:{ParamEyeLOpen:0}});
      if(bound.has('ParamCheekPuff'))candidates.push({id:'puff',name:'Надутые щёки',values:{ParamCheekPuff:1}});
      for(const c of candidates){
        if(p.expressions.some(e=>e.id===c.id||e.name===c.name))continue;
        const key=Array.from('1234567890').map(i=>'Digit'+i).find(k=>!p.expressions.some(e=>e.key===k))||'';
        const blends={};
        for(const id of Object.keys(c.values)){
          if(/^ParamEye[LR]Open$/.test(id))blends[id]='Multiply';
          if(id==='ParamMouthOpenY')blends[id]='Add';
        }
        p.expressions.push({...c,blends,key,kind:c.id==='wink'?'overlay':'state',mode:'toggle',fade_in_ms:240,fade_out_ms:320});
      }
    }
    if(modules.has('clip')){
      const tracks={};
      const put=(id,values)=>{
        const q=p.parameters.find(q=>q.id===id);
        if(!bound.has(id)||!q)return;
        tracks[id]=values.map(([time,v])=>({time,value:Math.min(q.max,Math.max(q.min,v)),interpolation:'smooth'}));
      };
      put('ParamAngleX',[[0,0],[1.4,-25],[3,0],[4.6,25],[6,0]]);
      put('ParamAngleY',[[0,0],[1.4,11],[3,-12],[4.6,11],[6,0]]);
      put('ParamAngleZ',[[0,0],[1,10],[3,-12],[5,9],[6,0]]);
      put('ParamBodyAngleX',[[0,0],[1.5,-7],[4.5,7],[6,0]]);
      put('ParamBreath',[[0,0],[1.5,1],[3,0],[4.5,1],[6,0]]);
      put('ParamMouthOpenY',[[0,0],[.72,.6],[1,0],[2,.75],[2.5,0],[3.5,.5],[4,0],[5,.9],[6,0]]);
      put('ParamMouthForm',[[0,0],[1,1],[3,0],[5,-.7],[6,0]]);
      put('ParamEyeBallX',[[0,0],[1,-.7],[2,0],[4,.7],[6,0]]);
      for(const side of ['L','R']){
        put('ParamEye'+side+'Open',[[0,1],[1.24,1],[1.38,0],[1.56,1],[4.6,1],[4.72,0],[4.92,1],[6,1]]);
        put('ParamArm'+side+'Swing',[[0,0],[1,.8],[2,0],[4,.55],[6,0]]);
      }
      for(const side of ['L','R'])put('ParamLeg'+side+'Swing',[[0,0],[1.5,.28],[3,0],[4.5,-.28],[6,0]]);
      p.tracks=originalTracks;
      appendClip(p,'Репетиция',tracks,6,true);
      if(tracks.ParamBreath)appendClip(p,'Дыхание',{ParamBreath:tracks.ParamBreath},6);
    }
    p.name=(source.name.slice(0,98)+' · сборка').slice(0,120);
    p.assembly={template:'avatar-v1',source_project:source.id,modules:[...modules],degrees,variant};
    return {project:p,notes,completed};
  }
  return {build,appendClip,protect,head};
})();
if(typeof module!=='undefined')module.exports=Avatar;
