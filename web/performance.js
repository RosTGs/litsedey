'use strict';
const PerformanceRig=(()=>{
  let mic,record,stage,last=null,physics=null,previous,revision=-1,remainder=0,until=0,requestId=0;
  const micActive=()=>!!mic,streaming=()=>!!stage,settling=t=>t<until;
  const busy=()=>!!(record||mic||settling(performance.now()));
  function player(on){
    document.body.classList.toggle('player',on);
    $('#ws-screen').textContent=on?'Редактор':'Плеер';
    $('#ws-toggle-play').hidden=!on;
    for(const el of $$('.topbar,.sidebar,.canvas-toolbar,.canvas-shell,.timeline,.inspector'))el.inert=on;
    Theatre.player(on);LivePreview.request();
  }
  function mute(){
    requestId++;
    if(mic){
      mic.stream.getTracks().forEach(t=>t.stop());mic.audio.close();mic=null;
    }
    $('#ws-mic').setAttribute('aria-pressed','false');$('#ws-mic').textContent='Микрофон';
  }
  async function toggleMic(){
    if(mic){mute();LivePreview.request();return;}
    if(!S.project.parameters.some(q=>q.id==='ParamMouthOpenY'))throw Error('Нет параметра открытия рта.');
    if(!navigator.mediaDevices)throw Error('Микрофон недоступен в этом окне.');
    const id=++requestId,audio=new AudioContext(),btn=$('#ws-mic');btn.disabled=true;
    let stream;
    try{
      await audio.resume();stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(id!==requestId){stream.getTracks().forEach(t=>t.stop());await audio.close();return;}
      const analyser=audio.createAnalyser();analyser.fftSize=1024;
      const source=audio.createMediaStreamSource(stream);source.connect(analyser);
      mic={audio,source,stream,analyser,data:new Float32Array(analyser.fftSize),value:0};
      stream.getAudioTracks()[0].onended=mute;
      btn.setAttribute('aria-pressed','true');btn.textContent='Выключить микрофон';LivePreview.request();
    }catch(e){stream?.getTracks().forEach(t=>t.stop());await audio.close();throw e;}
    finally{btn.disabled=false;}
  }
  function voice(base){
    if(!mic)return;
    mic.analyser.getFloatTimeDomainData(mic.data);
    const rms=Math.sqrt(mic.data.reduce((s,x)=>s+x*x,0)/mic.data.length);
    const v=Math.max(0,Math.min(1,(rms-.014)*9));
    mic.value+=(v-mic.value)*(v>mic.value?.7:.22);
    base.pose.parameters=base.pose.parameters.map(q=>{
      if(q.id!=='ParamMouthOpenY')return q;
      const value=q.default+mic.value*(q.max-q.default);
      if(value<q.value)return q;
      base.sources.set(q.id,'Микрофон');return {...q,value};
    });
  }
  function clearPhysics(){
    last=null;until=0;physics=null;revision=-1;previous=null;remainder=0;
  }
  function step(result,now){
    const p=result.pose;
    if(!S.physicsPreview||!p.physics?.length){clearPhysics();return;}
    const current=Object.fromEntries(p.parameters.map(q=>[q.id,q.value]));
    if(revision!==S.revision||last===null||now-last>500||now<last){
      physics=new SpringSystem(p);
      for(const s of physics.state)if(s.g.angular_particle){
        s.angular=angularStep(p,s.g);s.odd=false;
      }
      physics.tick(current,true);
      revision=S.revision;last=now;remainder=0;previous=current;
    }
    const span=(now-last)*.12,start=remainder;
    last=now;remainder+=span;
    const ticks=Math.floor(remainder+1e-9);remainder=Math.max(0,remainder-ticks);
    const values={};
    for(let i=0;i<ticks;i++){
      const u=Math.min(1,(i+1-start)/Math.max(span,1e-9));
      for(const id of physics.inputs)values[id]=previous[id]+(current[id]-previous[id])*u;
      physics.tick(values);
      for(const s of physics.state)if(s.angular){
        s.odd=!s.odd;if(s.odd)s.offset=s.angular(values[s.g.input]);
      }
    }
    previous=current;
    const updates=new Map();
    for(const s of physics.state){
      const {g,out,offset}=s;
      if((s.driver?.d.mode!=='wave'&&Math.abs((s.previous??0)-offset)>.0001)||Math.abs(s.v)>.002||result.moving)until=now+420;
      s.previous=offset;
      updates.set(out.id,s.angular?offset:SpringSystem.add(out,current[out.id],offset));
      result.sources.set(out.id,'Физика');
    }
    result.pose={...p,parameters:p.parameters.map(q=>updates.has(q.id)?{...q,value:updates.get(q.id)}:q)};
  }

  // A slider changes only the authored input. Keep the simulated response
  // on the live canvas and preserve velocities as the slider fires revisions.
  function manualInput(id,edit){
    const p=S.project;
    if(!S.physicsPreview||S.playing||S.gesturePose||S.captureValues||mic||record||
       (!p.physics?.some(g=>g.enabled!==false&&(g.inputs??[{id:g.input}]).some(ch=>ch.id===id))&&!Flex.collect(p).some(({d})=>d.mode==='ik'&&d.axes.includes(id)))){
      edit();return;
    }
    const now=performance.now();
    if(!settling(now)||revision!==S.revision||last===null||now-last>500){
      clearPhysics();
      step({pose:p,sources:new Map()},now);
    }
    edit();
    revision=S.revision;
    until=now+450;
  }

  function begin(){
    if(record)return finish();
    if(!S.project.layers.length)throw Error('Сначала откройте аватар.');
    const skip=new Set(S.physicsPreview?(S.project.physics||[]).filter(g=>g.enabled!==false).map(g=>g.output):[]);
    const ids=S.project.parameters.filter(q=>!skip.has(q.id)).map(q=>q.id);
    record={start:performance.now(),duration:0,tracks:Object.fromEntries(ids.map(id=>[id,[]])),max:Math.min(15,Math.floor(19800/Math.max(1,ids.length)/24))};
    $('#ws-record').setAttribute('aria-pressed','true');LivePreview.request();
  }
  function sample(pose){
    if(!record)return;
    const r=record,t=Math.min(r.max,(performance.now()-r.start)/1000);
    if(r.hasFrame&&t<r.duration+1/24&&t<r.max)return;
    for(const q of pose.parameters)r.tracks[q.id]?.push({time:t,value:Math.min(q.max,Math.max(q.min,q.value)),interpolation:'linear'});
    r.hasFrame=true;r.duration=t;$('#ws-record').textContent='Стоп · '+t.toFixed(1)+' / '+r.max+' с';
    if(t>=r.max)finish().catch(e=>toast(e.message,true));
  }
  function off(){
    record=null;$('#ws-record').setAttribute('aria-pressed','false');$('#ws-record').textContent='Записать позы';
  }
  async function finish(){
    const r=record;off();
    if(r.duration<.1)return;
    const tracks=Object.fromEntries(Object.entries(r.tracks).filter(([id,t])=>t.length&&S.project.parameters.some(q=>q.id===id)));
    stop();S.time=0;
    change(()=>Avatar.appendClip(S.project,'Выступление',tracks,r.duration,true));await save();
    toast('Параметры сохранены в клипе «'+S.project.active_clip+'». Видео и звук не записывались.');
  }
  async function present(scene){
    const s=stage;
    if(!s||s.pending||performance.now()-s.time<50)return;
    s.pending=true;s.time=performance.now();
    try{
      const scale=Math.min(1,1080/Math.max(scene.width,scene.height));
      s.c.width=Math.round(scene.width*scale);s.c.height=Math.round(scene.height*scale);
      s.c.getContext('2d').drawImage(scene,0,0,s.c.width,s.c.height);
      const blob=await new Promise(resolve=>s.c.toBlob(resolve));
      const frame=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(blob);});
      if(stage===s)await api('stage',{key:s.key,frame});
    }catch(e){if(stage===s){stopStage();toast('Передача прервана. '+e.message,true);}}
    finally{s.pending=false;}
  }
  function stopStage(){
    if(!stage)return;
    const s=stage;stage=null;clearInterval(s.timer);
    api('stage',{key:s.key}).catch(()=>{});$('#ws-obs').setAttribute('aria-pressed','false');
  }
  function output(){
    modal('Вывод в OBS',`<div class="obs-setup">
      <div id="ws-url"></div><ol><li>В OBS нажмите «＋» в источниках и выберите «Браузер».</li>
      <li>Вставьте локальную ссылку в поле URL. Оставьте «Лицедей» открытым на этом компьютере.</li></ol>
      <p class="hint">По умолчанию фон прозрачный. Чтобы передать его, выберите «Сцена и свет → Фон → Передавать фон в OBS». До 1080 пикселей по длинной стороне и 20 кадров/с.</p>
      <details><summary>Захват через отдельное окно</summary>
      <p>Выберите в OBS захват окна «Лицедея».</p><button id="native-output">Открыть окно для OBS</button></details></div>`,{keepPlaying:true});
    $('#native-output').onclick=()=>{closeModal();$('#stream-output').click()};
    const refresh=()=>{
      $('#ws-url').innerHTML=stage?'<input readonly style="width:100%" id="ws-link"><div class="ws-row"><button id="ws-copy">Скопировать</button><button id="ws-end">Остановить</button></div>':'<button id="ws-share" class="primary">Создать и скопировать ссылку</button>';
      if(stage){
        $('#ws-link').value=location.origin+'/obs.html#'+stage.key;
        $('#ws-copy').onclick=async e=>{
          const b=e.currentTarget,field=$('#ws-link');field.focus();field.select();
          try{await navigator.clipboard.writeText(field.value)}catch{
            if(!document.execCommand('copy')){b.textContent='Нажмите ⌘C';return}
          }
          b.textContent='Скопировано';
        };
        $('#ws-end').onclick=()=>{stopStage();refresh();};
      }else $('#ws-share').onclick=()=>{
        stage={key:crypto.randomUUID(),time:0,c:document.createElement('canvas'),timer:setInterval(()=>LivePreview.request(),250)};
        $('#ws-obs').setAttribute('aria-pressed','true');LivePreview.request();refresh();$('#ws-copy').click();
      };
    };refresh();
  }
  function reset(){mute();off();stopStage();clearPhysics();}
  function init(){
    $('#ws-screen').onclick=()=>player(!document.body.classList.contains('player'));
    $('#ws-toggle-play').onclick=play;
    $('#ws-mic').onclick=safely(toggleMic);
    $('#ws-record').onclick=safely(begin);
    $('#ws-obs').onclick=output;
    window.addEventListener('pagehide',reset);
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&mic){mute();LivePreview.request();}});
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#dialog').open&&document.body.classList.contains('player'))player(false);});
  }
  return {manualInput,clearPhysics,busy,voice,micActive,init,reset,step,sample,present,streaming,settling,player};
})();
