'use strict';
// Enrolment stores only local feature vectors. No waveform or chat text enters
// a document, its undo stack, the editor API or the OBS source.
const StreamWords=(()=>{
  let engine,items=[],learning=null,timer,loaded='',last=-Infinity;
  const normalize=text=>text.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
  const say=text=>$('#word-state').textContent=text;
  function cancel(){
    clearTimeout(timer);learning=null;engine?.clear();
    $('#word-learn').textContent=StreamHost.ai()?'Добавить фразу':'Запомнить голос';
    $('#word-text').disabled=$('#word-action').disabled=false;
  }
  function save(){
    try{localStorage.setItem(loaded,JSON.stringify(items))}
    catch{say('Не удалось сохранить команды. Они действуют до смены окна.')}
  }
  function draw(){
    const list=$('#word-list');list.replaceChildren();
    for(const entry of items){
      const row=document.createElement('div'),run=document.createElement('button'),remove=document.createElement('button');
      row.className='word-entry';run.type=remove.type='button';
      run.textContent=entry.name+' · '+(StreamHost.label(entry.action)||'Действие недоступно');
      run.title='Проверить команду';run.disabled=!StreamHost.label(entry.action);
      run.onclick=()=>StreamHost.perform(entry.action);
      remove.textContent='×';remove.setAttribute('aria-label','Удалить команду '+entry.name);
      remove.onclick=()=>{items=items.filter(c=>c!==entry);draw();say('Команда удалена.');save()};
      row.append(run,remove);list.append(row);
    }
  }
  function sync(){
    if(!engine||!S.project)return;
    const ai=StreamHost.ai(),key='litsedey.words.1.'+S.project.id+(ai?'.ai':'.human');
    if(loaded!==key){
      cancel();loaded=key;last=-Infinity;items=[];
      try{
        const data=JSON.parse(localStorage.getItem(key));
        if(Array.isArray(data))items=data.filter(x=>typeof x?.name==='string'&&typeof x.action==='string'&&(ai||x.template)).slice(0,8);
      }catch{}
      $('#word-help').textContent=ai?'Запускайте действие при совпадении фразы в тексте реплики из MCP.':
        'Включите микрофон. Нажмите «Запомнить голос», произнесите команду отдельно и сделайте паузу. До 8 образцов хранятся на устройстве без исходного звука.';
      $('#word-text').value='';say('');
    }
    draw();
  }
  function add(entry){
    cancel();
    items=items.filter(item=>normalize(item.name)!==normalize(entry.name));
    items.push(entry);draw();$('#word-text').value='';
    say('Готово. «'+entry.name+'» запускает действие.');save();
  }
  function listen(){
    if(learning){cancel();say('Обучение отменено.');return}
    const name=$('#word-text').value.trim(),action=$('#word-action').value;
    if(!normalize(name)||!action){say('Укажите фразу и действие.');return}
    if(items.length>=8&&!items.some(x=>normalize(x.name)===normalize(name))){say('Удалите одну из восьми команд.');return}
    if(StreamHost.ai()){add({name,action});return}
    if(!VoiceInput.live()){say('Сначала включите микрофон.');return}
    if(!$('#voice-tuning').hidden){say('Дождитесь окончания настройки.');return}
    engine.clear();learning={name,action};say('Произнесите «'+name+'» и помолчите.');
    $('#word-text').disabled=$('#word-action').disabled=true;
    $('#word-learn').textContent='Отменить';
    timer=setTimeout(()=>{cancel();say('Фразу не удалось выделить. Скажите её в тишине.')},7000);
  }
  function fire(entry,now){
    last=now;engine.clear();say('Команда «'+entry.name+'»');
    // Do not reenter the microphone sampler while evaluating the current frame.
    const key=loaded;
    queueMicrotask(()=>{if(loaded===key&&StreamHost.visible()&&!StreamHost.away()&&items.includes(entry))StreamHost.perform(entry.action)});
  }
  function sample(now,db,bins,rate,threshold){
    const vector=engine.sample(now,db,bins,rate,threshold);
    if(!vector)return;
    if(learning){add({...learning,template:vector});last=now;return}
    if(now-last<1500)return;
    let best=null,score=0,second=0;
    for(const entry of items){
      let s=0;try{s=WordEngine.match(entry.template,vector)}catch{continue}
      if(s>score){second=score;score=s;best=entry}else second=Math.max(second,s);
    }
    if(best&&score>=WordEngine.threshold&&score-second>.035)fire(best,now);
  }
  function transcript(text){
    const words=' '+normalize(text)+' ';
    const hit=items.filter(c=>words.includes(' '+normalize(c.name)+' ')).sort((a,b)=>b.name.length-a.name.length)[0];
    if(hit)fire(hit,performance.now());
  }
  function init(){engine=new WordEngine();$('#word-learn').onclick=listen;sync()}
  function stop(){if(!engine)return;if(learning)say('Обучение прервано.');cancel()}
  function reset(){stop();loaded='';items=[]}
  function listening(){
    return !!engine&&(!!learning||items.length>0)&&StreamHost.visible()&&StreamHost.canCapture()&&$('#voice-tuning').hidden;
  }
  return {init,sync,reset,stop,sample,listening,transcript};
})();


// AI audio is separate from capture. The listener and the recorder share the
// decoded buffer's clock. Playback from MCP always needs an explicit local opt-in.
const PresenterVoice=(()=>{
  let ctx,bus,analyser,data,bins,source,buffer,gen=0,last=null,cue,detail,tail=0;
  const V=VoiceMotion, profile=V.settings({mode:'voice'}),features=new V.SpeechFeatures(),env=new V.Envelope();
  const status=s=>$('#ai-status').textContent=s;
  const active=()=>!!source||tail>performance.now();
  function controls(){
    $('#ai-play').disabled=!buffer||!!source;
    $('#ai-stop').disabled=!source;
  }
  function stop(){
    ++gen;
    if(source){source.onended=null;source.stop();source.disconnect();source=null}
    last=cue=detail=null;tail=0;env.clear();features.clear();controls();
    if(buffer||ctx)status('Озвучка остановлена.');
    LivePreview.request();
  }
  function reset(){
    stop();buffer=null;
    if(ctx){bus?.stream.getTracks().forEach(t=>t.stop());ctx.close().catch(()=>{});ctx=null;bus=null}
    $('#ai-file').value='';$('#ai-sound').checked=false;
    $('#ai-file-name').textContent='Выбрать аудиофайл';controls();
    status('Камера и микрофон выключены.');
  }
  async function ready(){
    if(!ctx){
      const ac=new AudioContext();
      ctx=ac;analyser=ac.createAnalyser();analyser.fftSize=2048;analyser.smoothingTimeConstant=.32;
      data=new Float32Array(2048);bins=new Float32Array(1024);
      bus=ac.createMediaStreamDestination();analyser.connect(bus);analyser.connect(ac.destination);
      Rehearsal.sourceChanged();
    }
    const ac=ctx;
    if(ac.state!=='running')await ac.resume();
    if(ctx!==ac||!StreamHost.ai()||StreamHost.away())throw Error('Ведущий сменился.');
    return ac;
  }
  function play(clip,remote=false){
    if(source)stop();
    env.clear();features.clear();last=null;tail=0;
    const snd=source=ctx.createBufferSource();
    snd.buffer=clip;snd.connect(analyser);
    snd.onended=()=>{
      if(source!==snd)return;
      snd.disconnect();source=null;tail=performance.now()+500;
      controls();status('Реплика завершена.');LivePreview.request();
    };
    snd.start();controls();LivePreview.request();
    status((remote?'Реплика из MCP':'Озвучка')+' · '+clip.duration.toFixed(1)+' с');
  }
  async function line(text,encoded){
    if(!StreamHost.ai()||StreamHost.away()||!StreamHost.visible())throw Error('Выберите «Нейросеть» в окне эфира.');
    if(source)throw Error('Дождитесь окончания реплики.');
    if(!$('#ai-sound').checked||!ctx)throw Error('Ведущий должен разрешить приём звука от ИИ в окне эфира.');
    if(typeof encoded!=='string'||!encoded.length||encoded.length>6000000)throw Error('Допустим звук до 4 МБ.');
    if(typeof text!=='string'||text.length>500)throw Error('До 500 символов в реплике.');
    const seq=++gen,ac=await ready();
    const clip=await ac.decodeAudioData(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer);
    if(seq!==gen||!$('#ai-sound').checked||!StreamHost.visible()||StreamHost.away())throw Error('Приём звука отменён.');
    if(clip.duration>60)throw Error('Реплика длиннее минуты.');
    play(clip,true);
    if(text)StreamWords.transcript(text);
    return {duration:clip.duration,playing:true};
  }
  function drive(base,now,bound){
    if(!active()||!ctx)return;
    if(last===null||now-last>=12){
      analyser.getFloatTimeDomainData(data);analyser.getFloatFrequencyData(bins);
      const db=source?V.decibels(data):-100;
      detail=features.read(now,db,bins,ctx.sampleRate,profile,data);
      cue=env.advance(now,db,0,profile,detail);last=now;
    }
    const value=V.drive(base,cue,profile,bound);
    for(const id of [V.mouth,V.stretch,V.pucker])
      if(base.sources.get(id)==='Микрофон')base.sources.set(id,'Озвучка ИИ');
    if(value!==undefined)return {value,weight:1,label:'Озвучка ИИ'};
  }
  function init(){
    $('#ai-file').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      stop();buffer=null;controls();
      const seq=gen;
      $('#ai-file-name').textContent='Выбрать аудиофайл';
      try{
        if(file.size>24*1024*1024)throw Error('Выберите файл меньше 24 МБ.');
        const ac=await ready(),clip=await ac.decodeAudioData(await file.arrayBuffer());
        if(seq!==gen)return;
        if(clip.duration>180)throw Error('Выберите фрагмент до трёх минут.');
        buffer=clip;controls();$('#ai-file-name').textContent=file.name;
        status('Готово · '+clip.duration.toFixed(1)+' с. Запустите репетицию и нажмите «Слушать».');
      }catch(err){if(seq===gen)status('Не удалось открыть звук. '+err.message)}
      finally{if(seq===gen)e.target.value=''}
    };
    $('#ai-play').onclick=safely(async()=>{const seq=gen;await ready();if(seq===gen&&buffer)play(buffer)});
    $('#ai-stop').onclick=stop;
    $('#ai-sound').onchange=async e=>{
      if(!e.target.checked){stop();status('Приём звука отключён.');return}
      try{await ready();if(e.target.checked)status('Готово к озвучке через MCP. Звук будет слышен на компьютере.')}
      catch{e.target.checked=false;status('Не удалось запустить звук.')}
    };
    $('#ai-instructions').onclick=safely(async()=>{
      await navigator.clipboard.writeText('Через list_editors найди проект '+S.project.id+' и проверь editor_capabilities. Работай только с окном, где stream.host=ai и stream.visible=true. Используй speak_on_air для речи, play_live_clip для жестов, set_live_pose для поз и stream_event для событий чата. Не изменяй проект. При stream.away=true или смене ведущего остановись.');
      status('Задание скопировано.');
    });
  }
  return {init,reset,stop,drive,active,line,stream:()=>bus?.stream||null,emotion:()=>active()?detail?.emotion:null};
})();


// Window-local policies. Entering a live workspace hands the stage to a
// person until its operator explicitly selects another presenter here.
const StreamHost=(()=>{
  let started=false,mode='human',paused=false,entered=false,aiPanel,model=null,revision=-1;
  let activity=null,inbox=null,lastEvent=-Infinity,face=null,lastFace=0,labels=new Map(),bound=new Set();
  const defaultFlags=()=>({human:{idle:false,tone:false,rules:false},ai:{idle:true,tone:true,rules:true}});
  let flags=defaultFlags();
  const ai=()=>mode==='ai',away=()=>paused,canCapture=()=>!ai()&&!paused;
  const rehearsing=()=>Rehearsal.active();
  const visible=()=>started&&(S.tab==='capture'||document.body.classList.contains('player'));
  const protectedLive=()=>started&&(visible()||paused||Capture.active||Capture.starting||VoiceInput.live()||PerformanceRig.streaming()||StageLight.hasOutput()||rehearsing());
  const acceptRemote=()=>!paused&&(!protectedLive()||ai());
  const allowRules=()=>!paused&&(!protectedLive()||flags[mode].rules);
  const audioStream=()=>paused?null:ai()?PresenterVoice.stream():VoiceInput.stream();
  const micChanged=()=>{if(started){StreamWords.stop();Rehearsal.sourceChanged()}};
  const wantsFrames=()=>started&&(paused||!!activity||PresenterVoice.active()||
    (visible()&&(flags[mode].idle||!!face)));
  const label=key=>labels.get(key);
  function capabilities(){
    return {host:mode,visible:visible(),away:paused,live_commands:acceptRemote(),
      audio_enabled:started&&ai()&&$('#ai-sound').checked,speaking:PresenterVoice.active(),
      rehearsing:rehearsing(),automatic:{...flags[mode]}};
  }
  function options(){
    const p=S.project;
    if(!p||model===p&&revision===S.revision)return;
    const changedProject=p.id!==model?.id;
    model=p;revision=S.revision;bound=EmotionPresets.bound(p);
    labels=new Map([['nod','Кивок'],['smile','Улыбка'],['look','Взгляд в сторону'],['thanks','Благодарность'],
      ['surprise','Удивление'],['heart','Сердце'],['sparkles','Искры']]);
    for(const c of p.expressions||[])labels.set('e:'+c.id,'Мимика · '+c.name);
    for(const [name,clip] of Object.entries(p.clips||{}))
      if(Object.values((name===p.active_clip?p:clip).tracks||{}).some(keys=>keys.length))labels.set('c:'+name,'Клип · '+name);
    for(const [id,fallback] of [['host-chat','look'],['host-donation','thanks'],['word-action','nod']]){
      const el=$('#'+id);
      let prior=el.options.length?el.value:fallback;
      if(id!=='word-action'){
        const storageKey='litsedey.event.1.'+p.id+'.'+id;
        if(changedProject)try{prior=localStorage.getItem(storageKey)||fallback}catch{}
        el.onchange=()=>{dismiss();try{localStorage.setItem(storageKey,el.value)}catch{}};
      }
      el.replaceChildren(...[...labels].map(([key,title])=>new Option(title,key)));
      if(id!=='word-action')el.add(new Option('Пропустить','off'));
      el.value=[...el.options].some(o=>o.value===prior)?prior:id==='word-action'?fallback:'off';
    }
  }
  function clear(){
    activity=face=inbox=null;lastEvent=-Infinity;
    if(!started)return;
    $('#host-inbox').hidden=true;$('#events-state').textContent='';
    StreamWords.stop();
  }
  function perform(key){
    if(!visible()||paused||!labels.has(key))return false;
    const start=performance.now(),p=S.project;
    let clip=null,expression=null;
    if(key.startsWith('e:')){
      expression=p.expressions.find(e=>e.id===key.slice(2));if(!expression)return false;
    }
    if(key.startsWith('c:')){
      const name=key.slice(2);
      clip=name===p.active_clip?p:p.clips?.[name];if(!clip?.duration)return false;
    }
    const duration=clip?clip.duration*1000:expression?2000:key==='nod'?980:1900;
    const effect=key==='thanks'?'heart':['heart','sparkles','surprise'].includes(key)?key:null;
    activity={key,start,duration,clip,expression};
    if(effect&&!Reactions.status().paused)Reactions.effect(effect,Math.round(duration));
    LivePreview.request();return true;
  }
  function event(kind,userName=''){
    if(!['chat','donation'].includes(kind))throw Error('Неизвестный тип события.');
    if(!visible()||paused)return {status:'inactive'};
    const key=$('#host-'+kind).value;
    if(key==='off'||!labels.has(key))return {status:'ignored'};
    const name=String(userName||'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,40);
    const title=(kind==='chat'?'Чат':'Донат')+(name?' · '+name:'');
    if(ai()){
      const now=performance.now();
      if(now-lastEvent<(kind==='chat'?3500:850))return {status:'cooldown'};
      lastEvent=now;perform(key);$('#events-state').textContent=title+' · '+label(key);
      return {status:'played',action:key};
    }
    if(inbox&&(kind==='chat'||inbox.kind==='donation'))return {status:'waiting'};
    inbox={key,kind};
    $('#host-message').textContent=title;
    $('#host-take').textContent=label(key);$('#host-inbox').hidden=false;
    return {status:'waiting',action:key};
  }
  function dismiss(){
    inbox=null;$('#host-inbox').hidden=true;
  }
  const clamp=(n,lo=0,hi=1)=>Math.max(lo,Math.min(hi,n));
  function animate(base,now){
    if(!started||(!visible()&&!paused&&!PresenterVoice.active()))return;
    if(activity&&now-activity.start>=activity.duration)activity=null;
    const idle=paused||flags[mode].idle;
    if(flags[mode].tone&&!paused){
      const tone=ai()?PresenterVoice.emotion():VoiceInput.cue().emotion;
      if(tone&&tone!=='neutral'){face=tone;lastFace=now}
      if(now-lastFace>650)face=null;
    }else face=null;
    if(!idle&&!activity&&!face)return;
    const t=now/1000,clip=activity?.clip,expression=activity?.expression,key=activity?.key;
    const ms=activity?Math.max(0,now-activity.start):0;
    const weight=activity?clamp(Math.min(ms,activity.duration-ms)/Math.min(180,activity.duration*.25)):0;
    const local=ms/1000;
    const values={},tones={},motions={};
    if(idle){
      const phase=t+.34*Math.sin(.93*t),blink=Math.max(0,1-Math.abs(phase%4.7-2)/.115);
      Object.assign(values,{ParamBreath:.42+.32*Math.sin(1.59*t),ParamAngleX:2.9*Math.sin(t*.57),
        ParamAngleY:paused?-9+Math.sin(1.6*t):1.6*Math.sin(t*.86),ParamAngleZ:1.55*Math.cos(.82*t),
        ParamBodyAngleX:1.1*Math.sin(t*.57-.35),ParamBodyAngleY:.65*Math.sin(1.59*t),
        ParamEyeBallX:.19*Math.tanh(3*Math.sin(t*1.04)),ParamEyeBallY:.08*Math.sin(1.71*t),
        ParamEyeLOpen:paused?0:1-blink,ParamEyeROpen:paused?0:1-blink});
      if(paused)Object.assign(values,{ParamMouthOpenY:0,ParamMouthForm:.1});
    }
    if(face==='laugh')Object.assign(tones,{ParamMouthForm:.93,ParamEyeLSmile:.7,ParamEyeRSmile:.7,ParamEyeROpen:.72,ParamEyeLOpen:.72});
    if(face==='loud')Object.assign(tones,{ParamBrowY:.86,ParamBrowLY:.86,ParamBrowRY:.86,ParamEyeLWide:.82,ParamEyeRWide:.82});
    if(face==='whisper')Object.assign(tones,{ParamBrowY:.22,ParamEyeROpen:.76,ParamEyeLOpen:.76,ParamAngleZ:3});
    if(key==='look')Object.assign(motions,{ParamEyeBallX:.72,ParamEyeBallY:.24,ParamAngleX:9});
    if(key==='thanks'||key==='nod')motions.ParamAngleY=-11*Math.sin(Math.PI*clamp(local/.82))**2;
    if(key==='thanks'||key==='smile'||key==='heart')Object.assign(motions,{ParamMouthForm:.95,ParamEyeLSmile:.8,ParamEyeRSmile:.8,ParamBrowY:.22});
    if(key==='surprise')Object.assign(motions,{ParamBrowY:1,ParamBrowLY:1,ParamBrowRY:1,ParamEyeLWide:1,ParamEyeRWide:1});
    const source=ai()?'Нейросеть':'Реакция';
    base.pose.parameters=base.pose.parameters.map(q=>{
      const id=q.id,existing=base.sources.get(id);
      if(!bound.has(id)||existing==='MCP'||['Микрофон','Озвучка ИИ'].includes(existing))return q;
      let v=q.value,owner=null;
      function blend(value,w,name){if(!Number.isFinite(value)||w<=0)return;v+=(clamp(value,q.min,q.max)-v)*w;owner=name}
      if(paused||(!existing&&v===q.default))blend(values[id],1,paused?'Пауза':'Ожидание');
      if(!paused&&(!existing||existing==='Камера'))blend(tones[id],clamp(1-(now-lastFace-300)/350),'Интонация');
      if(clip?.tracks?.[id]?.length)blend(Rig.sample(clip.tracks[id],local,q.default),weight,'Клип · '+key.slice(2));
      blend(expression?.values?.[id]??motions[id],weight,source);
      if(!owner)return q;
      base.sources.set(id,owner);return {...q,value:v};
    });
  }
  function mount(el){
    if(!started||!ai()||document.body.classList.contains('player'))return false;
    const title=document.createElement('div');title.className='inspector-header';
    title.innerHTML='<h2>Ведущий ИИ</h2>';
    el.replaceChildren(title,aiPanel);
    return true;
  }
  function sync(){
    if(!started)return;
    const on=visible(),robot=ai();
    if(on&&!entered&&!robot){ExpressionControl.resetLive();LivePreview.clearRemote()}
    if(!on&&entered){
      $('#rehearsal-video').pause();
      if(!paused){clear();if(robot)PresenterVoice.stop()}
    }
    entered=on;options();
    document.body.classList.toggle('host-ai',robot);
    document.body.classList.toggle('host-away',paused);
    $('#host-ai').checked=robot;$('#host-human').checked=!robot;
    $('#host-tip').textContent=paused?'Пауза. Камера и микрофон выключены. Звук OBS отключается отдельно.':
      robot?'Ведущий получает команды по MCP. Камера и микрофон выключены.':'Камера и голос под вашим управлением. Реакции запускаете вы.';
    $('#host-pause').setAttribute('aria-pressed',String(paused));
    $('#host-pause').textContent=paused?'Я вернулся':'Отошёл';
    $('#host-pause').hidden=!on&&!paused;
    for(const k of ['idle','tone','rules'])$('#host-'+k).checked=flags[mode][k];
    $('#host-auto-info').textContent=robot?'Эти действия работают автоматически. Ручная мимика имеет приоритет.':'Включайте только те действия, которые хотите автоматизировать.';
    $('#events-help').textContent=robot?'Реакции запускаются автоматически. Частые сообщения пропускаются.':'На экране появится предложение. Решение остаётся за вами.';
    $('#voice-desk').hidden=robot;
    aiPanel.hidden=!robot;
    if(!robot||!on||document.body.classList.contains('player'))$('#ai-slot').append(aiPanel);
    else if(!$('#inspector').contains(aiPanel))mount($('#inspector'));
    for(const el of [$('#host-desk'),$('#stream-tools'),$('#voice-desk'),aiPanel,$('#capture-panel'),$('#ws-toggle-play')])
      if(el)el.inert=paused;
    $('#live-camera').disabled=!canCapture();
    $('#ws-record').disabled=paused;
    $('#host-ai').disabled=$('#host-human').disabled=paused;
    StreamWords.sync();LivePreview.request();
  }
  function recording(){return $('#ws-record').getAttribute('aria-pressed')==='true'}
  function handover(to){
    if(!started||to===mode||paused)return;
    if(recording()||rehearsing()){toast('Сначала завершите запись.',true);sync();return}
    $('#rehearsal-video').pause();
    stopCapture();VoiceInput.stop();PresenterVoice.reset();
    clear();LivePreview.handoff();mode=to;
    if(S.tab==='capture')renderInspector();
    sync();Rehearsal.sourceChanged();
  }
  function setAway(flag){
    if(!started||flag===paused||(!visible()&&!paused))return;
    if(flag){
      if(recording())PerformanceRig.finish().catch(e=>toast(e.message,true));
      if(rehearsing())Rehearsal.stop('Запись завершена при переходе на паузу.');
      clear();stop();stopCapture();VoiceInput.stop();PresenterVoice.stop();$('#rehearsal-video').pause();LivePreview.handoff();
    }
    paused=flag;
    if(!flag&&!ai())toast('Снова в эфире. Включите нужные камеру и микрофон.');
    sync();AwayOBS.setAway(flag);
  }
  function reset(){
    if(!started)return;
    clear();StreamWords.reset();BotLink.reset();AwayOBS.reset();Rehearsal.reset();PresenterVoice.reset();
    flags=defaultFlags();entered=paused=false;mode='human';model=null;
    $('#host-chat').replaceChildren();$('#host-donation').replaceChildren();
    $('#ai-slot').append(aiPanel);aiPanel.hidden=true;
    document.body.classList.remove('host-ai','host-away');
  }
  function init(){
    aiPanel=$('#ai-panel');started=true;
    options();PresenterVoice.init();Rehearsal.init();AwayOBS.init();BotLink.init();StreamWords.init();
    $('#live-stage').append($('#host-inbox'));
    for(const key of ['human','ai'])$('#host-'+key).onchange=e=>{if(e.target.checked)handover(key)};
    for(const key of ['idle','tone','rules'])$('#host-'+key).onchange=e=>{
      flags[mode][key]=e.target.checked;
      if(key==='rules')Reactions.release();
      if(key==='tone')face=null;
      LivePreview.request();
    };
    $('#host-pause').onclick=()=>setAway(!paused);
    window.addEventListener('keydown',e=>{
      if(!e.repeat&&!e.isComposing&&e.altKey&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&e.code==='KeyP'&&!$('#dialog').open&&(visible()||paused)){
        e.preventDefault();setAway(!paused);
      }
    });
    $('#host-smile').onclick=()=>perform('smile');$('#host-nod').onclick=()=>perform('nod');
    $('#host-take').onclick=()=>{if(inbox)perform(inbox.key);dismiss()};
    $('#host-pass').onclick=dismiss;
    for(const key of ['chat','donation'])$('#test-'+key).onclick=()=>event(key,'Проверка');
    sync();
  }
  return {init,sync,reset,visible,canCapture,away,ai,allowRules,acceptRemote,protectedLive,capabilities,
    audioStream,rehearsing,micChanged,animate,wantsFrames,mount,perform,event,label,setAway,clear,
    aiVoice:(base,now)=>ai()&&visible()?PresenterVoice.drive(base,now,bound):undefined};
})();
