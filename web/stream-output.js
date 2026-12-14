'use strict';
// OBS WebSocket 5.x, local program scene only. Each connection owns its
// credentials during the handshake, requests and optional return scene.
const AwayOBS=(()=>{
  const url='ws://127.0.0.1:4455';
  const unavailable='Нет связи с OBS. Проверьте WebSocket и порт 4455.';
  const blocked='Для подключения OBS сохраните проекты и перезапустите локальный сервер «Лицедея».';
  const changed='В OBS выбрана другая сцена. Оставили её в эфире.';
  let root,login,password,scenes,choose,connect,refresh,notice,session=null,away=false;
  function show(text='',error=false){
    notice.textContent=text;notice.hidden=!text;
    if(error&&typeof toast==='function')toast(text,true);
  }
  function controls(){
    const ready=!!session?.ready;
    root.toggleAttribute('data-ready',ready);
    login.hidden=!!session;scenes.hidden=!ready;
    choose.disabled=refresh.disabled=away||!!session?.busy;
    connect.textContent=!session?'Подключить OBS':ready?'Отключить OBS':'Отменить подключение';
  }
  function disconnect(message='',error=false){
    const s=session;
    session=null;
    if(s){
      clearTimeout(s.timer);s.password='';
      for(const q of s.requests.values()){clearTimeout(q.timer);q.reject(Error(unavailable))}
      s.requests.clear();
      s.socket.onmessage=s.socket.onclose=s.socket.onerror=null;
      s.socket.close();
      if(s.back||s.switching)message+=' Проверьте текущую сцену в OBS.';
    }
    password.value='';choose.replaceChildren();
    controls();show(message.trim(),error);
  }
  async function digest(value){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  }
  function request(s,requestType,requestData={}){
    if(session!==s||s.socket.readyState!==1)return Promise.reject(Error(unavailable));
    const requestId=String(++s.id);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        if(session===s)disconnect('OBS не ответил вовремя. Проверьте текущую сцену.',true);
      },4500);
      s.requests.set(requestId,{requestType,resolve,reject,timer});
      try{s.socket.send(JSON.stringify({op:6,d:{requestType,requestId,requestData}}))}
      catch{disconnect(unavailable,true)}
    });
  }
  function list(data){
    if(!Array.isArray(data.scenes))throw Error('Не удалось получить сцены OBS.');
    return data.scenes.filter(v=>typeof v.sceneName==='string'&&v.sceneName.length);
  }
  const same=(a,b)=>a&&b&&a.sceneName===b.sceneName&&(!a.sceneUuid||a.sceneUuid===b.sceneUuid);
  async function choices(s){
    const items=list(await request(s,'GetSceneList'));
    if(session!==s)return;
    const keep=s.scenes?.find(v=>v.sceneName===choose.value);
    s.scenes=items;
    choose.replaceChildren(new Option('Без переключения',''),...items.map(v=>new Option(v.sceneName,v.sceneName)));
    if(keep&&items.some(v=>same(keep,v)))choose.value=keep.sceneName;
    s.ready=true;controls();
    show(away?'Выберите сцену после возвращения.':choose.value?'Список обновлён.':'Выберите сцену паузы.');
  }
  async function receive(s,event){
    if(session!==s)return;
    const {op,d}=JSON.parse(event.data);
    if(op===0&&s.phase==='hello'){
      s.phase='auth';
      const identify={rpcVersion:1,eventSubscriptions:4};
      if(d.authentication){
        if(!s.password){disconnect('Укажите пароль WebSocket из настроек OBS.',true);return}
        const {salt,challenge}=d.authentication;
        const secret=await digest(s.password+salt);
        identify.authentication=await digest(secret+challenge);
      }
      s.password='';
      if(session!==s)return;
      s.phase='identify';s.socket.send(JSON.stringify({op:1,d:identify}));
    }else if(op===2&&s.phase==='identify'){
      clearTimeout(s.timer);s.phase='ready';await choices(s);
    }else if(op===7&&s.phase==='ready'){
      const q=s.requests.get(d.requestId);
      if(!q||d.requestType!==q.requestType)return;
      clearTimeout(q.timer);s.requests.delete(d.requestId);
      if(d.requestStatus?.result===true)q.resolve(d.responseData||{});
      else q.reject(Error('OBS отклонил запрос. Проверьте сцену и обновите список.'));
    }else if(op===5&&d.eventType==='CurrentProgramSceneChanged'&&s.back&&!same(s.back.target,d.eventData)){
      s.back=null;show(changed);
    }
  }
  function open(){
    let socket;
    try{socket=new WebSocket(url)}
    catch{show(blocked,true);return}
    const s=session={socket,phase:'hello',requests:new Map(),id:0,password:password.value,queue:Promise.resolve()};
    password.value='';controls();show('Подключение к OBS…');
    s.timer=setTimeout(()=>{if(session===s)disconnect(unavailable,true)},6500);
    socket.onmessage=event=>receive(s,event).catch(()=>{
      if(session===s)disconnect('Не удалось установить связь. Проверьте настройки OBS WebSocket 5.',true);
    });
    socket.onerror=()=>{if(session===s)disconnect(unavailable,true)};
    socket.onclose=e=>{
      if(session===s)disconnect(e.code===4009?'OBS не принял пароль. Проверьте его и повторите.':unavailable,true);
    };
  }
  async function switchScene(s,flag,target){
    if(session!==s||flag!==away||(!flag&&!s.back))return;
    if(flag&&!target)return;
    const data=await request(s,'GetSceneList');
    if(session!==s||flag!==away||(!flag&&!s.back))return;
    const items=list(data),current=items.find(v=>v.sceneName===data.currentProgramSceneName);
    if(!current)throw Error('Не удалось определить текущую сцену OBS.');
    if(flag){
      if(s.back||same(target,current))return;
    }else{
      const previous=s.back;s.back=null;
      if(!same(previous.target,current)){show(changed);return}
      target=previous.original;
    }
    if(!items.some(v=>same(target,v)))throw Error('Сцена изменилась. Обновите список в OBS и выберите её заново.');
    s.switching=true;
    try{
      await request(s,'SetCurrentProgramScene',{sceneName:target.sceneName});
      if(session!==s)return;
      if(flag)s.back={original:current,target};
      show('В OBS выбрана сцена «'+target.sceneName+'».');
    }finally{s.switching=false}
  }
  // Serialize quick taps so returning during a pending switch still restores
  // the original scene. Never replay a switch after an interrupted connection.
  function setAway(flag){
    flag=!!flag;
    const s=session;
    if(flag===away)return s?.queue;
    away=flag;
    if(!s?.ready)return;
    const target=s.scenes.find(v=>v.sceneName===choose.value);
    s.busy=true;controls();
    const task=s.queue=s.queue.then(()=>switchScene(s,flag,target)).catch(e=>{
      if(session===s)show(e.message,true);
    }).finally(()=>{
      if(session===s&&task===s.queue){s.busy=false;controls()}
    });
    return task;
  }
  function reset(){
    away=false;
    if(root)disconnect();
  }
  function init(){
    if(root)return;
    root=$('#away-obs');login=$('#away-obs-login');password=$('#away-obs-password');
    scenes=$('#away-obs-scenes');choose=$('#away-obs-scene');connect=$('#away-obs-connect');
    refresh=$('#away-obs-refresh');notice=$('#away-obs-notice');
    connect.onclick=()=>session?disconnect():open();
    refresh.onclick=()=>{
      const s=session;
      if(s?.ready&&!away)choices(s).catch(e=>{if(session===s)show(e.message,true)});
    };
    choose.onchange=()=>show(choose.value?'Сцена переключится при следующей паузе.':'Сцену в OBS выбираете вы.');
    document.addEventListener('securitypolicyviolation',e=>{
      if(e.effectiveDirective==='connect-src'&&e.blockedURI?.startsWith(url)){
        if(session)disconnect(blocked,true);else show(blocked,true);
      }
    });
    window.addEventListener('pagehide',reset);
  }
  return {init,reset,setAway};
})();

// Streamer.bot 0.2.5+. Only an event kind and a public name reach the avatar.
// No chat text, monetary amount, or account ID is stored or forwarded.
const BotLink=(()=>{
  const url='ws://127.0.0.1:8080/';
  const events={Twitch:['ChatMessage','Cheer'],YouTube:['Message','SuperChat','SuperSticker'],
    Streamlabs:['Donation'],StreamElements:['Tip']};
  const kinds=new Map();
  for(const [source,types] of Object.entries(events)){
    for(const type of types)kinds.set((source+'.'+type).toLowerCase(),
      type==='ChatMessage'||type==='Message'?'chat':'donation');
  }
  const offline='Нет связи со Streamer.bot. Проверьте локальный порт 8080.';
  const blocked='Сохраните проекты и перезапустите локальный сервер «Лицедея», чтобы подключить Streamer.bot.';
  let active=null,login,password,toggle,state;
  function show(text){
    state.textContent=text;state.hidden=!text;
    login.hidden=!!active;
    toggle.textContent=active?(active.phase==='ready'?'Отключить Streamer.bot':'Отменить подключение'):'Подключить Streamer.bot';
  }
  function stop(text=''){
    const s=active;
    active=null;
    if(s){
      clearTimeout(s.timer);s.password='';
      s.socket.onmessage=s.socket.onclose=s.socket.onerror=null;
      s.socket.close();
    }
    password.value='';show(text);
  }
  async function digest(text){
    const value=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return btoa(String.fromCharCode(...new Uint8Array(value)));
  }
  function subscribe(s){
    s.phase='subscribe';
    s.socket.send(JSON.stringify({request:'Subscribe',id:'avatar-events',events}));
  }
  function sender(data){
    if(!data||data.anonymous||data.isAnonymous||data.message?.isAnonymous)return '';
    const name=[data.user?.name,data.user?.displayName,data.userName,data.displayName,
      data.message?.displayName,data.message?.username,data.message?.userName,
      data.donation?.name,data.tip?.username,data.username,data.name,data.user?.login]
      .find(v=>typeof v==='string'&&v.trim());
    return name?name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>]/g,'').trim().slice(0,64):'';
  }
  async function receive(s,event){
    if(s!==active)return;
    const message=JSON.parse(event.data);
    if(!message)return;
    if(s.phase==='hello'&&message.request==='Hello'){
      if(!message.authentication){s.password='';subscribe(s);return}
      if(!s.password){login.open=true;stop('Введите пароль WebSocket из Streamer.bot.');return}
      s.phase='hash';
      const {salt,challenge}=message.authentication;
      const secret=await digest(s.password+salt);
      s.password='';
      const authentication=await digest(secret+challenge);
      if(active!==s)return;
      s.phase='auth';
      s.socket.send(JSON.stringify({request:'Authenticate',id:'avatar-auth',authentication}));
    }else if(s.phase==='auth'&&message.id==='avatar-auth'){
      if(message.status!=='ok'){login.open=true;stop('Streamer.bot не принял пароль. Проверьте его и повторите.');return}
      subscribe(s);
    }else if(s.phase==='subscribe'&&message.id==='avatar-events'){
      if(message.status!=='ok'){stop('Streamer.bot отклонил подписку на события.');return}
      clearTimeout(s.timer);s.phase='ready';
      show('Подключено. События Twitch, YouTube, Streamlabs и StreamElements.');
    }else if(s.phase==='ready'&&message.event){
      const {source,type}=message.event;
      if(typeof source!=='string'||typeof type!=='string')return;
      const kind=kinds.get((source+'.'+type).toLowerCase());
      if(kind)StreamHost.event(kind,sender(message.data));
    }
  }
  function open(){
    let socket;
    try{socket=new WebSocket(url)}
    catch{show(blocked);return}
    const s=active={socket,password:password.value,phase:'hello'};
    password.value='';show('Подключение к Streamer.bot…');
    s.timer=setTimeout(()=>{if(active===s)stop('Нет ответа. Проверьте WebSocket в Streamer.bot версии 0.2.5 или новее.')},7000);
    socket.onmessage=event=>receive(s,event).catch(()=>{
      if(active===s&&s.phase!=='ready')stop('Не удалось подключиться. Проверьте настройки Streamer.bot.');
    });
    socket.onerror=socket.onclose=()=>{if(active===s)stop(offline)};
  }
  function reset(){
    if(toggle){stop();login.open=false}
  }
  function init(){
    if(toggle)return;
    login=$('#bot-link-login');password=$('#bot-link-pass');
    toggle=$('#bot-link-toggle');state=$('#bot-link-state');
    toggle.onclick=()=>active?stop():open();
    document.addEventListener('securitypolicyviolation',e=>{
      if(e.effectiveDirective==='connect-src'&&e.blockedURI?.startsWith(url))stop(blocked);
    });
    window.addEventListener('pagehide',reset);
  }
  return {init,reset};
})();


// A single temporary local take. Only the stage canvas and the currently
// disclosed audio input enter the recorder. Never acquire or stop a microphone.
const Rehearsal=(()=>{
  let panel,video,info,button,state,meter,save,take,offered,session;
  const active=()=>!!session&&!session.stopping;
  const input=()=>StreamHost.audioStream()?.getAudioTracks().find(t=>t.enabled&&!t.muted&&t.readyState==='live');
  const supported=()=>window.MediaRecorder&&HTMLCanvasElement.prototype.captureStream;
  function refresh(message=''){
    if(!panel||session)return;
    const available=supported();
    panel.classList.remove('recording');
    offered=input();
    state.textContent=take?take.duration+' с':'10 с';
    button.setAttribute('aria-pressed','false');
    button.disabled=!available;
    meter.hidden=true;
    $('#rehearsal-result').hidden=!take;
    const help=available?(offered?'Для проверки синхронизации оставьте звук включённым.':'Нет звука. Подключите голос или запишите только сцену.'):
      'Запись видео недоступна в этом окне. Откройте редактор в Safari или Chrome.';
    button.textContent=(take?'Перезаписать':'Записать')+(offered?' со звуком':' без звука');
    info.textContent=message||(take?take.label+' · Новая запись заменит эту.':'До 10 секунд сцены на этом устройстве. '+help);
  }
  function forget(){
    if(!take)return;
    video.pause();
    video.removeAttribute('src');video.load();
    save.removeAttribute('href');
    URL.revokeObjectURL(take.url);
    take=null;
  }
  function release(r){
    clearInterval(r.timer);clearTimeout(r.deadline);
    r.audio?.removeEventListener('ended',sourceChanged);
    r.audio?.removeEventListener('mute',sourceChanged);
    // The audio track belongs to the presenter. Release only our canvas.
    r.track?.stop();
  }
  function discard(message){
    const r=session;
    session=null;
    if(r){
      if(r.recorder?.state==='recording')try{r.recorder.stop()}catch{}
      release(r);
    }
    refresh(message);
  }
  function reset(){
    if(!panel)return;
    forget();
    panel.open=false;
    discard();
  }
  function finish(r){
    if(session!==r)return;
    const type=r.recorder.mimeType||r.chunks[0]?.type||'video/webm';
    const blob=new Blob(r.chunks,{type});
    if(!blob.size){discard('Нет данных. Запишите ещё раз.');return}
    const ext=type.includes('mp4')?'mp4':'webm';
    const duration=Math.min(10,((r.end||performance.now())-r.start)/1000).toFixed(1).replace('.',',');
    const label=(r.audio?'Со звуком':'Без звука')+' · '+ext.toUpperCase();
    const url=URL.createObjectURL(blob);
    forget();release(r);
    take={url,duration,label};
    session=null;
    video.src=url;
    save.href=url;
    save.download='Лицедей-репетиция-'+new Date().toISOString().slice(0,19).replace(/:/g,'-')+'.'+ext;
    refresh(r.note);
  }
  function stop(message=''){
    if(!active())return;
    const r=session;
    if(!r.recorder){discard(message);return}
    r.stopping=true;r.end=performance.now();r.note=message;
    clearTimeout(r.deadline);clearInterval(r.timer);
    state.textContent='Готовим…';button.disabled=true;
    meter.value=(r.end-r.start)/1000;
    try{
      if(r.recorder.state==='recording')r.recorder.stop();
      r.deadline=setTimeout(()=>{if(session===r)discard('Запись не завершилась. Попробуйте ещё раз.')},7000);
    }catch{discard('Не удалось завершить запись.')}
  }
  function sourceChanged(){
    if(!panel)return;
    if(!session){refresh();return}
    if(session.audio&&session.audio!==input())stop('Запись остановлена при смене звука. Проверьте вход перед повтором.');
  }
  function prepare(r,scene){
    const c=document.createElement('canvas'),s=Math.min(1,1080/Math.max(scene.width,scene.height));
    c.width=Math.max(2,2*Math.round(scene.width*s/2));
    c.height=Math.max(2,2*Math.round(scene.height*s/2));
    r.g=c.getContext('2d',{alpha:false});
    r.track=c.captureStream(25).getVideoTracks()[0];
    const stream=new MediaStream(r.audio?[r.track,r.audio]:[r.track]);
    const types=['video/mp4;codecs=avc1.42E020'+(r.audio?',mp4a.40.2':''),'video/webm;codecs=vp8'+(r.audio?',opus':''),'video/mp4','video/webm'];
    const mimeType=types.find(t=>MediaRecorder.isTypeSupported?.(t)&&video.canPlayType(t));
    const rec=r.recorder=new MediaRecorder(stream,mimeType?{mimeType}:{});
    rec.ondataavailable=ev=>{if(session===r&&ev.data.size)r.chunks.push(ev.data)};
    rec.onerror=()=>{if(session===r)discard('Не удалось записать сцену. Попробуйте другой браузер.')};
    rec.onstop=()=>finish(r);
    rec.start();
    r.start=performance.now();
    clearTimeout(r.deadline);
    r.deadline=setTimeout(()=>{if(session===r)stop()},10000);
  }
  function frame(scene){
    const r=session;
    if(!active()||!scene?.width||!scene.height)return;
    try{
      if(!r.recorder)prepare(r,scene);
      const now=performance.now();
      if(now-r.last<34)return;
      r.last=now;
      const g=r.g,{width:w,height:h}=g.canvas;
      const scale=Math.min(w/scene.width,h/scene.height),sw=scene.width*scale,sh=scene.height*scale;
      // Preserve the full scene on format changes. Matte transparent areas
      // consistently across MP4 and WebM, including when OBS omits its backdrop.
      g.fillStyle='#261821';g.fillRect(0,0,w,h);
      g.drawImage(scene,(w-sw)/2,(h-sh)/2,sw,sh);
    }catch{discard('Не удалось записать видео. Проверьте поддержку записи или откройте редактор в другом браузере.')}
  }
  function begin(){
    if(session){stop();return}
    if(document.hidden||StreamHost.away()){refresh('Вернитесь в эфир перед репетицией.');return}
    if(!S.project?.layers.length){refresh('Сначала откройте аватар.');return}
    if(offered!==input()){refresh('Источник звука изменился. Проверьте его и нажмите запись ещё раз.');return}
    video.pause();
    const r=session={audio:offered,chunks:[],last:-Infinity};
    r.audio?.addEventListener('ended',sourceChanged);
    r.audio?.addEventListener('mute',sourceChanged);
    panel.classList.add('recording');
    $('#rehearsal-result').hidden=true;
    button.setAttribute('aria-pressed','true');
    button.textContent='Остановить запись';
    info.textContent=r.audio?'Идёт запись сцены со звуком.':'Идёт запись сцены без звука.';
    meter.hidden=false;meter.value=0;
    state.textContent='● 0 / 10 с';
    r.deadline=setTimeout(()=>{if(session===r)discard('Нет кадра сцены. Откройте «Эфир» и повторите.')},5000);
    r.timer=setInterval(()=>{
      if(session!==r||r.stopping)return;
      if(S.tab!=='capture'&&!document.body.classList.contains('player')){stop();return}
      if(r.start!=null){
        const seconds=Math.min(10,(performance.now()-r.start)/1000);
        meter.value=seconds;
        const text='● '+Math.floor(seconds)+' / 10 с';
        if(state.textContent!==text)state.textContent=text;
      }
      LivePreview.request();
    },40);
    LivePreview.request();
  }
  function init(){
    panel=$('#rehearsal');
    video=$('#rehearsal-video');button=$('#rehearsal-record');
    info=$('#rehearsal-info');state=$('#rehearsal-state');
    meter=$('#rehearsal-time');save=$('#rehearsal-save');
    button.onclick=begin;
    panel.ontoggle=()=>{if(!panel.open)video.pause();else if(!session&&!take)refresh()};
    $('#rehearsal-delete').onclick=()=>{forget();refresh()};
    $('#rehearsal-replay').onclick=()=>{
      if(!take)return;
      video.currentTime=0;
      video.play().catch(()=>{if(take)info.textContent='Откройте сохранённое видео в плеере.'});
    };
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){video.pause();stop('Запись остановлена при скрытии окна.')}
    });
    refresh();
  }
  return {init,reset,active,frame,sourceChanged,stop};
})();
