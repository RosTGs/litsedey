'use strict';
// A standard, editable project. The renderer, player, capture and exports do not need
// the template to be installed after the model has been saved.
const StreamRig=(()=>{
  const R=typeof module==='undefined'?Rig:require('./rig.js');
  const A=typeof module==='undefined'?Avatar:require('./avatar.js');
  const E=typeof module==='undefined'?EmotionPresets:require('./emotions.js').EmotionPresets;
  const sq=x=>x*x, clamp=(x,a=0,b=1)=>Math.max(a,Math.min(x,b));
  const sides=[['L',1],['R',-1]];
  function build(p){
    R.normalize(p);
    const layers=Object.fromEntries(p.layers.map(l=>[l.part,l]));
    const axis=(id,name,min=-1,max=1,def=0)=>{
      if(!p.parameters.some(q=>q.id==='Param'+id)){
        p.parameters.push({id:'Param'+id,name,min,max,default:def,value:def});
        p.tracks['Param'+id]=[];
      }
    };
    const key=(l,id,value,fn)=>{
      (l.keys['Param'+id]??=[]).push({value,delta:l.vertices.map(([x,y])=>fn(x,y,value))});
    };
    const ends=(l,id,fn,max=1)=>{key(l,id,-max,fn);key(l,id,max,fn);};
    const joint=(l,a,b,values,fn)=>{
      (l.combinations??=[]).push({parameters:['Param'+a,'Param'+b],keys:values.map(([s,t])=>({
        values:[s,t],delta:l.vertices.map(([x,y])=>fn(x,y,s,t))
      }))});
    };
    const opacity=(l,id,...pairs)=>{
      (l.opacity_keys??={})['Param'+id]=pairs.map(([value,opacity])=>({value,opacity}));
    };
    const warp=(name,box,parent,n=5)=>{
      const d=R.deformer('warp',name,box,parent?.id||null,n,n);p.deformers.push(d);return d;
    };
    const rotate=(name,cx,cy,parent)=>{
      const d=R.deformer('rotation',name,[cx-45,cy-45,90,90],parent?.id||null);p.deformers.push(d);
      return d;
    };
    const turn=(d,id,degrees,max=1)=>{
      const [x0,y0]=d.vertices[0];
      ends(d,id,(x,y,v)=>{
        const a=v/max*degrees*Math.PI/180;
        return [(x-x0)*(Math.cos(a)-1)-(y-y0)*Math.sin(a),(y-y0)*(Math.cos(a)-1)+(x-x0)*Math.sin(a)];
      },max);
    };
    axis('BodyAngleX','Поворот корпуса',-10,10);
    axis('BodyAngleY','Подъём плеч',-10,10);
    axis('BodyAngleZ','Наклон корпуса',-10,10);
    const torso=warp('Корпус · осанка',[0,0,1000,1230],null,6);
    ends(torso,'BodyAngleX',(x,y,v)=>[(1-clamp((y-450)/850))*(36-10*sq((x-500)/450))*v/10,0],10);
    ends(torso,'BodyAngleY',(x,y,v)=>[0,-19*v/10*(1-clamp((y-410)/800))],10);
    ends(torso,'BodyAngleZ',(x,y,v)=>[(1160-y)*v*.006,(x-500)*v*.006],10);
    key(torso,'Breath',1,(x,y)=>[(x-500)*.014*Math.exp(-sq((y-780)/250)),-12*(1-clamp((y-460)/680))]);
    layers.body.parent=layers.neck.parent=torso.id;
    key(layers.body,'Breath',1,(x,y)=>[(x-500)*.011,-6*Math.exp(-sq((y-810)/125))]);
    const skull=rotate('Голова · основание черепа',500,487,torso);
    turn(skull,'AngleZ',16,30);
    ends(layers.neck,'AngleX',(x,y,v)=>[v*1.1*clamp((590-y)/125),0],30);
    ends(layers.neck,'AngleZ',(x,y,v)=>[v*.49*clamp((590-y)/125),0],30);
    // A shadow follows the chin but cannot paint outside the cylindrical neck.
    const shade=layers.shade;
    shade.parent=torso.id;shade.masks=[layers.neck.id];
    ends(shade,'AngleX',(x,y,v)=>[v*1.1,0],30);
    ends(shade,'AngleY',(x,y,v)=>[0,-v*1.48],30);
    ends(shade,'AngleZ',(x,y,v)=>[0,(x-500)*v*.007],30);
    const defs={};
    // Keep the silhouette round. On the curved front the far eye gets narrower.
    // Back hair travels in the opposite direction and the ear recedes behind the face.
    function projection(x,y,role,X,Y){
      const u=(x-500)/213,v=(y-335)/231,a=X*Math.PI/180,b=Y*.81*Math.PI/180;
      const front=role==='eye'||role==='nose'||role==='mouth';
      const center=Math.exp(-.91*u*u-.4*v*v);
      let z;
      if(front)z=109+72*center+(role==='nose'?25:0);
      else if(role==='face')z=23+134*center+38*clamp(v);
      else if(role==='ear')z=-16;
      else if(role==='fringe')z=42+100*center;
      else z=-32+32*center;
      const degree=front?1:role==='ear'?.45:role==='face'?.39:.18;
      const depth=z*Math.cos(a)-(x-500)*Math.sin(a)*(front?.53:.19);
      const dx=z*Math.sin(a)+(x-500)*(Math.cos(a)-1)*degree;
      const dy=-depth*Math.sin(b)+(y-335)*(Math.cos(b)-1)*degree;
      return [dx,dy];
    }
    for(const l of p.layers){
      const role=A.head(l);
      if(!role)continue;
      if(/^(blush|tear|freckles)/.test(l.part))l.masks=[layers.face.id];
      if(l.part==='cap'){
        ends(l,'AngleX',(x,y,v)=>[v*.57*Math.exp(-sq((y-318)/91)),0],30);
      }
      if(/^strand|^curl/.test(l.part)){
        const sign=l.part.endsWith('L')?1:-1;
        key(l,'AngleX',sign*30,(x,y)=>[sign*32*Math.exp(-sq((y-345)/109)),0]);
        key(l,'AngleX',-sign*30,(x,y)=>[sign*19*Math.exp(-sq((y-375)/108)),0]);
      }
      if(!defs[role]){
        const bounds=role==='eye'?[220,170,560,360]:role==='mouth'?[385,400,230,180]:
          role==='nose'?[435,346,130,130]:role==='face'?[256,80,488,510]:[136,0,728,810];
        const d=defs[role]=warp('Поворот · '+({face:'овал',eye:'глаза',mouth:'губы',nose:'нос',ear:'уши',fringe:'чёлка',back:'затылок'})[role],bounds,skull,8);
        d.head_role=role;d.head_degrees=30;
        const pairs=[];
        for(const v of [-30,-15,15,30]){
          key(d,'AngleX',v,(x,y)=>projection(x,y,role,v,0));
          key(d,'AngleY',v,(x,y)=>projection(x,y,role,0,v));
          for(const w of [-30,-15,15,30])pairs.push([v,w]);
        }
        joint(d,'AngleX','AngleY',pairs,(x,y,v,w)=>{
          const a=projection(x,y,role,v,0),b=projection(x,y,role,0,w);
          return projection(x,y,role,v,w).map((t,i)=>t-a[i]-b[i]);
        });
      }
      l.parent=defs[role].id;
    }
    for(const [id,name,min] of [['EyeBallX','Взгляд X'],['EyeBallY','Взгляд Y'],['MouthForm','Форма губ'],
      ['MouthPucker','Округление губ',0],['MouthStretch','Растянуть губы',0],['TongueOut','Язык',0],['Cheek','Румянец',0],
      ['CheekPuff','Надуть щёки',0],['Tear','Слёзы',0],['EyeIris','Размер радужек'],['EyeSparkle','Блеск глаз',0]]){
      axis(id,name,min);
    }
    for(const [s,k] of sides){
      const cx=500+k*95,open='Eye'+s+'Open',smile='Eye'+s+'Smile',lid='Eye'+s+'Wide';
      const {['white'+s]:white,['closed'+s]:closed,['brow'+s]:brow}=layers;
      for(const [id,name,min] of [[smile,'Улыбка глаз',0],[lid,'Распахнуть глаз',0],['Brow'+s+'Angle','Наклон брови'],
        ['Brow'+s+'Y','Высота брови'],['Brow'+s+'Form','Изгиб брови']])axis(id,name+' '+s,min);
      const arch=x=>1-clamp(sq((x-cx)/67));
      for(const r of ['white','upper','lower']){
        const l=layers[r+s];
        opacity(l,open,[0,0],[.09,1],[1,1]);
        for(const v of [0,.45,.82])key(l,open,v,(x,y)=>{
          const center=369+9*arch(x);
          const target=r==='white'?center+(y-center)*.052:r==='upper'?center+(y-331)*.54-3:center+(y-392)*.68+1;
          return [0,(target-y)*(1-v)];
        });
        key(l,smile,1,(x,y)=>[0,-(r==='upper'?4:r==='lower'?18:clamp((y-329)/64)*16+3)*arch(x)]);
        key(l,lid,1,(x,y)=>[0,(r==='upper'?-10:r==='lower'?4:(y-369)*.2)*arch(x)]);
        for(const id of [smile,lid])joint(l,open,id,[[0,1]],(x,y)=>{
          const delta=l.keys['Param'+id][0].delta[l.vertices.findIndex(z=>z[0]===x&&z[1]===y)][1];
          return [0,(id===smile?-21*arch(x):0)-delta];
        });
      }
      opacity(closed,open,[0,1],[.09,0],[1,0]);
      key(closed,smile,1,x=>[0,-27*arch(x)+4]);
      for(const r of ['iris','glint']){
        const l=layers[r+s];
        l.masks=[white.id];
        opacity(l,open,[0,0],[.09,1],[1,1]);
        ends(l,'EyeBallX',(x,y,v)=>[v*(r==='iris'?24:21),0]);
        ends(l,'EyeBallY',(x,y,v)=>[0,-v*(r==='iris'?17:15)]);
        ends(l,'EyeIris',(x,y,v)=>[(x-cx)*v*.18,(y-362)*v*.18]);
        if(r==='glint'){
          opacity(l,'EyeSparkle',[0,.72],[1,1]);
          key(l,'EyeSparkle',1,(x,y)=>[(x-cx)*.26,(y-362)*.26]);
        }
      }
      ends(brow,'Brow'+s+'Y',(x,y,v)=>[0,-v*23]);
      ends(brow,'Brow'+s+'Angle',(x,y,v)=>[0,v*k*(x-cx)*.29]);
      ends(brow,'Brow'+s+'Form',(x,y,v)=>[0,-12*arch(x)*v]);
      const blush=layers['blush'+s],tear=layers['tear'+s];
      opacity(blush,'Cheek',[0,.12],[1,1]);
      key(blush,'CheekPuff',1,(x,y)=>[(x-cx)*.19,3+(y-412)*.22]);
      key(blush,smile,1,()=>[0,-8]);
      opacity(tear,'Tear',[0,0],[.22,.5],[1,1]);
      key(tear,'Tear',1,()=>[0,26]);
      for(const l of [layers['ear'+s],layers['drop'+s]]){
        opacity(l,'AngleX',[-30*k,1],[0,1],[22*k,.35],[30*k,0]);
        ends(l,'AngleY',(x,y,v)=>[0,-v*.91],30);
        ends(l,'AngleX',(x,y,v)=>[v*.43,0],30);
      }
    }
    const {face,inside}=layers;
    key(face,'CheekPuff',1,(x,y)=>[Math.sign(x-500)*24*Math.exp(-sq((y-427)/61)-sq((Math.abs(x-500)-169)/62)),0]);
    key(face,'MouthOpenY',1,(x,y)=>[0,14*clamp((y-450)/98)*Math.exp(-sq((x-500)/115))]);
    key(layers.neck,'AngleY',30,()=>[0,-7]);
    for(const r of ['mouth','inside','tongue','teeth','lip']){
      const l=layers[r],closed=r==='mouth';
      if(['teeth','tongue'].includes(r))l.masks=[inside.id];
      opacity(l,'MouthOpenY',...(closed?[[0,1],[.09,0],[1,0]]:[[0,0],[.09,1],[1,1]]));
      if(!closed)for(const v of [0,.32,.72])key(l,'MouthOpenY',v,(x,y)=>[0,(459-y)*(1-v)*.93]);
      ends(l,'MouthForm',(x,y,v)=>[(x-500)*.16*v,-v*(sq((x-500)/60)*15-3)]);
      if(!closed)joint(l,'MouthOpenY','MouthForm',[[1,-1],[1,1]],(x,y,o,f)=>[0,f*5*sq((x-500)/60)]);
      key(l,'MouthPucker',1,(x,y)=>[-.48*(x-500),6]);
      key(l,'MouthStretch',1,(x,y)=>[.21*(x-500),0]);
    }
    key(layers.tongue,'TongueOut',1,()=>[0,-19]);
    opacity(layers.teeth,'MouthPucker',[0,1],[.78,0],[1,0]);
    for(const [s,k] of sides){
      const lift='Arm'+s+'Lift',swing='Hand'+s+'Wave',form='Hand'+s+'Form',reach='Arm'+s+'Pose';
      for(const [id,name,min] of [[lift,'Поднять руку',0],[swing,'Помахать'],[form,'Ладонь / V',0],[reach,'Рука к лицу']])axis(id,name+' '+s,min);
      const full=!!layers.skirt;
      let shoulder=torso;
      if(full){
        const x=500+k*246;
        axis('ShoulderLift'+s,'Плечо '+s);axis('UpperArm'+s+'Swing','Отведение руки '+s);
        axis('Elbow'+s,'Сгиб локтя '+s);axis('Wrist'+s,'Кисть '+s);
        axis('Fist'+s,'Сжать кулак '+s,0);
        shoulder=rotate('Плечо '+s,x,687,torso);
        turn(shoulder,'UpperArm'+s+'Swing',-21*k);
        ends(shoulder,'ShoulderLift'+s,(x,y,v)=>[0,-27*v]);
        ends(layers.body,'ShoulderLift'+s,(u,v,t)=>[0,-24*t*clamp((u-500)*k/156)*clamp((885-v)/205)]);
        layers['sleeve'+s].parent=shoulder.id;
        // The elbow end follows the sleeve centre even when the wrist bends.
        for(const v of layers['sleeve'+s].vertices)v[0]+=k*22*clamp((v[1]-704)/232);
        const elbow=rotate('Локоть '+s,x,952,shoulder);
        turn(elbow,'Elbow'+s,31*k);
        const wrist=rotate('Запястье '+s,x,1248,elbow);
        turn(wrist,'Wrist'+s,24*k);
        for(const r of ['fore','rest','fist']){
          const item=layers[r+s];item.parent=r==='fore'?elbow.id:wrist.id;
          opacity(item,lift,[0,1],[.28,1],[.49,0],[1,0]);
          if(r!=='fore'){
            const v=r==='rest'?1:0;opacity(item,'Fist'+s,[0,v],[1,1-v]);
          }
        }
        // Both views pivot about the same elbow, with foreshortening at the handoff.
        const lower=layers['fore'+s];
        for(const id of ['rest','fist'])key(layers[id+s],lift,.5,()=>[0,-235]);
        key(lower,lift,.5,(x,y)=>[0,-.8*(y-937)]);
        key(lower,lift,1,(x,y)=>[0,-.8*(y-937)]);
        const hipX=500+99*k;
        const hip=rotate('Бедро '+s,hipX,1290),knee=rotate('Колено '+s,hipX,1667,hip),ankle=rotate('Голеностоп '+s,hipX,2046,knee);
        layers['thigh'+s].parent=hip.id;layers['shin'+s].parent=knee.id;layers['boot'+s].parent=ankle.id;
        for(const [id,label] of [['Leg','Шаг'],['Knee','Колено'],['Foot','Стопа']])axis(id+s,label+' '+s);
        turn(hip,'Leg'+s,-12*k);turn(knee,'Knee'+s,19*k);turn(ankle,'Foot'+s,-14*k);
        key(layers['thigh'+s],'Knee'+s,1,(x,y)=>[0,-14*clamp((y-1300)/365)]);
      }
      const forearm=rotate('Приветствие '+s,500+k*(full?247:286),full?942:1100,shoulder);
      turn(forearm,swing,11);turn(forearm,reach,-15*k);
      for(const [r,v] of [['wave',0],['peace',1]]){
        const l=layers[r+s];l.parent=forearm.id;
        opacity(l,form,[0,1-v],[1,v]);
        if(full){
          opacity(l,lift,[0,0],[.31,0],[.52,1],[1,1]);
          // Keep the palm intact, shorten only the sleeve on its turn towards camera.
          for(const [v,a] of [[0,.89],[.32,.82],[.52,.62],[1,0]])
            key(l,lift,v,(x,y)=>[0,a*clamp(943-y,0,257)]);
        }else{
          opacity(l,lift,[0,0],[.1,1],[1,1]);
          for(const t of [0,.4,1])key(l,lift,t,(x,y)=>[k*(1-t)*25,650*(1-t)-t*137*clamp((1120-y)/570)]);
        }
      }
    }
    p.physics=[];
    const spring=(id,name,ids,length,amount,frequency,weights)=>{
      const parts=ids.map(i=>layers[i]).filter(Boolean);if(!parts.length)return;
      axis(id,name);
      for(const l of parts){
        const top=Math.min(...l.vertices.map(v=>v[1]));
        ends(l,id,(x,y,t)=>[amount*t*sq(clamp((y-top)/length)),Math.abs(t)*-2*clamp((y-top)/length)]);
      }
      p.physics.push({name,id:crypto.randomUUID(),input:'ParamAngleZ',output:'Param'+id,frequency,damping:.59,strength:.86,enabled:true,
        inputs:['AngleZ','AngleX','BodyAngleX'].map((a,i)=>({id:'Param'+a,weight:weights[i]}))});
    };
    spring('HairBack','Затылок',['nape','tuftL','tuftR'],554,32,1.56,[.68,-.32,.2]);
    spring('HairFront','Чёлка',['cap','pin'],360,21,2.4,[.8,-.25,.1]);
    for(const [s,k] of sides){
      spring('SideHair'+s,'Прядь '+s,['strand'+s],353,42,1.69+k*.14,[.7,-.44,.14]);
      spring('Curl'+s,'Локон '+s,['curl'+s],315,33,2.2+k*.09,[.77,-.32,.07]);
      spring('Tail'+s,'Задняя прядь '+s,['tail'+s],420,55,1.46+k*.12,[.62,-.51,.25]);
      spring('Drop'+s,'Серьга '+s,['drop'+s],81,17,2.96+k*.13,[.88,-.35,.17]);
    }
    if(layers.skirt){
      layers.skirt.parent=torso.id;
      spring('SkirtSwing','Подол',['skirt'],510,67,1.56,[.16,-.18,.74]);
      for(const [s,k] of sides)ends(layers.skirt,'Leg'+s,(x,y,v)=>[v*37*k*clamp(k*(x-500)/207)*clamp((y-1190)/380),0]);
    }
    repertoire(p);
    p.assembly={template:'atlas-v1',degrees:30,modules:['eyes','mouth','head','body','physics','emotions','clip']};
    return p;
  }
  function repertoire(p){
    const presets=E.available(p);
    const additions={
      joy:{EyeSparkle:1,Cheek:.52,TongueOut:.24},surprise:{EyeLWide:1,EyeRWide:1,EyeIris:-.85,MouthPucker:.85},
      anger:{BrowLForm:-.65,BrowRForm:-.65,EyeIris:-.36},shy:{Cheek:1},sad:{BrowLForm:.4,BrowRForm:.4}
    };
    for(const [id,name,values] of [
      ['wink','Подмигнуть',{EyeLOpen:0,EyeLSmile:1,MouthForm:.9}],
      ['puff','Надуть щёки',{CheekPuff:1,Cheek:.8,MouthPucker:1,BrowLAngle:-.7,BrowRAngle:-.7}],
      ['tears','Слёзы',{Tear:1,MouthForm:-.8,EyeROpen:.62,EyeLOpen:.62,BrowLAngle:.94,BrowRAngle:.94}],
      ['laugh','Смех',{EyeLOpen:0,EyeROpen:0,EyeLSmile:1,EyeRSmile:1,MouthOpenY:.88,MouthForm:1,Cheek:.84}],
      ['star','Восторг',{EyeSparkle:1,EyeIris:1,EyeLWide:.95,EyeRWide:.95,MouthForm:.9,MouthOpenY:.48}]
    ]){presets.push({id,name,values:{}});additions[id]=values;}
    p.expressions=presets.map(({id,name,values},i)=>{
      for(const [k,v] of Object.entries(additions[id]||{}))values['Param'+k]=v;
      const blends={};
      for(const k of Object.keys(values)){
        if(/^ParamEye[LR]Open$/.test(k))blends[k]='Multiply';
        if(k==='ParamMouthOpenY')blends[k]='Add';
      }
      return {id,name,key:i<10?'Digit'+(i+1)%10:'',blends,values,kind:id==='wink'?'overlay':'state',
        mode:id==='wink'?'hold':'toggle',fade_in_ms:id==='wink'?95:230,fade_out_ms:id==='wink'?140:310};
    });
    function clip(name,duration,lines,blink=[],active=false){
      const tracks={};
      for(const s of ['L','R'])if(blink.length&&!lines['Eye'+s+'Open'])
        lines['Eye'+s+'Open']=blink.flatMap(t=>[[t-.117,1],[t,0],[t+.053,0],[t+.212,1]]);
      lines.Breath??=Array.from({length:2*Math.max(1,Math.round(duration/3.3))+1},(_,i,a)=>[i,i%2]);
      if(lines.Breath.at(-1)[0]!==duration)lines.Breath=lines.Breath.map(([v,w])=>[v*duration/(lines.Breath.length-1),w]);
      for(const [id,points] of Object.entries(lines)){
        const q=p.parameters.find(q=>q.id==='Param'+id);
        const series=[[0,q.default],...points,[duration,q.default]];
        const entries=new Map(series.map(([time,value])=>[time,{time,value,interpolation:'smooth'}]));
        tracks[q.id]=[...entries.values()].sort((a,b)=>a.time-b.time);
      }
      A.appendClip(p,name,tracks,duration,active);
    }
    const pose=(s,time,v)=>({
      ['Arm'+s+'Lift']:[[time-.55,0],[time,1],[time+1.3,1],[time+1.82,0]],
      ['Arm'+s+'Pose']:[[time-.5,0],[time,v?.38:.08],[time+1.35,v?.38:.08],[time+1.8,0]],
      ['Hand'+s+'Wave']:[[time-.35,0],[time,-.65],[time+.33,.78],[time+.65,-.62],[time+1,.49],[time+1.34,-.16],[time+1.8,0]],
      ['Hand'+s+'Form']:[[time-.61,v],[time+1.84,v],[time+2.01,0]]
    });
    const speak=[[.27,0],[.47,.56],[.62,.12],[.78,.44],[1,0],[1.24,.71],[1.4,.28],[1.56,.68],[1.8,.05],[1.92,.34],[2.12,0]];
    const yaw=[[.42,0],[1.87,-30],[2.28,-30],[3.58,2],[4.92,30],[5.3,30],[6.62,0]];
    const pitch=[[.43,0],[1.9,14],[2.38,22],[3.5,-19],[4.91,-8],[5.55,20],[6.22,29],[6.95,0]];
    const roll=[[.28,0],[1.55,-12],[2.86,8],[4.76,14],[6.4,-5],[7,0]];
    const follow=[[.22,0],[.62,-.69],[1.84,-.35],[2.21,.17],[2.94,.69],[3.42,0],[3.85,.78],[5,.32],[5.58,-.34],[6.36,0]];
    const showcase={
      AngleX:yaw,AngleY:pitch,AngleZ:roll,EyeBallX:follow,EyeBallY:[[1,.12],[2.2,.53],[3.75,-.51],[5,0],[6.14,.42],[6.8,0]],
      BodyAngleX:[[.55,0],[2.26,-6],[3.6,0],[5.19,7],[6.94,0]],BodyAngleZ:[[1,0],[2.4,-4],[5.9,4],[7,0]],
      MouthForm:[[.45,.64],[2,.8],[3.34,.08],[5.72,.45],[6.95,.96]],
      MouthOpenY:[[.5,.18],[1.51,0],[2,.28],[2.5,0],[3.3,0],[4,.3],[4.4,0],[6.3,.07],[7,.5]]
    };
    const scene=JSON.parse(JSON.stringify(showcase));
    const add=(id,...points)=>(scene[id]??=[]).push(...points);
    add('AngleX',[7.6,-7],[8.93,3],[9.85,9],[10.78,1],[11.68,-9],[12.68,6],[13.74,2]);
    add('AngleZ',[7.63,-14],[8.66,9],[9.6,0],[10.9,-8],[11.75,10],[13.12,-12],[13.95,0]);
    add('AngleY',[7.48,4],[8.6,-6],[9.49,8],[10.32,-8],[11.91,7],[13.14,-4],[14,0]);
    add('BodyAngleX',[8.13,-4],[9.74,0],[11.82,5],[13.2,-4],[14.5,0]);
    add('EyeBallX',[7.55,0],[8.54,.34],[9.1,0],[11.69,-.39],[12.59,0]);
    add('MouthOpenY',[7.44,.78],[8,.43],[8.47,.09],[8.92,.95],[9.31,.8],[9.64,.18],[10,0],[10.69,0],...speak.map(([t,v])=>[t+10.55,v]),[13.12,.32],[13.5,.75],[14,.34],[14.83,0]);
    add('MouthForm',[7.8,1],[8.28,.88],[8.95,-.28],[9.6,-.18],[10.39,-.52],[11.09,.75],[13.2,1],[14.59,.66]);
    add('MouthPucker',[8.2,0],[8.89,.94],[9.43,.93],[10,1],[10.55,1],[10.94,0],[11.19,.67],[11.57,0]);
    add('Cheek',[5.8,0],[7.42,.82],[8.57,.14],[9.6,.15],[10.28,1],[11.34,.28],[13.23,.53]);
    add('CheekPuff',[9.71,0],[10.17,1],[10.53,1],[10.94,0]);
    add('EyeIris',[7.99,0],[8.9,-1],[9.44,-.8],[9.95,0],[12.64,.47],[14.4,0]);
    for(const [s,k] of sides){
      add('Brow'+s+'Y',[1.1,.38],[3.3,-.32],[4.54,.29*k],[6.25,0],[7.32,.56],[8.17,.23],[8.89,1],[9.38,.9],[10.1,-.61],[10.6,-.55],[11.37,.32],[12.66,.08],[13.4,.55]);
      add('Brow'+s+'Angle',[9.29,0],[10.21,-.85],[10.51,-.82],[11.27,0]);
      add('Eye'+s+'Smile',[6.5,0],[7.3,1],[7.83,1],[8.35,0],[12.6,0],[13.28,1],[14,.19]);
      add('Eye'+s+'Wide',[8.22,0],[8.88,1],[9.35,1],[10,0]);
      add('Eye'+s+'Open',[.8,1],[.92,0],[1.09,1],[3.09,1],[3.21,0],[3.42,1],[5.51,1],[5.62,0],[5.8,1],[6.91,1],[7.28,0],[7.66,0],[8.04,1],[9.62,1],[10.2,.64],[10.6,.65],[10.94,1],[12.92,1],[13.2,k>0?0:.93],[13.54,k>0?0:.95],[13.85,1]);
    }
    Object.assign(scene,pose('R',11.38,0),pose('L',12.83,1));
    if(p.layers.some(l=>l.part==='skirt')){
      add('ShoulderLiftR',[10.6,0],[11.3,.65],[12.52,.62],[13.17,0]);
      add('ShoulderLiftL',[12.1,0],[12.8,.75],[14,.32],[14.78,0]);
      add('LegR',[1,.3],[3,0],[5.3,.62],[7.3,0],[11.9,.8],[14.45,0]);
      add('LegL',[2,.56],[4,.05],[7.3,.68],[9.2,0],[12.3,.49]);
      add('KneeL',[2.2,-.25],[4.3,.22],[7.15,-.43],[10,.03],[13,.3]);
      add('UpperArmRSwing',[2,.47],[3.85,0],[7.5,.51],[9.26,0],[11.35,.2],[12.36,.18],[13.11,0]);
      add('UpperArmLSwing',[3.4,.51],[5.5,.1],[7.25,.48],[9.25,0],[12.96,.14],[14,.15]);
      const dance={};
      for(const [id,amplitude] of Object.entries({BodyAngleZ:7,BodyAngleX:-7,AngleZ:12,AngleX:13,UpperArmLSwing:.64,UpperArmRSwing:-.62,
        LegL:.68,LegR:-.61,KneeL:-.58,KneeR:.42,FootL:.61,FootR:-.48,ElbowL:.55,ElbowR:-.52,WristL:.84,WristR:-.75,ShoulderLiftL:.7,ShoulderLiftR:-.74})){
        dance[id]=Array.from({length:8},(_,i)=>[.375+i*.75,amplitude*(i%2?-1:1)]);
        if(/Leg|Swing|Elbow/.test(id))dance[id]=dance[id].map(([t,v])=>[t,v*.62+.4]);
      }
      dance.MouthForm=[[.52,1],[5.7,1]];dance.FistR=[[.47,1],[5.4,1]];
      clip('Танец',6,dance,[1.55,3.8,5.6]);
    }
    clip('В эфире',15,scene,[],true);
    clip('Покой',8,{AngleX:[[2.7,-4],[6,4]],AngleY:[[2,3],[5,-3]],AngleZ:[[2,4],[5,-3]],EyeBallX:[[2.5,0],[2.9,-.24],[3.9,0],[5.62,0],[5.9,.26],[6.5,0]]},[1.9,5.4]);
    clip('Ракурсы',7.4,showcase,[1,3.55,5.67]);
    clip('Дыхание',4,{});
    clip('Моргание',3,{},[.76,2.1]);
    clip('Взгляд',5,{EyeBallX:[[.64,-1],[1.6,-1],[2,1],[3,1],[3.63,0]],EyeBallY:[[1,-.78],[2,.83],[3,-.82],[4,1]]},[3.5]);
    clip('Говорю',5,{MouthOpenY:[...speak,...speak.map(([t,v])=>[t+2.45,v])],MouthForm:[[1.3,.78],[2.1,0],[3,-.43],[4.18,.63]],MouthPucker:[[2.6,0],[3,.87],[3.3,.04]],MouthStretch:[[.46,0],[.79,.86],[1.1,0]]},[2.31]);
    clip('Привет',3.3,{...pose('R',.9,0),MouthForm:[[.73,1],[2.4,1]],AngleZ:[[1.4,10]]},[1.72]);
    clip('Победа',3.3,{...pose('L',.94,1),EyeLOpen:[[.8,1],[1,0],[1.8,0],[2.1,1]],EyeLSmile:[[.87,1],[2,1]],MouthForm:[[1,1],[2,1]]},[2.76]);
    clip('Две руки',3.5,{...pose('R',1,0),...pose('L',1.22,0),BodyAngleY:[[.7,6],[1.45,-4],[2.36,5]]},[1.9]);
    clip('Кивок',3,{AngleY:[[.45,7],[.78,-17],[1.15,5],[1.8,-19],[2.33,9]]},[.83,1.82]);
    clip('Нет',3,{AngleX:[[.56,-24],[1.27,21],[1.93,-21],[2.59,19]]},[.38]);
    clip('Щёки',3,{CheekPuff:[[.6,1],[1.84,1]],Cheek:[[.57,1],[1.89,1]],MouthPucker:[[.62,1],[1.93,1]],BrowLAngle:[[.7,-.9],[1.8,-.9]],BrowRAngle:[[.7,-.9],[1.8,-.9]]},[2.2]);
    clip('Улыбка и удивление',4,{MouthOpenY:[[.88,.5],[1.47,.31],[2.5,.9],[3,.82]],MouthForm:[[.85,1],[1.46,1],[2.5,-.4]],MouthPucker:[[1.47,0],[2.5,.83],[3,.77]],EyeIris:[[1.5,.09],[2.5,-.92]],BrowLY:[[1.46,.32],[2.5,1]],BrowRY:[[1.46,.32],[2.5,1]]},[1.81]);
    clip('Поклон',3.6,{AngleY:[[.52,3],[1.34,-26],[1.82,-27],[2.81,10]],BodyAngleY:[[1.46,-10],[2,-10],[2.87,3]],EyeLOpen:[[.94,1],[1.23,0],[2.32,0],[2.65,1]],EyeROpen:[[.94,1],[1.23,0],[2.32,0],[2.65,1]]});
  }
  // Check visible destinations, not only triangle winding. A collapsed but
  // positively oriented palm or an iris on the wrong side must also fail.
  function inspect(p){
    const l=Object.fromEntries(p.layers.map(t=>[t.part,t])),issues=[];
    const state=controls=>{
      const parameters=p.parameters.map(q=>({...q,value:controls[q.id]??q.default}));
      const world=R.evaluator({...p,parameters});
      const area=t=>{
        const pts=world(t);
        return t.triangles.reduce((sum,[a,b,c])=>{
          const [x,y]=pts[a];
          return sum+Math.abs((pts[b][0]-x)*(pts[c][1]-y)-(pts[b][1]-y)*(pts[c][0]-x))/2;
        },0);
      };
      return {opacity:t=>R.opacity(t,parameters),area};
    };
    const mask=(a,b)=>{
      if(!l[a]||!l[b]||l[a].mask_invert||l[a].masks?.length!==1||l[a].masks[0]!==l[b].id)issues.push('Маска '+a+' → '+b);
    };
    mask('shade','neck');mask('teeth','inside');mask('tongue','inside');
    for(const [s] of sides){
      for(const r of ['iris','glint'])mask(r+s,'white'+s);
      for(const r of ['tear','blush'])mask(r+s,'face');
      const wink=state({['ParamEye'+s+'Open']:0});
      if(!l['closed'+s]||!l['iris'+s]||wink.opacity(l['closed'+s])<.98||wink.opacity(l['iris'+s])>.02)issues.push('Моргание '+s);
      for(const [form,part] of [[0,'wave'],[1,'peace']]){
        const test=state({['ParamArm'+s+'Lift']:1,['ParamHand'+s+'Form']:form});
        const hand=l[part+s];
        const expected=(p.atlas?.layout==='full-3x3'?.64:1)**2;
        const bounds=hand?hand.vertices:null;
        const handArea=bounds?(bounds.at(-1)[0]-bounds[0][0])*(bounds.at(-1)[1]-bounds[0][1])*expected:0;
        if(!hand||!hand.visible||test.opacity(hand)<.98||test.area(hand)<Math.max(handArea*.84,p.width*p.height*.012))
          issues.push('Кисть '+s+' · '+part);
      }
    }
    for(const t of p.layers)if(!t.normal_asset)issues.push('Нет нормалей · '+t.name);
    return issues;
  }
  return {build,inspect};
})();
if(typeof module!=='undefined')module.exports=StreamRig;
