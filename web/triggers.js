'use strict';

// Rules consume the pre-expression pose. Their own clips and expressions never
// feed back into the tests or replace the timeline selected by the author.
const Reactions = (() => {
  const effects = {
    sleep:'Сон · облако Z', surprise:'Удивление', anger:'Злость', tears:'Слёзы',
    blush:'Румянец', heart:'Сердце', sparkles:'Искры'
  };
  const maxRules=32, maxTerms=6;
  const defaults={enabled:true,source:'camera',hold_ms:0,release_ms:0,
    effect:'',clip:'',expression:'',clip_mode:'once'};
  const sensors={
    ParamEyeLWide:['Широко раскрыт левый глаз',0,1], ParamEyeRWide:['Широко раскрыт правый глаз',0,1],
    ParamEyeLOpen:['Открытие левого глаза',0,1], ParamEyeROpen:['Открытие правого глаза',0,1],
    ParamMouthOpenY:['Открытие рта',0,1], ParamMouthForm:['Улыбка',-1,1],
    ParamAngleY:['Голова · вверх и вниз',-45,45], ParamAngleX:['Голова · в стороны',-45,45],
    ParamAngleZ:['Наклон головы',-45,45], ParamEyeBallX:['Взгляд X',-1,1], ParamEyeBallY:['Взгляд Y',-1,1],
    ParamBrowLAngle:['Изгиб левой брови',-1,1], ParamBrowRAngle:['Изгиб правой брови',-1,1],
    ParamBrowLY:['Левая бровь',-1,1], ParamBrowRY:['Правая бровь',-1,1], ParamBrowY:['Обе брови',-1,1],
    ParamEyeLSmile:['Левый прищур',0,1], ParamEyeRSmile:['Правый прищур',0,1],
    ParamMouthPucker:['Губы трубочкой',0,1], ParamMouthStretch:['Растяжение губ',0,1],
    ParamTongueOut:['Язык',0,1], ParamCheekPuff:['Надутые щёки',0,1]
  };
  const term=(parameter,op,value)=>({parameter,op,value});
  const templates=[
    ['Сон','sleep',null,650,[term('ParamAngleY','<=',-12),term('ParamEyeLOpen','<=',.18),term('ParamEyeROpen','<=',.18)]],
    ['Удивление','surprise',/^(surprise|удивление|изумление)$/i,130,[term('ParamEyeLWide','>=',.33),term('ParamEyeRWide','>=',.33)]],
    ['Открытый рот','sparkles',null,280,[term('ParamMouthOpenY','>=',.85)]],
    ['Злость','anger',/^(anger|angry|rage|злость|сердость|сердитый|агрессивный|ярость)$/i,230,[term('ParamBrowLAngle','<=',-.42),term('ParamBrowRAngle','<=',-.42)]],
    ['Смущение','blush',/^(shy|смущение)$/i,300,[term('ParamAngleY','<=',-8),term('ParamMouthForm','>=',.35)]],
    ['Плач','tears',/^(sad|до слёз|грусть|плач)$/i,400,[term('ParamMouthForm','<=',-.35),term('ParamBrowY','>=',.2)]],
    ['Симпатия','heart',null,350,[term('ParamMouthForm','>=',.65),term('ParamAngleY','>=',-5)]]
  ];
  const gestures={
    sleep:'Опустить голову и закрыть глаза', surprise:'Широко раскрыть глаза',
    sparkles:'Широко открыть рот', anger:'Нахмурить брови',
    blush:'Опустить голову с улыбкой',tears:'Поднять брови и опустить уголки губ',
    heart:'Широко улыбнуться'
  };
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
  const copy=obj=>JSON.parse(JSON.stringify(obj));
  const uses=(o,id)=>!!o&&Object.hasOwn(o,id);
  const channelMap=p=>new Map(p.parameters.map(q=>[q.id,q]));
  const sensorKeys=Object.keys(sensors);
  const sensorList=sensorKeys.map(id=>({id,name:sensors[id][0],min:sensors[id][1],max:sensors[id][2]}));
  function options(p,source){
    const map=channelMap(p);
    return source==='pose'?p.parameters:sensorList.map(s=>{
      const q=map.get(s.id);
      if(!q)return s;
      return {...s,min:Math.max(s.min,q.min),max:Math.min(s.max,q.max)};
    });
  }
  function preset(p,k){
    const [name,effect,re,hold_ms,tests]=templates[k];
    const expression=re?p.expressions?.find(e=>re.test(e.id)||re.test(e.name))?.id:'';
    const ranges=new Map(options(p,'camera').map(q=>[q.id,q]));
    const conditions=tests.map(t=>{
      const {min,max}=ranges.get(t.parameter);
      return {...t,value:clamp(t.value,min,max)};
    });
    return {id:crypto.randomUUID(),enabled:true,name,effect,expression:expression||'',clip:'',
      source:'camera',clip_mode:'once',hold_ms,release_ms:280,conditions};
  }
  function missing(p,r){
    if(r.expression&&!p.expressions?.some(e=>e.id===r.expression))return 'Выражение удалено. Выберите другое.';
    if(r.clip&&!uses(p.clips,r.clip))return 'Клип недоступен. Выберите другой.';
    for(const c of r.conditions){
      const available=r.source==='pose'?p.parameters.some(q=>q.id===c.parameter):uses(sensors,c.parameter);
      if(!available)return 'Назначьте параметр условия заново.';
    }
    return '';
  }
  // Eye openness normally rests at 1. Eye widening is a separate signal.
  // Some avatars do not have a parameter for a particular camera channel.
  function cameraInputs(mapped,raw,settings,neutral){
    if(!mapped)return {};
    if(!raw||typeof CaptureMap==='undefined')return mapped;
    return {...CaptureMap.map(raw,sensorList,{...settings,neutral,smoothing:0}),...mapped};
  }
  function matches(inputs,c){
    const x=inputs[c.parameter];
    return Number.isFinite(x)&&(c.op==='>='?x>=c.value:x<=c.value);
  }
  function clipFor(p,rule){
    if(!rule.clip||!uses(p.clips,rule.clip))return null;
    return p.active_clip===rule.clip?p:p.clips[rule.clip];
  }
  function sample(keys,t,value){
    if(keys.length<5)return Rig.sample(keys,t,value);
    // Recorded tracks can contain thousands of keys, and imported tracks may
    // be unsorted. Find just the two neighbours instead of sorting every frame.
    let a,b;
    for(const k of keys){
      if(k.time<=t&&(!a||k.time>a.time))a=k;
      if(k.time>=t&&(!b||k.time<b.time))b=k;
    }
    if(!a||!b||a===b)return (a||b).value;
    return Rig.sample([a,b],t,value);
  }
  function blendClip(base,clip,time,loop,label){
    const t=loop?time%clip.duration:Math.min(time,clip.duration);
    const fade=Math.min(.14,clip.duration*.22);
    const u=clamp(Math.min(t,clip.duration-t)/fade,0,1), weight=u*u*(3-2*u);
    const parameters=base.pose.parameters.map(q=>{
      const keys=clip.tracks[q.id];
      if(!keys?.length||/^MCP/i.test(base.sources.get(q.id)||''))return q;
      const v=sample(keys,t,q.value);
      base.sources.set(q.id,'Триггер · '+label);
      return {...q,value:q.value+(v-q.value)*weight};
    });
    base.pose={...base.pose,parameters};
  }
  class Machine {
    constructor(){this.reset()}
    reset(){
      this.states=new Map();this.clearManual();this.paused=false;
      this.active=[];this.overlays=[];
    }
    clearManual(){this.manual=null;this.external=null;}
    stop(){
      for(const s of this.states.values()){
        s.suppressed=true;s.running=false;s.since=null;s.clipStart=null;
      }
      this.clearManual();this.active=[];this.overlays=[];
    }
    fire(rule,time,duration){
      this.manual={rule,running:true,start:time,clipStart:time,until:time+duration};
    }
    tick(p,base,camera,now){
      const rules=p.triggers||[],expressions=[],overlays=[],active=[];
      const poseInputs=Object.fromEntries(base.pose.parameters.map(q=>[q.id,q.value]));
      let moving=false;
      if(this.manual&&(this.manual.until<=now||!rules.includes(this.manual.rule)))this.manual=null;
      const manual=this.manual;
      for(const id of this.states.keys())if(!rules.some(r=>r.id===id))this.states.delete(id);
      const order=manual?[...rules.filter(r=>r!==manual.rule),manual.rule]:rules;
      for(const r of order){
        let s=this.states.get(r.id);
        if(!s||s.rule!==r){
          s={rule:r,running:false,since:null,start:0,clipStart:null};
          this.states.set(r.id,s);
        }
        if(this.paused||missing(p,r)){this.states.delete(r.id);continue;}
        const source=r.source==='pose'?poseInputs:camera;
        const matched=r.enabled!==false&&r.conditions.every(c=>matches(source,c));
        if(!matched)s.suppressed=false;
        if(!s.suppressed&&matched!==s.running){
          if(s.since==null)s.since=now;
          const delay=(matched?r.hold_ms:r.release_ms)??0;
          if(now-s.since>=delay){
            s.running=matched;s.since=null;
            if(matched)s.start=s.clipStart=now;
          }else moving=true;
        }else s.since=null;
        // A temporary remote trigger has its own clock. Ending it does not
        // reset, suppress or restart any reaction driven by the camera.
        if(manual?.rule===r){s=manual;moving=true;}
        if(s.running){
          if(r.effect){overlays.push({name:r.effect,start:s.start});moving=true;}
          const expr=r.expression&&p.expressions?.find(e=>e.id===r.expression);
          // Manual overlays retain precedence over automated states.
          if(expr)expressions.push({...expr,kind:'state'});
        }
        const clip=clipFor(p,r), loop=r.clip_mode==='loop';
        if(s.clipStart!=null){
          const elapsed=(now-s.clipStart)/1000;
          if(!clip||(!loop&&elapsed>=clip.duration)||(loop&&!s.running))s.clipStart=null;
          else {blendClip(base,clip,elapsed,loop,r.name);moving=true;}
        }
        if(s.running||s.clipStart!=null)active.push(r.id);
      }
      if(this.external&&this.external.until<=now)this.external=null;
      if(this.external&&!this.paused){overlays.push(this.external);moving=true;}
      this.active=active;this.overlays=overlays;
      return {expressions,moving,live:active.length>0};
    }
  }

  const machine=new Machine();
  let ui=null, frameTime=0, panelState='', composite;
  function active(){return !!(machine.active.length||machine.external);}
  function status(){
    return {rules:copy(S.project?.triggers||[]),active:[...machine.active],paused:machine.paused,
            effects:Object.keys(effects),playing_effects:[...new Set(machine.overlays.map(o=>o.name))]};
  }
  function reset(){
    machine.reset();panelState='';ui=null;composite=null;
  }
  function syncControls(){
    const rules=S.project?.triggers||[],button=$('#open-triggers'),pause=$('#pause-triggers');
    const count=rules.filter(r=>r.enabled!==false).length;
    const token=[count,machine.paused,machine.active.length,!!machine.external,rules.length].join('/');
    if(button&&token!==panelState){
      panelState=token;
      button.textContent='Триггеры'+(count?' · '+count:'');
      button.classList.toggle('tr-active',active());
      if(pause){
        pause.hidden=!rules.length;
        pause.setAttribute('aria-pressed',String(machine.paused));
        pause.textContent=machine.paused?'Включить триггеры':'Пауза триггеров';
        pause.title=machine.paused?'Возобновить триггеры':'Приостановить все триггеры';
      }
      const clear=$('#release-emotions');
      if(clear)clear.disabled=!active()&&!LivePreview.activeIds().length;
    }
  }
  function release(){machine.stop();syncControls();LivePreview.request();return status();}
  function releaseManual(){
    machine.clearManual();
    if(S.project)LivePreview.current();
    LivePreview.request();return status();
  }
  function setPaused(enabled){
    if(typeof enabled!=='boolean')throw Error('Для паузы передайте true или false.');
    machine.paused=enabled;machine.stop();machine.states.clear();syncControls();LivePreview.request();return status();
  }
  function assertDuration(ms){
    if(machine.paused)throw Error('Триггеры приостановлены.');
    if(!Number.isInteger(ms)||ms<100||ms>15000)throw Error('Длительность от 100 до 15 000 мс.');
  }
  function fire(id,ms=2000){
    assertDuration(ms);
    const r=S.project.triggers?.find(t=>t.id===id);
    if(!r)throw Error('Триггер не найден.');
    const err=missing(S.project,r);if(err)throw Error(err);
    const now=performance.now();
    machine.fire(r,now,ms);LivePreview.current(now);LivePreview.request();
    return status();
  }
  function effect(name,ms=2000){
    if(name==='')machine.external=null;
    else{
      assertDuration(ms);
      if(typeof name!=='string'||!uses(effects,name))throw Error('Неизвестный эффект.');
      const start=performance.now();machine.external={name,start,until:start+ms};
    }
    LivePreview.current();LivePreview.request();return status();
  }
  function update(base,now=performance.now()){
    frameTime=now;
    const p=S.project;
    if(ui&&!ui.root.isConnected)ui=null;
    if(!p.triggers?.length&&!ui&&!machine.manual&&!machine.external&&!machine.states.size&&!machine.overlays.length){
      if(panelState!=='0/false/0/false/0')syncControls();
      return {expressions:[],moving:false,live:false};
    }
    const cap=typeof Capture==='undefined'?{}:Capture;
    const camera=cameraInputs(S.captureValues,cap.raw,cap.settings,cap.neutral);
    if(ui&&$('#dialog').open)ui.live(camera,base,now);
    const automatic=typeof StreamHost==='undefined'||StreamHost.allowRules();
    const effective=automatic?p:{...p,triggers:machine.manual?[machine.manual.rule]:[]};
    const result=machine.tick(effective,base,camera,now);
    syncControls();return result;
  }

  // Position the accents in model space so framing, capture and transparent
  // output share the same coordinates. Texture pixels are never changed.
  function anchors(p,deform){
    const faces=[],eyes=[],whites=[];
    // Alternate expressions may replace the whole eye. Follow the visible pair,
    // keeping their sockets stable through blinks and side-to-side gaze.
    const open=p.parameters.filter(q=>!/^ParamEye[LR]Open$/.test(q.id));
    for(const l of p.layers){
      if(!l.visible||l.mask_only)continue;
      const name=l.name||'', kind=l.role!==undefined?Avatar.head(l):HeadTurn.classify(name);
      const white=/(^|[.])(white|sclera)/i.test(l.id)||/белок|склер|\bsclera\b/i.test(name);
      const iris=white||/(^|[.])iris/i.test(l.id)||/(^|[.])iris$/i.test(l.role||'')||/радуж|\biris\b/i.test(name);
      if(kind!=='face'&&!iris)continue;
      if(Rig.opacity(l,iris?open:p.parameters)<.01)continue;
      const [x,y,w,h]=HeadTurn.bounds(deform(l));
      if(iris)(white?whites:eyes).push([x+w*.5,y+h*.5]);
      else faces.push({x,y,w,h});
    }
    const fallback=Math.min(p.width*.48,p.height*.35);
    const face=faces.sort((a,b)=>b.w*b.h-a.w*a.h)[0]||{x:(p.width-fallback)/2,y:p.height*.11,w:fallback,h:fallback};
    const cx=face.x+face.w*.5,cy=face.y+face.h*.51;
    const size=clamp(Math.min(face.w,face.h),p.width*.1,Math.min(p.width*.78,p.height*.78));
    const findPair=points=>{
      const near=points.filter(([x,y])=>Math.abs(x-cx)<size*.62&&Math.abs(y-cy)<size*.3).sort((a,b)=>a[0]-b[0]);
      return near.length&&near.at(-1)[0]-near[0][0]>size*.14?[near[0],near.at(-1)]:null;
    };
    const pair=findPair(whites)||findPair(eyes)||[[cx-size*.2,cy],[cx+size*.2,cy]];
    return {cx,cy,size,pair,top:face.y};
  }
  function drawEffect(g,name,t,a,w,h,index){
    const {cx,cy,size,pair,top}=a;
    const ink='#521b35',pearl='#fff6e1',gold='#ffcb6d';
    const wave=Math.sin(t*3);
    const stroke=(fill,border=ink,line=.036)=>{
      g.lineWidth=line;g.strokeStyle=border;g.stroke();g.fillStyle=fill;g.fill();
    };
    const oval=(x,y,r,fill)=>{
      g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=fill;g.fill();
    };
    function star(x,y,r,color){
      g.beginPath();g.moveTo(x,y-r);
      g.quadraticCurveTo(x+.1*r,y-.12*r,x+r*.85,y);
      g.quadraticCurveTo(x+.1*r,y+.12*r,x,y+r);
      g.quadraticCurveTo(x-.1*r,y+.12*r,x-r*.85,y);
      g.quadraticCurveTo(x-.1*r,y-.12*r,x,y-r);
      stroke(color,ink,.021);
    }
    g.save();g.lineCap='round';g.lineJoin='round';
    g.globalAlpha=Math.min(1,.2+t*8);
    if(name==='tears'||name==='blush'){
      for(const [i,[x,y]] of pair.entries()){
        g.save();g.translate(x,y);g.scale(size,size);
        if(name==='blush'){
          g.translate((i?1:-1)*.025,.11);
          g.rotate((pair[1][1]-pair[0][1])/size);
          g.scale(.135,.061);
          const blush=g.createRadialGradient(0,0,.03,0,0,1);
          blush.addColorStop(0,'#ff4968ac');blush.addColorStop(.68,'#ff607445');blush.addColorStop(1,'#ff607400');
          oval(0,0,1,blush);
          g.strokeStyle='#ffdad2ca';g.lineWidth=.067;g.beginPath();
          for(const d of [-.32,0,.32]){g.moveTo(d-.07,.15);g.lineTo(d+.04,-.15);}
          g.stroke();
        }else{
          const u=(t*.87+i*.4)%1;
          g.translate((i?1:-1)*(.042+.018*u),.064+.23*u*u);
          g.scale(.07,.07);g.globalAlpha*=Math.sin(u*Math.PI)**.6;
          g.beginPath();g.moveTo(0,-.52);g.bezierCurveTo(.12,-.3,.39,-.06,.39,.2);
          g.bezierCurveTo(.39,.73,-.39,.73,-.39,.2);g.bezierCurveTo(-.39,-.06,-.12,-.3,0,-.52);
          stroke('#8de0fff0','#31577b',.07);oval(-.12,.15,.1,'#eeffff');
        }
        g.restore();
      }
    }else{
      const k=size*.52,side=index%2?-1:1;
      const x=clamp(cx+side*size*.43,k*.55,w-k*.55);
      const y=clamp(top-size*.05+k*.04*wave+(index>=2?size*.33:0),k*.58,h-k*.58);
      g.translate(x,y);g.scale(k,k);g.rotate(side*(.08+.035*wave));
      if(name==='sleep'){
        oval(-.34,.34,.042,ink);oval(-.34,.34,.029,pearl);
        oval(-.24,.26,.061,ink);oval(-.24,.26,.047,pearl);
        g.beginPath();g.moveTo(-.28,.17);g.bezierCurveTo(-.53,.17,-.50,-.13,-.30,-.14);
        g.bezierCurveTo(-.26,-.38,.03,-.39,.105,-.23);
        g.bezierCurveTo(.26,-.29,.37,-.19,.35,-.07);
        g.bezierCurveTo(.55,.02,.43,.24,.25,.19);
        g.bezierCurveTo(.19,.28,-.04,.26,-.09,.18);
        g.bezierCurveTo(-.15,.22,-.23,.22,-.28,.17);
        stroke('#fff5fe','#604569',.036);
        for(let i=0;i<3;i++){
          const u=(t*.34+i/3)%1;
          g.save();g.translate(-.34+.67*u,.075-.22*u+.033*Math.sin(u*6+t*3));
          g.rotate(-.27+u*.36);g.scale(.115+.126*u,.115+.126*u);
          g.globalAlpha*=Math.min(1,Math.sin(u*Math.PI)*2.1);
          g.lineWidth=.18;g.strokeStyle='#614378';g.beginPath();g.moveTo(-.31,-.42);g.lineTo(.31,-.42);
          g.lineTo(-.31,.42);g.lineTo(.31,.42);g.stroke();g.restore();
        }
      }else if(name==='heart'){
        const s=.87+.1*Math.sin(t*6);g.scale(s,s);g.rotate(-.23);
        g.beginPath();g.moveTo(0,.37);
        g.bezierCurveTo(-.17,.23,-.52,-.04,-.32,-.26);
        g.bezierCurveTo(-.22,-.38,-.06,-.31,0,-.21);
        g.bezierCurveTo(.06,-.31,.22,-.38,.32,-.26);
        g.bezierCurveTo(.52,-.04,.17,.23,0,.37);
        stroke('#ff536e',pearl,.055);oval(-.19,-.17,.054,'#ffe0cc');
        star(.36,-.28,.12,gold);
      }else if(name==='anger'){
        const size=.92+.075*Math.sin(t*12);g.scale(size,size);g.rotate(-.14);
        for(let i=0;i<4;i++){
          g.rotate(Math.PI/2);g.beginPath();g.moveTo(.085,.35);
          g.quadraticCurveTo(.01,.01,.35,.085);
          g.quadraticCurveTo(.15,.16,.085,.35);
          stroke('#ff464d','#fff3dc',.038);
        }
      }else if(name==='surprise'){
        g.rotate(.22);g.beginPath();g.roundRect(-.084,-.39,.17,.45,.07);stroke(gold,ink,.062);
        oval(0,.208,.112,ink);oval(0,.208,.082,gold);
        star(-.29,-.17,.125,pearl);star(.24,.065,.09,pearl);
      }else if(name==='sparkles'){
        for(let i=0;i<6;i++){
          const angle=Math.PI*2*i/6+t*.36,size=.087+.067*(1+Math.sin(4*t+i*.8))*.5;
          star(.32*Math.cos(angle),.32*Math.sin(angle),size,i%2?gold:pearl);
        }
      }
    }
    g.restore();
  }
  function paintEffects(g,pose,deform,overlays,now){
    if(!overlays.length)return;
    const a=anchors(pose,deform),shown=new Set();
    let i=0;
    for(const o of overlays){
      if(shown.has(o.name))continue;
      shown.add(o.name);
      drawEffect(g,o.name,Math.max(0,now-o.start)/1000,a,pose.width,pose.height,i);
      if(!['blush','tears'].includes(o.name))i++;
    }
  }
  function drawIcon(canvas,name){
    const g=canvas.getContext('2d');
    const a={cx:-23,size:192,top:56};
    // Close-up crops of the cheek effects, using the very same paths as on air.
    if(name==='tears'){a.size=560;a.pair=[[56,-15],[46,-34]];}
    if(name==='blush'){g.scale(1,1.5);a.size=200;a.pair=[[36,15],[76,15]];}
    drawEffect(g,name,.37,a,112,112,0);
  }
  function decorate(scene,pose,deform){
    if(!machine.overlays.length)return scene;
    composite??=document.createElement('canvas');
    if(composite.width!==scene.width||composite.height!==scene.height){
      composite.width=scene.width;composite.height=scene.height;
    }
    const g=composite.getContext('2d');
    g.clearRect(0,0,scene.width,scene.height);
    g.drawImage(scene,0,0);
    g.save();
    g.scale(scene.width/pose.width,scene.height/pose.height);
    paintEffects(g,pose,deform,machine.overlays,frameTime);
    g.restore();
    return composite;
  }

  function issue(p,r,allowStale=false){
    if(typeof r.name!=='string'||!r.name.trim()||r.name.length>80)return 'Введите название правила.';
    if(!r.expression&&!r.clip&&!r.effect)return 'Выберите выражение, клип или эффект.';
    if([r.hold_ms,r.release_ms].some(v=>!Number.isInteger(v)||v<0||v>10000))
      return 'Укажите целую задержку от 0 до 10 000 мс.';
    const absent=missing(p,r);if(absent&&r.enabled&&!allowStale)return absent;
    for(const c of r.conditions){
      const q=options(p,r.source).find(q=>q.id===c.parameter);
      if(!Number.isFinite(c.value)||Math.abs(c.value)>10000)return 'Введите числовой порог.';
      if(q&&r.enabled&&!allowStale&&(c.value<q.min||c.value>q.max))return 'Порог «'+q.name+'» должен быть от '+q.min+' до '+q.max+'.';
    }
    return '';
  }

  // The remote editor accepts the same JSON as studio.triggers. Existing links
  // can be missing after another edit; a newly linked asset must exist.
  function validate(rules,p=S.project){
    if(!Array.isArray(rules)||rules.length>maxRules)throw Error('Можно настроить до 32 триггеров.');
    const ids=new Set(),allowed=new Set(['id','name','conditions',...Object.keys(defaults)]);
    const valid=(v,n)=>typeof v==='string'&&v.length<=n&&!!v.trim();
    for(const input of rules){
      if(!input||typeof input!=='object'||Object.keys(input).some(k=>!allowed.has(k)))
        throw Error('Некорректный формат триггера.');
      const r={...defaults,...input};
      if(!valid(r.id,100)||ids.has(r.id))throw Error('Нужен уникальный идентификатор триггера.');
      ids.add(r.id);
      if(typeof r.enabled!=='boolean'||!['camera','pose'].includes(r.source)||
         !['once','loop'].includes(r.clip_mode)||typeof r.effect!=='string'||(r.effect&&!uses(effects,r.effect))||
         [r.clip,r.expression].some(v=>v!==''&&!valid(v,100)))throw Error('Проверьте источник и действия триггера.');
      if(!Array.isArray(r.conditions)||!r.conditions.length||r.conditions.length>maxTerms||
         r.conditions.some(c=>!c||Object.keys(c).length!==3||!valid(c.parameter,80)||!['<=','>='].includes(c.op)))
        throw Error('Нужно от одного до шести условий с параметром, сравнением и порогом.');
      const original=p.triggers?.find(t=>t.id===r.id);
      const same=original&&JSON.stringify(original)===JSON.stringify(input);
      const why=issue(p,r,same);
      if(why)throw Error(why);
    }
    return rules;
  }

  function open(){
    const p=S.project;
    if(!p)return;
    const draft=(p.triggers||[]).map(r=>({...defaults,...copy(r)}));
    const baseline=JSON.stringify(p.triggers||[]);
    let selected=draft.length?0:-1,previewId=0;
    modal('Триггеры',`<div class="tr-editor">
      <aside class="tr-library">
        <h3>Мои правила <small id="tr-count"></small></h3>
        <div id="tr-list"></div>
        <div class="tr-add">
          <button type="button" class="wide" id="tr-new">＋ Новое правило</button>
          <label for="tr-template">Готовые реакции</label>
          <select id="tr-template">${templates.map(([name],i)=>`<option value="${i}">${name}</option>`).join('')}</select>
          <button class="wide" id="tr-insert">Добавить из набора</button>
          <button class="wide quiet" id="tr-pack">Добавить весь набор</button>
        </div>
      </aside>
      <section id="tr-rule"></section>
      <footer class="tr-footer"><span id="tr-message" role="status"></span>
        <button id="tr-cancel">Отмена</button>
        <button class="primary" id="tr-apply">Сохранить</button>
      </footer></div>`,{keepPlaying:true});
    const root=$('.tr-editor'),rule=()=>draft[selected],side=$('#tr-list'),edit=$('#tr-rule');
    const message=(s,error=false)=>{const a=$('#tr-message',root);a.textContent=s;a.classList.toggle('tr-error',error)};
    const dropdown=(values,current)=>{
      const list=[...values];if(current&&!list.some(([id])=>id===current))list.unshift([current,'Недоступно · '+current]);
      return list.map(([id,n])=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(n)}</option>`).join('');
    };
    function renderList(){
      $('#tr-count').textContent=draft.length+' / '+maxRules;
      root.classList.toggle('tr-welcome',!draft.length);
      side.innerHTML=draft.map((r,i)=>`<button data-rule="${i}" aria-pressed="${i===selected}">
        <i class="${r.enabled?'on':''}"></i><span>${esc(r.name||'Новое правило')}</span></button>`).join('')||
        '<p>Здесь появятся ваши триггеры.</p>';
      for(const b of $$('[data-rule]',side))b.onclick=()=>{selected=+b.dataset.rule;render()};
      $('#tr-new').disabled=$('#tr-insert').disabled=draft.length>=maxRules;
    }
    function renderTerms(){
      last=-Infinity;
      const r=rule(),opts=options(p,r.source),host=$('#tr-conditions');
      host.innerHTML=r.conditions.map((c,i)=>{
        const q=opts.find(q=>q.id===c.parameter);
        return `<div class="tr-term" data-term="${i}">
          <span>${i===0?'Если':'И'}</span>
          <select class="tr-param" aria-label="Параметр ${i+1}">${dropdown(opts.map(q=>[q.id,q.name]),c.parameter)}</select>
          <select class="tr-op" aria-label="Сравнение ${i+1}">${dropdown([['>=','≥'],['<=','≤']],c.op)}</select>
          <input class="tr-value" aria-label="Порог ${i+1}" type="number" step="any" min="${q?.min??-10000}" max="${q?.max??10000}" value="${esc(c.value)}">
          <output aria-label="Сейчас ${i+1}">—</output>
          <button class="tr-minus" aria-label="Удалить условие ${i+1}" ${r.conditions.length===1?'disabled':''}>×</button></div>`;
      }).join('');
      $('#tr-and').disabled=r.conditions.length>=maxTerms;
      for(const row of $$('.tr-term',host)){
        const i=+row.dataset.term,c=r.conditions[i],num=$('.tr-value',row);
        $('.tr-param',row).onchange=e=>{
          c.parameter=e.target.value;
          const q=opts.find(q=>q.id===c.parameter);
          c.value=Number(((q.max+q.min)*.5).toFixed(4));renderTerms();
        };
        $('.tr-op',row).onchange=e=>{c.op=e.target.value;last=-Infinity;LivePreview.request()};
        num.oninput=()=>{c.value=num.valueAsNumber;last=-Infinity;LivePreview.request()};
        $('.tr-minus',row).onclick=()=>{r.conditions.splice(i,1);renderTerms()};
      }
      LivePreview.request();
    }
    function drawStill(){
      previewId++;
      const canvas=$('#tr-preview',root);if(!canvas||!renderer)return;
      const ctx=canvas.getContext('2d'),r=rule(),token=previewId;
      const clip=clipFor(p,r),hasClip=!!clip,expr=p.expressions?.find(e=>e.id===r.expression);
      const duration=hasClip?Math.min(clip.duration,5):2.6;
      // This separate rehearsal canvas never writes to the stream or recording.
      const source={...p,parameters:p.parameters.map(q=>({...q,value:q.default}))};
      function paint(seconds){
        if(!p.layers.length)return;
        const base={pose:source,sources:new Map()};
        if(hasClip)blendClip(base,clip,seconds,false,r.name);
        let pose=base.pose;
        if(expr){
          const transitions=new EmotionTransition();
          pose=transitions.evaluate(base,[{...expr,fade_in_ms:0}],0).pose;
        }
        const ev=Rig.evaluator(pose),a=anchors(pose,ev);
        const scale=hasClip?Math.min(canvas.width/p.width,canvas.height/p.height):
          Math.min(canvas.width/(a.size*1.94),canvas.height/(a.size*1.9));
        const dx=canvas.width*.5-scale*(hasClip?p.width*.5:a.cx);
        const dy=canvas.height*.5-scale*(hasClip?p.height*.5:a.cy-a.size*.14);
        const frame=renderer.render({...pose,width:canvas.width,height:canvas.height},S.images,
          l=>ev(l).map(([x,y])=>[x*scale+dx,y*scale+dy]));
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(frame,0,0);
        if(r.effect){
          ctx.save();ctx.translate(dx,dy);ctx.scale(scale,scale);
          drawEffect(ctx,r.effect,seconds,a,pose.width,pose.height,0);ctx.restore();
        }
      }
      paint(Math.min(.64,duration*.55));
      const test=$('#tr-test',root);
      test.disabled=!p.layers.length;test.textContent='Проверить';
      test.onclick=()=>{
        if(issue(p,r)){message(issue(p,r),true);return;}
        const start=performance.now();let last=-Infinity;
        test.disabled=true;test.textContent='Проба…';
        const frame=time=>{
          if(token!==previewId||!root.isConnected||!$('#dialog').open||p!==S.project)return;
          const seconds=(time-start)/1000;
          if(seconds>duration){test.disabled=false;test.textContent='Проверить';return;}
          if(time-last>65){last=time;paint(Math.max(0,seconds))}
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      };
    }
    function render(){
      previewId++;renderList();message('');
      if(!rule()){
        edit.innerHTML=`<div class="tr-empty"><h3>Свяжите жест с реакцией</h3>
          <p>Выберите готовую реакцию для камеры. Вы сможете настроить условия, добавить выражение лица и анимацию.</p>
          <div class="tr-starters">${templates.map(([name,e],i)=>`<button data-preset="${i}">
            <canvas width="112" height="112" aria-hidden="true"></canvas>
            <span><strong>${name}</strong><small>${gestures[e]}</small></span></button>`).join('')}</div></div>`;
        for(const b of $$('[data-preset]',edit)){
          drawIcon($('canvas',b),templates[+b.dataset.preset][1]);
          b.onclick=()=>insert(+b.dataset.preset);
        }
        return;
      }
      const r=rule();
      edit.innerHTML=`<div class="tr-name">
        <input aria-label="Название триггера" id="tr-name" type="text" maxlength="80" placeholder="Название реакции" value="${esc(r.name)}">
        <label><input id="tr-enabled" type="checkbox" ${r.enabled?'checked':''}> Включён</label>
        <button id="tr-delete" class="danger">Удалить</button>
      </div>
      <div class="tr-when">
        <h3>Условия</h3>
        <select id="tr-source" aria-label="Источник условий">
          ${dropdown([['camera','Камера'],['pose','Поза до эффектов']],r.source)}
        </select>
        <output id="tr-reading" role="status"></output>
      </div>
      <div id="tr-conditions"></div>
      <button id="tr-and">＋ И ещё условие</button>
      <div class="tr-pair">
        <label title="Как долго все условия должны выполняться до начала реакции">Удерживать, мс<input type="number" id="tr-hold" min="0" max="10000" value="${esc(r.hold_ms)}"></label>
        <label title="Сколько ждать после того, как перестало выполняться хотя бы одно условие">Снять через, мс<input type="number" id="tr-release" min="0" max="10000" value="${esc(r.release_ms)}"></label>
      </div>
      <div class="tr-then">
        <div>
        <h3>Реакция</h3>
        <label>Выражение<select id="tr-expression">${dropdown([['','Без выражения'],...(p.expressions||[]).map(e=>[e.id,e.name])],r.expression)}</select></label>
        <label>Эффект<select id="tr-effect">${dropdown([['','Без эффекта'],...Object.entries(effects)],r.effect)}</select></label>
        <label>Клип<select id="tr-clip">${dropdown([['','Без клипа'],...Object.keys(p.clips||{}).map(k=>[k,k])],r.clip)}</select></label>
        <label id="tr-repeat" ${r.clip?'':'hidden'}>Воспроизведение<select id="tr-mode">${dropdown([['once','Один раз до конца'],['loop','Пока выполнены условия']],r.clip_mode)}</select></label>
        </div>
        <div class="tr-screen"><canvas id="tr-preview" width="374" height="308" aria-label="Локальная проба реакции"></canvas><button id="tr-test">Проверить</button></div>
      </div>
      <p class="tr-note">Все условия должны совпасть одновременно. Проба показывает только реакцию и не передаётся в эфир.</p>`;
      renderTerms();
      $('#tr-name').oninput=e=>{r.name=e.target.value;renderList()};
      $('#tr-enabled').onchange=e=>{r.enabled=e.target.checked;renderList();LivePreview.request()};
      $('#tr-delete').onclick=()=>{draft.splice(selected,1);selected=Math.min(selected,draft.length-1);render()};
      $('#tr-source').onchange=e=>{
        r.source=e.target.value;renderTerms();
        message(r.source==='pose'?'Учитываются холст, анимация, камера и микрофон до наложения выражений.':'Для проверки условий включите камеру в эфире.');
      };
      $('#tr-and').onclick=()=>{
        const opts=options(p,r.source),q=opts.find(q=>!r.conditions.some(c=>c.parameter===q.id))||opts[0];
        if(!q)return message('Сначала создайте параметр в модели.',true);
        r.conditions.push(term(q.id,'>=',Number(((q.min+q.max)*.5).toFixed(4))));renderTerms();
      };
      $('#tr-hold').oninput=e=>r.hold_ms=e.target.valueAsNumber;
      $('#tr-release').oninput=e=>r.release_ms=e.target.valueAsNumber;
      for(const key of ['expression','effect','clip','mode'])$('#tr-'+key).onchange=e=>{
        r[key==='mode'?'clip_mode':key]=e.target.value;
        $('#tr-repeat').hidden=!r.clip;drawStill();message(missing(p,r),true);
      };
      drawStill();message(missing(p,r),true);
    }
    function insert(k){
      if(draft.length>=maxRules)return message('Можно настроить до 32 триггеров.',true);
      const r=preset(p,k===null?2:k);
      if(k===null){r.name='Новое правило';r.expression='';r.effect='';}
      draft.push(r);selected=draft.length-1;render();
      if(k===null)$('#tr-name').select();
    }
    $('#tr-cancel').onclick=closeModal;
    $('#tr-new').onclick=()=>insert(null);
    $('#tr-insert').onclick=()=>insert(+$('#tr-template').value);
    $('#tr-pack').onclick=()=>{
      const added=templates.map((_,k)=>preset(p,k)).filter(r=>!draft.some(d=>d.name===r.name));
      if(!added.length)return message('Набор уже добавлен.');
      if(draft.length+added.length>maxRules)return message('Недостаточно места для всего набора.',true);
      selected=draft.length;draft.push(...added);render();
      message('Добавлено правил — '+added.length+'. Пороги можно изменить под свою мимику.');
    };
    $('#tr-apply').onclick=safely(()=>{
      if(S.project!==p||baseline!==JSON.stringify(p.triggers||[]))return message('Правила изменились. Откройте настройки заново.',true);
      for(const [i,r] of draft.entries()){
        const old=p.triggers?.find(t=>t.id===r.id);
        const why=issue(p,r,old&&JSON.stringify({...defaults,...old})===JSON.stringify(r));
        if(why){selected=i;render();return message(why,true)}
        r.name=r.name.trim();
      }
      ui=null;previewId++;
      if(JSON.stringify(draft)!==baseline){
        change(()=>{p.triggers=copy(draft)});
        machine.stop();machine.states.clear();panelState='';
      }
      closeModal();syncControls();LivePreview.request();
    });
    let last=-Infinity;
    function live(camera,base,now){
      const r=rule();if(!r||now-last<65)return;
      last=now;
      const inputs=r.source==='pose'?Object.fromEntries(base.pose.parameters.map(q=>[q.id,q.value])):camera;
      let waiting=false,matched=true;
      for(const row of $$('.tr-term',root)){
        const c=r.conditions[+row.dataset.term],value=inputs[c.parameter],ok=matches(inputs,c);
        if(!Number.isFinite(value))waiting=true;
        if(!ok)matched=false;
        row.classList.toggle('tr-hit',ok);
        $('output',row).textContent=Number.isFinite(value)?Number(value.toFixed(2)):'—';
      }
      const out=$('#tr-reading',root);
      out.textContent=waiting?(r.source==='camera'?'Жду камеру':'Нет сигнала'):matched?'Совпадение':'Нет совпадения';
      out.classList.toggle('tr-hit',matched);
    }
    ui={root,live};
    $('#dialog').addEventListener('close',()=>{
      if(ui?.root===root)ui=null;
      previewId++;
    },{once:true});
    render();
  }
  function init(){
    const button=$('#open-triggers');
    if(!button)return;
    button.onclick=open;
    if(!$('#pause-triggers')){
      const pause=document.createElement('button');
      pause.id='pause-triggers';pause.hidden=true;
      pause.onclick=()=>setPaused(!machine.paused);
      button.after(pause);
    }
  }
  return {init,reset,update,decorate,open,active,release,releaseManual,status,fire,effect,setPaused,validate,
    Machine,templates,preset,missing,cameraInputs,issue,anchors};
})();
if(typeof module!=='undefined')module.exports=Reactions;
