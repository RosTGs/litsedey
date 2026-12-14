'use strict';
// Microphone motion is transient. No samples, transcripts or pose keys enter
// the document unless the user explicitly records the resulting poses.
const VoiceMotion=(()=>{
  const clamp=(n,lo=0,hi=1)=>Math.min(hi,Math.max(lo,n));
  const defaults={threshold:-54,span:34,gain:100,release:87,delay:0,mode:'blend',shapes:true,visemes:true,shield:false};
  const ranges={threshold:[-72,-18],span:[10,48],gain:[40,200],release:[35,200],delay:[0,400]};
  function settings(value){
    const s={...defaults};
    for(const [k,[lo,hi]] of Object.entries(ranges))
      if(Number.isFinite(value?.[k]))s[k]=Math.round(clamp(value[k],lo,hi));
    if(value?.mode==='voice')s.mode='voice';
    if(value?.shapes===false)s.shapes=false;
    if(value?.visemes===false)s.visemes=false;
    if(value?.shield===true)s.shield=true;
    return s;
  }
  function decibels(samples){
    let dc=0,sum=0;
    for(const x of samples){dc+=x;sum+=x*x}
    const n=samples.length,ms=n&&sum/n-(dc/n)**2;
    return ms>1e-10?Math.min(0,10*Math.log10(ms)):-100;
  }
  // Visual poses, not a transcription. All values are normalized; mouth form
  // (smile/frown) remains independent of speech and camera input.
  const shapes={
    'А':[1,0,.07],'О':[.81,.49,0],'У':[.57,.79,0],
    'И':[.59,0,.61],'М':[0,0,0],'Ф':[.18,0,.21]
  };
  function visemePose(code,open=1){
    const c=String(code).toUpperCase();
    const key=({A:'А',O:'О',U:'У',I:'И',E:'И',M:'М',F:'Ф',V:'Ф',B:'М',P:'М','Б':'М','П':'М','В':'Ф','Е':'И','Э':'И','Ы':'И','Я':'А','Ю':'У','Ё':'О'})[c]||c;
    const [jaw,round,wide]=Object.hasOwn(shapes,key)?shapes[key]:[1,0,0];
    const a=Number.isFinite(open)?clamp(open):0,weight=clamp(a*2);
    return {ParamMouthOpenY:a*jaw,ParamMouthPucker:weight*round,ParamMouthStretch:weight*wide};
  }

  // Group formant energy into six ranges. Ratios normalize for microphone
  // volume. Ignore a lone oscillator rather than mistaking it for nasal speech.
  const limits=[330,590,990,1600,3200,9000];
  function analyseSpectrum(bins,rate){
    const bands=[0,0,0,0,0,0],hz=rate/(2*bins.length);
    let sum=0,peak=0,band=0;
    for(let i=Math.ceil(85/hz);i<bins.length&&i*hz<=9000;i++){
      const db=bins[i];if(!Number.isFinite(db)||db< -105)continue;
      while(i*hz>limits[band])band++;
      const x=10**(db*.1);
      bands[band]+=x;sum+=x;peak=Math.max(peak,x);
    }
    if(sum<1e-10)return {bands,viseme:'',tonal:true,airy:false};
    for(let i=0;i<bands.length;i++)bands[i]/=sum;
    const [low,lip,open,mid,front,high]=bands;
    const tonal=peak/sum>.32&&Math.max(...bands)>.999;
    const airy=high>.16&&low+lip<.24&&peak/sum<.12;
    let viseme='';
    if(!tonal){
      if(airy||high>.5)viseme='Ф';
      else if(low>.965&&front<.003&&lip<.022)viseme='М';
      else if(front>.0017&&front>open*.55&&front>mid*.55&&front>lip*.009)viseme='И';
      else if(open>.19||mid>.13||(open>.115&&mid>.018))viseme='А';
      else if(low>.43&&lip<low*1.17&&open<.04&&mid<.024&&front<.004)viseme='У';
      else viseme='О';
    }
    return {bands,viseme,tonal,airy};
  }
  // Three or more persistent, strong low notes that do not fit one harmonic
  // series are more consistent with an underlying chord than a single vowel.
  // Limit both the number of peaks and the frequency span for each frame.
  function mixedNotes(bins,rate){
    const hz=rate/(2*bins.length),peaks=[];
    let max=-Infinity;
    for(let i=Math.ceil(90/hz);i<bins.length-1&&i*hz<=1100;i++){
      const db=bins[i];
      if(!Number.isFinite(db)||db< -90||db<bins[i-1]||db<=bins[i+1])continue;
      peaks.push(i);max=Math.max(max,db);
    }
    const notes=peaks.filter(i=>bins[i]>max-15).slice(0,8).map(i=>i*hz);
    if(notes.length<3)return false;
    for(const note of notes){
      for(let harmonic=1;harmonic<=8;harmonic++){
        const f0=note/harmonic;
        if(f0<84)break;
        if(f0>390)continue;
        let matches=0;
        for(const f of notes){
          const error=Math.abs(f-Math.round(f/f0)*f0);
          if(error<=Math.max(14,.72*hz,f*.018))matches++;
        }
        if(matches>=notes.length*.8)return false;
      }
    }
    return true;
  }
  class SpeechFeatures {
    constructor(){this.clear()}
    clear(){
      this.last=null;this.start=null;this.previous=null;this.steady=null;
      this.accepted=-Infinity;this.quietSince=null;this.loudSince=null;
      this.attacks=[];this.inPulse=false;this.laughUntil=-Infinity;
      this.lastShape='';this.candidate='';this.candidateAt=null;
    }
    read(now,level,bins,rate,profile,samples){
      if(this.last!==null&&(now<this.last||now-this.last>600))this.clear();
      this.last=now;
      const silent={viseme:'',emotion:'neutral',speaking:false,level};
      if(level<profile.threshold-(now-this.accepted<50?3:0)){
        this.start=this.steady=this.previous=this.quietSince=this.loudSince=null;
        this.inPulse=false;this.lastShape=this.candidate='';
        return silent;
      }
      const {bands,viseme,tonal,airy}=analyseSpectrum(bins,rate);
      this.start??=now;
      if(profile.shield){
        // Wait for several overlapping windows at onset. Reject an isolated
        // transient, sustained narrow tones and unchanging accompaniment.
        let peak=0;
        if(samples)for(const v of samples)peak=Math.max(peak,Math.abs(v));
        const click=peak>9*10**(level/20);
        const delta=this.previous?bands.reduce((s,v,i)=>s+Math.abs(v-this.previous[i]),0):1;
        this.previous=bands;
        if(delta>.12)this.steady=now;
        const masked=tonal||click||(!airy&&mixedNotes(bins,rate));
        if(masked){this.start=null;this.accepted=-Infinity}
        if(masked||now-(this.steady??now)>330||
           (now-this.accepted>90&&now-this.start<52)){
          this.quietSince=this.loudSince=null;
          this.inPulse=false;
          return {...silent,filtered:true};
        }
      }
      this.accepted=now;
      // Do not jump the jaw on single-frame consonants or FFT edge changes.
      if(this.candidate!==viseme){this.candidate=viseme;this.candidateAt=now}
      if(!this.lastShape||now-this.candidateAt>=18)this.lastShape=viseme;
      const energy=(level-profile.threshold)/profile.span;
      this.quietSince=airy&&energy<.47?(this.quietSince??now):null;
      this.loudSince=energy>.91&&!airy&&level> -35?(this.loudSince??now):null;
      // A laugh is estimated from repeated voiced bursts with short gaps.
      if(energy<.34||airy)this.inPulse=false;
      if(!this.inPulse&&energy>.62&&!airy&&!tonal&&['А','О','И'].includes(viseme)){
        this.inPulse=true;
        const gap=now-(this.attacks.at(-1)??-Infinity);
        if(gap>340)this.attacks.length=0;
        if(gap>=100)this.attacks.push(now);
        if(this.attacks.length>=3){
          const [a,b,c]=this.attacks;
          if(Math.abs((b-a)-(c-b))<105)this.laughUntil=now+420;
          this.attacks.shift();
        }
      }
      const emotion=now<this.laughUntil?'laugh':
        this.loudSince!==null&&now-this.loudSince>=115?'loud':
        this.quietSince!==null&&now-this.quietSince>=170?'whisper':'neutral';
      return {viseme:this.lastShape,emotion,speaking:true,level};
    }
  }

  // Continuous fallback for unclassified sounds. Shape changes are intentionally small
  // and only drive independent pucker/stretch axes exposed by the model.
  function colour(bins,sampleRate){
    const hz=sampleRate/(2*bins.length);
    let warm=0,bright=0;
    for(let i=Math.ceil(250/hz);i<bins.length&&i*hz<=3800;i++){
      const db=bins[i];if(!Number.isFinite(db)||db< -95)continue;
      const power=10**(db/10);
      if(i*hz<950)warm+=power;
      if(i*hz>1450)bright+=power;
    }
    if(warm+bright<1e-9)return 0;
    return clamp((10*Math.log10((bright+1e-10)/(warm+1e-10))+10)/15,-1,1);
  }
  function calibration(room,speech){
    const percentile=(a,f)=>a.slice().sort((x,y)=>x-y)[Math.floor((a.length-1)*f)];
    if(room.length<5||speech.length<10)return null;
    const floor=percentile(room,.85),loud=percentile(speech,.85);
    if(!Number.isFinite(loud-floor)||loud< -64||loud-floor<10||floor> -23)return null;
    const threshold=clamp(Math.round(Math.max(floor+7,loud-23)),-72,-18);
    return {threshold,span:clamp(Math.round((loud-threshold)/.66),10,48),gain:100};
  }
  class Envelope {
    constructor(){this.clear()}
    clear(){
      this.last=null;this.open=0;this.tint=0;this.until=-Infinity;
      this.past=[];this.gate=false;
    }
    advance(now,level,tint,s,detail){
      if(this.last!==null&&(now<this.last||now-this.last>600))this.clear();
      const dt=this.last===null?16:Math.min(150,now-this.last);
      this.last=now;
      // Hysteresis keeps the boundary between a quiet syllable and room noise stable.
      const above=level>=(s.threshold-(this.gate?3:0));
      if(above)this.until=now+35;
      this.gate=above||now<this.until;
      const strength=clamp((level-s.threshold)/s.span);
      const strengthOpen=clamp((.17+.83*strength**.9)*s.gain/100);
      const shape=s.visemes&&detail?.viseme?visemePose(detail.viseme,strengthOpen):null;
      const target=!this.gate?0:!above?this.open:(shape?.ParamMouthOpenY??strengthOpen);
      // A bilabial closure needs to reach the resting pose within one consonant.
      const close=shape?.ParamMouthOpenY===0?Math.min(s.release,21):s.release;
      if(shape)tint=(shape.ParamMouthStretch-shape.ParamMouthPucker)/.4;
      this.open+=(target-this.open)*(1-Math.exp(-dt/(target>this.open?23:close)));
      this.tint+=(tint-this.tint)*(1-Math.exp(-dt/65));
      if(!target&&this.open<.018)this.open=0;
      const cue={time:now,open:this.open,tint:this.tint,detail};
      if(!s.delay){this.past.length=0;return cue}
      if(this.past.at(-1)?.time!==now)this.past.push(cue);
      const at=now-s.delay;
      while(this.past.length>1&&this.past[1].time<=at)this.past.shift();
      const [a,b]=this.past;
      if(a.time>at)return {time:at,open:0,tint:0};
      if(!b)return a;
      const f=clamp((at-a.time)/(b.time-a.time));
      return {time:at,open:a.open+(b.open-a.open)*f,tint:a.tint+(b.tint-a.tint)*f,detail:a.detail};
    }
  }
  const mouth='ParamMouthOpenY',pucker='ParamMouthPucker',stretch='ParamMouthStretch';
  const unit=q=>clamp((q.value-q.min)/(q.max-q.min));
  const fromUnit=(q,n)=>q.min+clamp(n)*(q.max-q.min);
  function drive(base,cue,options,bound){
    const q=base.pose.parameters.find(q=>q.id===mouth);
    if(!q||!bound.has(mouth))return;
    const hybrid=options.mode==='blend';
    if(hybrid&&!cue.open&&!cue.detail?.speaking)return;
    const camera=hybrid&&base.sources.get(mouth)==='Камера'?unit(q):0;
    const opening=fromUnit(q,Math.max(cue.open,camera));
    const targets=new Map([[mouth,opening]]);
    if(options.shapes&&cue.open>0){
      const amount=clamp(cue.open*2)*cue.tint;
      for(const id of [pucker,stretch]){
        if(!bound.has(id)||base.sources.has(id))continue;
        const axis=base.pose.parameters.find(q=>q.id===id);
        if(!axis||axis.value!==axis.default)continue;
        const movement=Math.max(0,id===pucker?-amount:amount);
        if(movement>.02)targets.set(id,axis.default+.40*movement*(axis.max-axis.default));
      }
    }
    base.pose.parameters=base.pose.parameters.map(q=>{
      if(!targets.has(q.id))return q;
      base.sources.set(q.id,'Микрофон');
      return {...q,value:targets.get(q.id)};
    });
    return opening;
  }
  function finish(result,opening,weight=1,label='Микрофон'){
    if(opening===undefined)return;
    result.pose={...result.pose,parameters:result.pose.parameters.map(q=>q.id===mouth?{...q,value:q.value*(1-weight)+opening*weight}:q)};
    result.sources.set(mouth,label);
  }
  return {settings,decibels,colour,calibration,Envelope,drive,finish,unit,fromUnit,mouth,pucker,stretch,
    analyseSpectrum,SpeechFeatures,visemePose};
})();
if(typeof module!=='undefined')module.exports=VoiceMotion;


const VoiceInput=(()=>{
  const V=VoiceMotion,storeKey='litsedey.voice.1';
  const env=new V.Envelope(),features=new V.SpeechFeatures();
  let active=null,pending=null,test=null,tuning=null,version=0,devicesVersion=0;
  let profile=V.settings(),device='',bound=new Set(),model=null,revision=-1;
  let lastLevel=-100,lastPaint=-Infinity,desk,btn,hasShapes=false;
  const live=()=>!!active;
  const stream=()=>active?.stream??null;
  const micChanged=()=>{if(typeof StreamHost!=='undefined')StreamHost.micChanged()};
  function cue(){
    const m=active;
    if(!m||m.track.muted||m.audio.state!=='running'||tuning||!m.cue?.detail)
      return {speaking:false,emotion:'neutral',level:-100,viseme:''};
    return {...m.cue.detail};
  }
  const busy=()=>!!(active||test);
  const title=(el,text)=>{if(el.textContent!==text)el.textContent=text};
  function note(text=''){
    const el=$('#voice-note');
    el.hidden=!text;title(el,text);
  }
  function status(text){
    title($('#voice-status'),text);
  }
  function read(){
    try{
      const data=JSON.parse(localStorage.getItem(storeKey));
      return data&&typeof data==='object'?data:{};
    }catch{return {}}
  }
  function saveSettings(){
    try{
      const data=read();
      const last=Array.isArray(data.devices)?data.devices.filter(d=>typeof d?.id==='string'&&d.id!==device):[];
      last.push({id:device,profile});
      localStorage.setItem(storeKey,JSON.stringify({device,devices:last.slice(-12)}));
    }catch{note('Настройки действуют до закрытия окна.')}
  }
  function loadSettings(id){
    device=id;
    const list=read().devices;
    profile=V.settings(Array.isArray(list)?list.find(d=>d?.id===id)?.profile:null);
    syncSettings();
  }
  function syncSettings(){
    $('#voice-mode').value=profile.mode;
    $('#voice-mode-info').textContent=profile.mode==='voice'?
      'В паузах рот закрыт. Камера всё ещё управляет глазами и поворотами.':
      'Камера может открыть рот шире, чем голос. Без камеры работает один микрофон.';
    $('#voice-shapes').checked=profile.shapes;
    $('#voice-visemes').checked=profile.visemes;
    $('#voice-shield').checked=profile.shield;
    for(const input of $$('[data-voice]',desk)){
      const key=input.dataset.voice;
      input.value=profile[key];
      input.style.setProperty('--amount',100*(input.value-input.min)/(input.max-input.min)+'%');
      input.parentElement.querySelector('output').textContent=input.value+({gain:'%',threshold:' дБ'}[key]||' мс');
    }
    $('#voice-input b').style.left=bar(profile.threshold)+'%';
  }
  const bar=db=>Math.min(100,Math.max(0,(db+80)*1.25));
  function syncModel(){
    if(!desk||!S.project)return;
    const p=S.project;
    if(model!==p||revision!==S.revision){
      model=p;revision=S.revision;
      const ids=EmotionPresets.bound(p);
      bound=new Set(p.parameters.map(q=>q.id).filter(id=>ids.has(id)));
      const round=bound.has(V.pucker),wide=bound.has(V.stretch);
      hasShapes=round||wide;
      $('#voice-shapes-option').hidden=!hasShapes;
      $('#voice-shapes-info').textContent=hasShapes?
        'По тембру меняется '+(round&&wide?'округление и ширина губ.':round?'округление губ.':'ширина губ.')+' Улыбка остаётся у мимики.':
        'У этой модели доступно только раскрытие рта. Улыбка остаётся у мимики.';
      const supported=bound.has(V.mouth);
      desk.classList.toggle('no-mouth',!supported);
      if(!supported){
        if(active||pending||test)stop();
        note(p.parameters.some(q=>q.id===V.mouth)?
          'У рта нет привязки. В «Модели» добавьте ключи открытия или видимости для ParamMouthOpenY.':
          'Модели нужен параметр открытия рта ParamMouthOpenY.');
      }else if(btn.disabled)note();
      btn.disabled=!supported;
    }
  }
  async function devices(){
    const seq=++devicesVersion,select=$('#voice-device');
    let all=[];
    try{all=await navigator.mediaDevices?.enumerateDevices()||[]}catch{}
    if(seq!==devicesVersion)return;
    const inputs=all.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default');
    select.replaceChildren(new Option('Системный микрофон',''));
    inputs.forEach((d,i)=>select.add(new Option(d.label||'Микрофон '+(i+1),d.deviceId)));
    if(device&&!inputs.some(d=>d.deviceId===device))
      select.add(new Option('Выбранный микрофон',device));
    select.value=device;
  }
  function tuningControls(){
    const on=!!tuning;
    $('#voice-tuning').hidden=!on;
    $('#voice-tune').textContent=on?'Отменить настройку':'Настроить по голосу';
    $('#voice-gain').disabled=on;$('#voice-threshold').disabled=on;
  }
  function cancelTune(){
    tuning=null;tuningControls();
  }
  function tune(){
    if(tuning){cancelTune();note();return}
    if(!active)return;
    note();
    tuning={start:performance.now(),room:[],speech:[],phase:0};
    $('#voice-instruction').textContent='1 из 2 · Помолчите две секунды';
    $('#voice-tuning progress').value=0;
    tuningControls();
  }
  function measure(now,db){
    const t=tuning;
    if(!t)return;
    const seconds=(now-t.start)/1000;
    $('#voice-tuning progress').value=seconds;
    if(seconds<2){if(seconds>.25)t.room.push(db);return}
    // Allow time to read the prompt and finish speaking at a normal volume.
    if(!t.phase){
      t.phase=1;
      $('#voice-instruction').textContent='2 из 2 · Скажите «Привет, как меня слышно?»';
    }
    if(seconds<5){if(seconds>2.25)t.speech.push(db);return}
    const result=V.calibration(t.room,t.speech);
    cancelTune();
    if(!result){note('Голос плохо отличается от фона. Проверьте микрофон и повторите. Сохранили прежние настройки.');return}
    Object.assign(profile,result);
    env.clear();features.clear();syncSettings();note('Готово. Порог шума '+profile.threshold+' дБ.');saveSettings();
  }
  function dispose(session){
    if(!session)return;
    clearInterval(session.clock);
    session.audio.onstatechange=null;
    for(const track of session.stream?.getTracks()||[]){
      track.onended=track.onmute=track.onunmute=null;
      track.stop();
    }
    if(session.audio.state!=='closed')session.audio.close().catch(()=>{});
  }
  function stop(message=''){
    version++;
    const old=active||pending;
    if(test&&S.tab===test.tab&&$('#live-framing').value==='face')$('#live-framing').value=test.framing;
    active=pending=test=null;env.clear();features.clear();lastPaint=-Infinity;lastLevel=-100;
    dispose(old);
    if(!desk)return;
    cancelTune();micChanged();
    desk.classList.remove('listening','testing','connecting','interrupted');
    btn.setAttribute('aria-pressed','false');
    title($('span',btn),'Включить микрофон');
    $('#voice-test').textContent='Проба губ';
    $('#voice-device').disabled=false;
    title($('#voice-db'),'—');title($('#voice-value'),'0%');title($('#voice-viseme'),'Пауза');
    $('#voice-input i').style.clipPath='inset(0 100% 0 0)';
    $('#voice-output i').style.width='0%';
    status('Выкл.');note(message);
    LivePreview.request();
  }
  function failure(e){
    switch(e.name){
      case 'NotAllowedError':case 'SecurityError':
        return 'Нет доступа. Разрешите микрофон для «Лицедея» или браузера в настройках конфиденциальности.';
      case 'NotFoundError':case 'OverconstrainedError':
        return 'Микрофон не найден. Выберите другой вход в настройках голоса.';
      case 'NotReadableError':case 'AbortError':
        return 'Вход недоступен. Проверьте подключение микрофона и попробуйте снова.';
      default:return 'Не удалось запустить микрофон. Проверьте устройство и разрешения.';
    }
  }
  async function start(){
    if(typeof StreamHost!=='undefined'&&!StreamHost.canCapture())return;
    if(!bound.has(V.mouth)||document.hidden)return;
    if(test)stop();
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext){
      note('Здесь недоступен микрофон. Откройте приложение или локальный адрес в браузере.');return;
    }
    const token=++version;
    desk.classList.add('connecting');note();status('Запуск');
    title($('span',btn),'Отменить подключение');
    $('#voice-device').disabled=true;
    try{
      const audio=new AudioContext(),session={audio};
      pending=session;
      // Start both operations in the initiating click. A cancelled permission
      // request can still return a stream, so dispose it even after a reset.
      const resume=audio.resume().then(()=>true,()=>false);
      const opts={echoCancellation:true,noiseSuppression:true,autoGainControl:false};
      if(device)opts.deviceId={exact:device};
      session.stream=await navigator.mediaDevices.getUserMedia({video:false,audio:opts});
      if(token!==version){dispose(session);return}
      if(!await resume)throw Error('AudioContext');
      if(token!==version){dispose(session);return}
      if(document.hidden||(typeof StreamHost!=='undefined'&&!StreamHost.canCapture())){stop();return}
      const track=session.stream.getAudioTracks()[0];
      if(!track||track.readyState==='ended')throw new DOMException('Микрофон','NotFoundError');
      const source=audio.createMediaStreamSource(session.stream),analyser=audio.createAnalyser();
      const filter=audio.createBiquadFilter();filter.type='highpass';filter.frequency.value=80;filter.Q.value=.7;
      analyser.fftSize=2048;analyser.smoothingTimeConstant=.32;
      source.connect(filter);filter.connect(analyser);
      // The analyser has no speaker connection. Only the avatar is sent to OBS.
      Object.assign(session,{source,filter,track,analyser,data:new Float32Array(analyser.fftSize),
        bins:new Float32Array(analyser.frequencyBinCount)});
      active=session;pending=null;
      // Keep short syllables and calibration independent of render speed.
      session.clock=setInterval(()=>{if(active===session)readSignal(session,performance.now())},20);
      const interrupted=()=>{
        if(active!==session)return;
        if(track.readyState==='ended'||audio.state==='closed'){
          stop('Микрофон отключён. Проверьте устройство и включите его снова.');devices();return;
        }
        if(track.muted||audio.state!=='running'){
          env.clear();features.clear();cancelTune();
          note('Сигнал прерван. Проверьте вход или переподключите микрофон.');
        }else note();
        LivePreview.request();
      };
      audio.onstatechange=track.onmute=track.onunmute=track.onended=interrupted;
      desk.classList.remove('connecting');desk.classList.add('listening');
      btn.setAttribute('aria-pressed','true');title($('span',btn),'Выключить микрофон');
      $('#voice-device').disabled=false;devices();micChanged();LivePreview.request();
    }catch(e){
      if(token!==version)return;
      stop(failure(e));devices();
    }
  }
  function readSignal(m,now){
    if(m.track.muted||m.audio.state!=='running'){
      env.clear();features.clear();lastLevel=-100;m.lastSpeech=null;m.cue={open:0,tint:0};
      return;
    }
    m.analyser.getFloatTimeDomainData(m.data);
    lastLevel=V.decibels(m.data);
    measure(now,lastLevel);
    const collect=typeof StreamWords!=='undefined'&&StreamWords.listening();
    if(collect||lastLevel>=profile.threshold-3)m.analyser.getFloatFrequencyData(m.bins);
    if(collect)StreamWords.sample(now,lastLevel,m.bins,m.audio.sampleRate,profile.threshold);
    const detail=features.read(now,lastLevel,m.bins,m.audio.sampleRate,profile,m.data);
    const tint=hasShapes&&profile.shapes&&detail.speaking&&(!profile.visemes||!detail.viseme)?
      V.colour(m.bins,m.audio.sampleRate):0;
    m.cue=env.advance(now,detail.filtered?-100:lastLevel,tint,profile,detail);
    if(m.cue.open>0||m.cue.detail?.speaking)m.lastSpeech=now;
  }
  function voice(base,now){
    const m=active;
    if(!m)return;
    if(!m.cue||env.last===null||now-env.last>=14)readSignal(m,now);
    const value=V.drive(base,m.cue,profile,bound);
    if(value!==undefined)return {value,weight:1};
    // A held expression should return gently after a phrase, not pop open
    // between adjacent words. Keep the unmodified base for a smooth handoff.
    if(m.lastSpeech==null)return;
    const weight=Math.min(1,1-(now-m.lastSpeech-145)/155);
    if(weight<=0)return;
    const q=base.pose.parameters.find(q=>q.id===V.mouth);
    if(q)return {value:base.sources.get(V.mouth)==='Камера'?q.value:q.min,weight};
  }
  function toggleTest(){
    if(test){stop();return}
    if(active||pending||!bound.has(V.mouth))return;
    if(cannotTest()){note('Завершите перерыв, репетицию, съёмку, клип и вывод в OBS перед пробой.');return}
    note();
    const frame=$('#live-framing');
    test={start:performance.now(),tab:S.tab,framing:frame.value};
    frame.value='face';
    desk.classList.add('testing');status('Проба');
    $('#voice-test').textContent='Завершить';
    LivePreview.request();
  }
  function cannotTest(){
    if(typeof StreamHost!=='undefined'&&(StreamHost.away()||StreamHost.rehearsing()))return true;
    return S.playing||S.captureValues||Capture.active||Capture.starting||PerformanceRig.streaming()||
      StageLight.hasOutput()||$('#ws-record').getAttribute('aria-pressed')==='true'||ExpressionControl.live();
  }
  // Audition only the local canvas, after recording and trigger evaluation.
  function preview(pose,sources,now){
    if(test){
      const t=now-test.start;
      if(cannotTest()||t>=3800||(S.tab!=='capture'&&!document.body.classList.contains('player'))){
        stop();
      }else{
        const slot=Math.floor(t/540),f=Math.min(1,(t%540)/130);
        const code='АОУИМФ';
        const prev=V.visemePose(code[slot-1],slot>0 ? .85 : 0);
        const next=V.visemePose(code[slot],code[slot] ? .85 : 0);
        const lerp=id=>prev[id]+(next[id]-prev[id])*f;
        const open=lerp(V.mouth),tint=(lerp(V.stretch)-lerp(V.pucker))/.4;
        const tmp={pose:{...pose},sources:new Map()};
        V.drive(tmp,{open,tint},{mode:'voice',shapes:profile.shapes},bound);
        pose=tmp.pose;
        status(code[slot]?'Губы · '+code[slot]:'Пауза');
      }
    }
    if(desk&&(test||active)&&now-lastPaint>40){
      lastPaint=now;
      const q=pose.parameters.find(q=>q.id===V.mouth),fraction=q?V.unit(q):0;
      $('#voice-output i').style.width=fraction*100+'%';
      title($('#voice-value'),Math.round(fraction*100)+'%');
      if(active){
        const blocked=active.track.muted||active.audio.state!=='running';
        $('#voice-input i').style.clipPath='inset(0 '+(100-bar(lastLevel))+'% 0 0)';
        title($('#voice-db'),lastLevel<=-99?'—':Math.round(lastLevel)+' дБ');
        const tone=cue();
        const kind={laugh:'Похоже на смех',loud:'Громко',whisper:'Похоже на шёпот',neutral:'Речь'}[tone.emotion];
        const letter=profile.visemes&&tone.viseme?' · Губы «'+tone.viseme+'»':'';
        title($('#voice-viseme'),tuning?'Настройка микрофона':tone.filtered?'Фон отфильтрован':tone.speaking?kind+letter:'Пауза');
        status(blocked?'Пауза':sources.get(V.mouth)==='MCP'?'MCP':lastLevel> -2?'Пик':tone.filtered?'Фон':env.gate?'Речь':'Тишина');
        $('#voice-tune').disabled=blocked;
        desk.classList.toggle('interrupted',blocked);
      }
    }
    return pose;
  }
  function init(){
    desk=$('#voice-desk');btn=$('#ws-mic');
    const saved=read().device;
    loadSettings(typeof saved==='string'?saved:'');
    if(device)devices();
    $('#voice-options').ontoggle=e=>{if(e.target.open)devices()};
    navigator.mediaDevices?.addEventListener?.('devicechange',devices);
    btn.onclick=()=>active||pending?stop():start();
    $('#voice-test').onclick=toggleTest;
    $('#voice-tune').onclick=tune;
    $('#voice-mode').onchange=e=>{profile.mode=e.target.value;syncSettings();saveSettings();LivePreview.request()};
    for(const key of ['shapes','visemes','shield']){
      $('#voice-'+key).onchange=e=>{
        profile[key]=e.target.checked;
        features.clear();env.clear();saveSettings();
      };
    }
    $('#voice-device').onchange=e=>{
      const id=e.target.value,restart=!!active;
      stop();loadSettings(id);saveSettings();
      if(restart)start();
    };
    for(const el of $$('[data-voice]',desk)){
      el.addEventListener('input',()=>{
        const key=el.dataset.voice;
        profile[key]=+el.value;
        if(key==='delay'){env.clear();features.clear()}
        syncSettings();note();
      });
      el.addEventListener('change',saveSettings);
    }
    $('#voice-defaults').onclick=()=>{
      cancelTune();env.clear();features.clear();profile=V.settings();syncSettings();note();saveSettings();
    };
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden&&(active||pending||test))stop('Микрофон остановлен при скрытии окна.');
    });
    syncModel();
  }
  return {init,stop,live,busy,voice,preview,syncModel,stream,cue};
})();


const PerformanceRig=(()=>{
  let record,stage,last=null,physics=null,previous,revision=-1,remainder=0,until=0;
  const micActive=VoiceInput.live,voice=VoiceInput.voice,streaming=()=>!!stage,settling=t=>t<until;
  const busy=()=>!!(record||VoiceInput.busy()||settling(performance.now()));
  function player(on){
    document.body.classList.toggle('player',on);
    $('#ws-screen').textContent=on?'Редактор':'Плеер';
    $('#ws-toggle-play').hidden=!on;
    for(const el of $$('.topbar,.sidebar,.canvas-toolbar,.canvas-shell,.timeline,.inspector'))el.inert=on;
    Theatre.player(on);StreamHost.sync();LivePreview.request();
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
    if(!S.physicsPreview||S.playing||S.gesturePose||S.captureValues||micActive()||record||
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
    if(StreamHost.away())return;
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
      <li>Вставьте локальную ссылку в поле URL. Оставьте «Лицедей» открытым на этом компьютере.</li><li>Для звука добавьте в OBS источник «Захват входного аудиопотока» или выберите уже подключённый микрофон. Ссылка передаёт только изображение.</li></ol>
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
  function reset(){StreamHost.reset();VoiceInput.stop();off();stopStage();clearPhysics();}
  function init(){
    $('#ws-screen').onclick=()=>player(!document.body.classList.contains('player'));
    $('#ws-toggle-play').onclick=play;
    VoiceInput.init();StreamHost.init();
    $('#ws-record').onclick=safely(begin);
    $('#ws-obs').onclick=output;
    window.addEventListener('pagehide',reset);

    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#dialog').open&&document.body.classList.contains('player'))player(false);});
  }
  return {finish,manualInput,clearPhysics,busy,voice,micActive,init,reset,step,sample,present,streaming,settling,player};
})();


// Speaker-trained keywords, not a transcription service. Keep a compact
// sequence of rounded band energies only, never raw samples or FFT buffers.
class WordEngine {
  static get threshold(){return .78}
  constructor(){this.clear()}
  clear(){
    this.last=this.end=null;
    this.frames=[];this.overlong=false;
  }
  static features(bins,rate){
    // 18 overlapping triangular filters, spaced on a perceptual frequency scale.
    const bands=Array(18).fill(0),hz=rate/(2*bins.length);
    for(let i=Math.ceil(125/hz);i<bins.length&&i*hz<=7000;i++){
      const db=bins[i];
      if(!Number.isFinite(db)||db< -110)continue;
      const pos=8.5*Math.log((700+i*hz)/825),k=Math.floor(pos),f=pos-k;
      const power=10**(db*.1);
      if(k<18)bands[k]+=power*(1-f);
      if(k<17)bands[k+1]+=power*f;
    }
    const peak=Math.max(...bands);
    return peak<1e-10?null:bands.map(x=>Math.max(0,40+10*Math.log10(x/peak)));
  }
  sample(now,db,bins,sampleRate,threshold){
    if(!Number.isFinite(now)){this.clear();return null}
    if(this.last!==null&&(now<this.last||now-this.last>600))this.clear();
    if(this.last!==null&&now-this.last<10)return null;
    this.last=now;
    const loud=Number.isFinite(db)&&db>=threshold-(this.end===null?0:3);
    const vector=loud&&!this.overlong&&bins?.length&&sampleRate>0?WordEngine.features(bins,sampleRate):null;
    if(vector||loud&&this.overlong)this.end=now;
    if(this.overlong){
      if(now-this.end>=300)this.clear();
      return null;
    }
    if(this.end===null)return null;
    if(now-this.end>=300){
      const result=this.finish();
      this.clear();return result;
    }
    if(this.frames.length&&this.end-this.frames[0].t>2500){
      this.frames=[];this.overlong=true;return null;
    }
    this.frames.push({t:now,level:vector?db:-120,v:vector||Array(18).fill(0)});
    return null;
  }
  finish(){
    const frames=this.frames,peak=Math.max(...frames.map(f=>f.level));
    // Trim weak edges relative to the speaker's own volume.
    const voiced=frames.filter(f=>f.level>peak-29);
    if(voiced.length<4)return null;
    const start=voiced[0].t,duration=voiced.at(-1).t-start;
    if(duration<150)return null;
    const count=Math.round(duration/25)+1,rows=[];
    let i=0;
    for(let j=0;j<count;j++){
      const t=start+duration*j/(count-1);
      while(i+2<frames.length&&frames[i+1].t<=t)i++;
      const a=frames[i],b=frames[i+1],f=(t-a.t)/(b.t-a.t);
      const level=Math.max(0,30-peak+a.level*(1-f)+b.level*f);
      const row=a.v.map((x,k)=>Math.round(x*(1-f)+b.v[k]*f));
      row.push(Math.round(level));
      rows.push(row);
    }
    // A held tone or steady room noise has no word-like spectral changes.
    const span=rows[0].slice(0,18).reduce((sum,_,k)=>{
      const v=voiced.map(frame=>frame.v[k]);return sum+Math.max(...v)-Math.min(...v);
    },0);
    return span>=72?rows:null;
  }
  static match(a,b){
    const valid=s=>Array.isArray(s)&&s.length>=7&&s.length<=101&&s.every(r=>
      Array.isArray(r)&&r.length===19&&r.every(v=>Number.isFinite(v)&&v>=0&&v<=40));
    if(!valid(a)||!valid(b))return 0;
    const m=a.length,n=b.length,rate=Math.max(m/n,n/m);
    if(rate>2.05)return 0;
    // Banded dynamic time warping. A diagonal step accounts for two frames
    // and insertions carry a small penalty to limit overmatching.
    let prev=new Float64Array(n+1).fill(Infinity),curr=new Float64Array(n+1);
    prev[0]=0;
    for(let i=1;i<=m;i++){
      curr.fill(Infinity);
      const start=Math.max(1,Math.floor(n*(i/m-.22))),end=Math.min(n,Math.ceil(n*(i/m+.22)));
      for(let j=start;j<=end;j++){
        const x=a[i-1],y=b[j-1];
        let cost=0;
        for(let k=0;k<18;k++)cost+=Math.abs(x[k]-y[k]);
        cost=cost/18+.22*Math.abs(x[18]-y[18]);
        curr[j]=Math.min(prev[j-1]+cost,prev[j]+1.4,curr[j-1]+1.4)+cost;
      }
      [prev,curr]=[curr,prev];
    }
    return Math.max(0,1-(prev[n]/(m+n)+2*Math.log(rate))/20);
  }
}
if(typeof module!=='undefined')module.exports.WordEngine=WordEngine;
