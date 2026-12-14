'use strict';

// Commands run in the addressed document, through its normal undo/save path.
const ExpressionControl = (() => {
  const windowId = crypto.randomUUID();
  const completed = new Map();

  // Timed controls belong to the preview, never to the saved timeline. A separate
  // expiry timer repaints the neutral state, even when rAF is throttled or paused.
  const overlays = new Map();
  const formats = () => ['bundle','png','psd','motion','baked-motion','expression',
    ...(S.settings?.psd2live?['vtube-studio','cmo3','moc3']:[])];
  const tabs = ['drawing','model','mimic','animation','capture','ai'];
  const dialogs = {bones:'bone-settings',physics:'physics-settings',triggers:'open-triggers',
    settings:'settings-button',export:'export-button',wizard:'assembly-button'};
  const valid = (ok,msg) => {if(!ok)throw Error(msg);};
  const object = v => !!v && typeof v==='object' && !Array.isArray(v);
  const number = (v,lo,hi) => Number.isFinite(v) && v>=lo && v<=hi;
  const timed = (ms, max=120000) => valid(Number.isInteger(ms)&&number(ms,100,max),'Длительность от 100 до '+max+' мс');
  const parameter = id => S.project.parameters.find(q=>q.id===id);
  const recording = () => $('#ws-record')?.getAttribute('aria-pressed')==='true';
  const player = () => document.body.classList.contains('player');
  const welcome = () => !!$('#dialog[open] .ws-start');
  const reacts = () => typeof Reactions!=='undefined' && typeof Reactions.status==='function';
  const sceneReady = () => typeof StageLight!=='undefined' && typeof StageLight.audition==='function';

  function displayControl(){
    const b=$('#release-mcp');
    if(b)b.hidden=!overlays.size && !LivePreview.mcpIds().length;
    LivePreview.request();
  }
  function drop(key,notify=true){
    const value=overlays.get(key);
    if(!value)return;
    clearTimeout(value.timer);overlays.delete(key);
    if(key==='lighting'&&sceneReady())StageLight.audition(null);
    if(notify)displayControl();
  }
  function resetLive(){
    const effects=overlays.has('reaction')||overlays.has('effect');
    for(const key of [...overlays.keys()])drop(key,false);
    if(effects&&reacts())Reactions.releaseManual();
    displayControl();
  }
  function live(now=performance.now()){
    for(const [key,data] of overlays)
      if(data.id!==S.project?.id||now>=data.until)drop(key);
    return overlays.size!==0;
  }
  function schedule(key,ms,content){
    const prior=overlays.get(key);
    if(prior)clearTimeout(prior.timer);
    const start=performance.now();
    const data={...content,start,until:start+ms,id:S.project.id};
    data.timer=setTimeout(()=>{if(overlays.get(key)===data)drop(key);},Math.ceil(ms));
    overlays.set(key,data);displayControl();
  }

  function sample(keys,t){
    // Binary search avoids sorting entire recorded tracks on every stream frame.
    let lo=0,hi=keys.length-1;
    if(t<=keys[lo].time)return keys[lo].value;
    if(t>=keys[hi].time)return keys[hi].value;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(keys[mid].time<=t)lo=mid;else hi=mid;
    }
    return Rig.sample([keys[lo],keys[hi]],t,0);
  }
  function speechAt(now){
    const speech=overlays.get('speech');
    if(!speech||speech.id!==S.project?.id||now<speech.start+speech.delay||now>=speech.until)return;
    return sample(speech.keys,(now-speech.start-speech.delay)/1000);
  }
  // Keep the mouth synchronized while an expression owns the rest of the face.
  // During the initial delay and after the last key the usual mix owns it again.
  function finishSpeech(result,now=performance.now()){
    const value=speechAt(now);
    if(value===undefined)return;
    const id='ParamMouthOpenY',parameters=result.pose.parameters;
    const i=parameters.findIndex(q=>q.id===id);
    if(i<0)return;
    const q=parameters[i],next=parameters.slice();
    next[i]={...q,value:q.min+value*(q.max-q.min)};
    result.pose={...result.pose,parameters:next};
    result.sources.set(id,'MCP');
  }
  function mix(base,now=performance.now()){
    if(!live(now))return;
    const pose=overlays.get('pose'),clip=overlays.get('clip'),speech=overlays.get('speech');
    if(!pose&&!clip&&!speech)return;
    const t=clip&&Math.max(0,now-clip.start)*clip.speed/1000%clip.duration;
    const voice=speechAt(now);
    base.pose.parameters=base.pose.parameters.map(q=>{
      let value;
      // Recorded gestures leave the presenter's face and microphone in control.
      if(clip?.tracks.has(q.id)&&!['Камера','Микрофон','Озвучка ИИ'].includes(base.sources.get(q.id)))
        value=sample(clip.tracks.get(q.id),t);
      if(pose&&Object.hasOwn(pose.values,q.id))value=pose.values[q.id];
      if(voice!==undefined&&q.id==='ParamMouthOpenY')value=q.min+voice*(q.max-q.min);
      if(!Number.isFinite(value))return q;
      base.sources.set(q.id,'MCP');
      return {...q,value:Math.max(q.min,Math.min(q.max,value))};
    });
    if(clip||speech)LivePreview.request();
  }
  function activeControl(){
    const now=performance.now();live(now);
    return Object.fromEntries([...overlays].map(([key,v])=>[key,{name:v.name,remaining_ms:Math.ceil(v.until-now)}]));
  }
  function capabilities(){
    const p=S.project;
    let scene;
    if(sceneReady()){
      const {asset,normal_asset,...settings}=StageLight.getScene(p);
      scene={...settings,has_background:!!asset,has_normal:!!normal_asset,lighting:StageLight.settings(p)};
    }
    return {project_id:p.id,revision:p._revision,name:p.name,dirty:S.dirty,conflict:!!S.conflict,
      tab:S.tab,player:player(),layer_id:S.layer,welcome:welcome(),
      dialog:$('#dialog').open?$('#dialog-title').textContent:null,
      panels:[...tabs,'player',...Object.keys(dialogs).filter(name=>name!=='triggers'||reacts())],
      clips:Object.entries(p.clips||{}).map(([name,saved])=>{
        const c=name===p.active_clip?p:saved;
        const channels=Object.keys(c.tracks).filter(id=>c.tracks[id].length);
        return {name,duration:c.duration,tracks:channels.length,channels};
      }),
      timeline_clip:p.active_clip||null,playing:S.playing,expression_ids:p.expressions.map(e=>({id:e.id,name:e.name})),
      mcp_active:activeControl(),mcp_active_ids:LivePreview.mcpIds(),speech:!!parameter('ParamMouthOpenY'),
      stream:typeof StreamHost!=='undefined'?StreamHost.capabilities():null,
      camera:!!Capture.active,microphone:PerformanceRig.micActive(),recording:recording(),
      browser_source:PerformanceRig.streaming(),scene_window:!!StageLight.hasOutput(),
      exports:formats(),scene,triggers:reacts()?Reactions.status():null,
      local_avatar:{template:'Vega',full_body:true,example:Atlas.example},
      limits:{temporary_control_ms:120000,external_tts_required:true,device_activation:false}};
  }
  function safeToEdit(allowWelcome=false){
    valid(!S.conflict&&!S.drag&&!S.sweeping&&(!$('#dialog').open||allowWelcome&&welcome()),
      'Завершите текущую правку или закройте диалог в редакторе.');
  }
  function requireRevision(p,args){
    safeToEdit();
    valid(S.editorReady&&S.project===p&&!S.dirty&&!S.savePromise&&Number.isInteger(args.revision)&&p._revision===args.revision,
      'Проект изменился или ожидает сохранения. Повторите editor_capabilities.');
  }
  function safeToSwitch(){
    valid(!Capture.active&&!Capture.starting&&!PerformanceRig.micActive()&&!recording()&&
      !PerformanceRig.streaming()&&!StageLight.hasOutput()&&!player()&&!S.playing&&!live(),
      'Остановите выступление и вывод сцены перед открытием нового проекта.');
  }
  function navigate(args){
    safeToEdit(true);
    const section=args.panel;
    valid(tabs.includes(section)||section==='player'||Object.hasOwn(dialogs,section),'Неизвестный раздел.');
    valid(section!=='triggers'||reacts(),'Раздел триггеров недоступен.');
    if(args.layer_id!=null||args.show_links!=null){
      valid(section==='model','Выбор детали доступен в разделе «Модель».');
      if(args.layer_id!=null)valid(allNodes().some(n=>n.id===args.layer_id),'Деталь не найдена.');
      if(args.show_links!=null)valid(typeof args.show_links==='boolean'&&$('#show-links'),'Управление связями недоступно.');
    }
    if(welcome())closeModal();
    if(section==='player'){
      if(!player())PerformanceRig.player(true);
    }else{
      if(player())PerformanceRig.player(false);
      const tab=tabs.includes(section)?section:['bones','physics'].includes(section)?'animation':section==='triggers'?'mimic':null;
      if(tab)$('[data-tab="'+tab+'"]').click();
      if(args.layer_id!=null){
        S.layer=args.layer_id;S.vertex=null;S.selectedVertices=[];S.comboMode=S.keyMode=false;
        Theatre.selectLayer();render();
      }
      if(args.show_links!=null){
        const links=$('#show-links');if(links.checked!==args.show_links)links.click();
      }
      if(Object.hasOwn(dialogs,section)){
        const button=$('#'+dialogs[section]);valid(button&&!button.disabled,'Эта панель сейчас недоступна.');
        button.click();
      }
    }
    return {project_id:S.project.id,tab:S.tab,layer_id:S.layer,player:player(),links:$('#show-links')?.checked,
      dialog:$('#dialog').open?$('#dialog-title').textContent:null};
  }
  function validateTrack(points,lo,hi,duration,interpolation){
    valid(Array.isArray(points)&&points.length>0&&points.length<=1000,'Дорожка должна содержать от 1 до 1000 ключей.');
    let last=-1;
    return points.map(k=>{
      valid(Array.isArray(k)&&k.length===2&&number(k[0],0,duration)&&k[0]>last&&number(k[1],lo,hi),
        'Нужны пары [время, значение] по возрастанию времени в пределах диапазона.');
      last=k[0];return {time:last,value:k[1],interpolation};
    });
  }
  function playClip(p,args){
    const name=args.clip;
    if(name===''){drop('clip');return;}
    valid(typeof name==='string'&&Object.hasOwn(p.clips||{},name),'Клип не найден. Повторите editor_capabilities.');
    const clip=name===p.active_clip?p:p.clips[name];
    const {speed,repeats,channels}=args;
    valid(number(speed,.25,4)&&Number.isInteger(repeats)&&number(repeats,1,8)&&clip.duration*repeats/speed<=120,
      'Скорость 0,25–4, число повторов 1–8, общая длительность до 120 с.');
    const ids=channels??Object.keys(clip.tracks).filter(id=>clip.tracks[id].length);
    valid(Array.isArray(ids)&&ids.length&&ids.length<=192&&ids.every(id=>parameter(id)&&Object.hasOwn(clip.tracks,id)&&clip.tracks[id].length),
      'У клипа нет ключей на одной из выбранных дорожек.');
    const tracks=new Map(ids.map(id=>[id,clone(clip.tracks[id]).sort((a,b)=>a.time-b.time)]));
    schedule('clip',1000*clip.duration*repeats/speed,{name,tracks,speed,duration:clip.duration});
  }
  function motion(p,args){
    const {duration,tracks,interpolation,loop}=args,name=args.name?.trim();
    valid(name&&name.length<=100&&!(name in (p.clips||{}))&&Object.keys(p.clips||{}).length<40,
      'Проверьте имя и свободное место для нового клипа.');
    valid(number(duration,.1,120)&&typeof loop==='boolean'&&['linear','smooth','step'].includes(interpolation),'Некорректная длительность или интерполяция.');
    valid(object(tracks)&&Object.keys(tracks).length,'Нужна хотя бы одна дорожка.');
    let total=0;
    const prepared=Object.fromEntries(Object.entries(tracks).map(([id,points])=>{
      const q=parameter(id);valid(q,'Неизвестный параметр '+id);
      const keys=validateTrack(points,q.min,q.max,duration,interpolation);
      total+=keys.length;valid(total<=20000,'До 20 000 ключей на клип.');
      return [id,keys];
    }));
    return {summary:{clip:name,keys:total,duration},apply:()=>{
      Avatar.appendClip(p,name,prepared,duration,false);p.clips[name].loop=loop;
    }};
  }
  function nodeEdit(p,args){
    const node=allNodes().find(n=>n.id===args.node_id);
    valid(node&&!node.locked,'Деталь не найдена или закреплена.');
    const patch={};
    if(args.name!=null){
      valid(typeof args.name==='string'&&args.name.trim()&&args.name.trim().length<=120,'Проверьте имя.');
      patch.name=args.name.trim();
    }
    if(args.visible!=null){
      valid(!node.type&&typeof args.visible==='boolean','Видимость доступна только у слоя.');patch.visible=args.visible;
    }
    if(args.opacity!=null){
      valid(!node.type&&number(args.opacity,0,1),'Непрозрачность слоя от 0 до 1.');patch.opacity=args.opacity;
    }
    if(args.editor_folder!==undefined&&args.editor_folder!==''){
      const path=args.editor_folder;
      valid(!node.type&&(path===null||typeof path==='string'&&path.length<=512&&
        path.split('/').length<=32&&path.split('/').every(part=>part.trim())),
        'Укажите папку слоя до 512 символов и 32 уровней, без пустых названий.');
      patch.editor_folder=path===null?null:path.split('/').map(part=>part.trim()).join('/');
    }
    const parent=args.parent_id;
    valid(Object.keys(patch).length||parent!=null,'Нет изменений.');
    if(parent!=null){
      valid(typeof parent==='string'&&(!parent||p.deformers.some(d=>d.id===parent)),'Родитель не найден.');
      EditorOps.reparent(clone(p),node.id,parent||null);
    }
    return {summary:{node_id:node.id,changes:{...patch,...(parent!=null?{parent:parent||null}:{})}},apply:()=>{
      if(parent!=null)EditorOps.reparent(p,node.id,parent||null);
      Object.assign(node,patch);
      if(patch.editor_folder===null)delete node.editor_folder;
      S.comboMode=S.keyMode=false;
    }};
  }

  function scenePatch(args){
    valid(sceneReady()&&typeof StageLight.validate==='function','Обновите редактор для настройки сцены.');
    const patch={lighting:args.lighting??{},scene:args.scene??{}};
    StageLight.validate(patch);
    valid(Object.keys(patch.lighting).length||Object.keys(patch.scene).length,'Нет изменений.');
    return patch;
  }
  function previewScene(args){
    if(args.scene==null&&args.lighting==null){drop('lighting');return;}
    timed(args.duration_ms);
    const patch=scenePatch(args);
    StageLight.audition(patch);schedule('lighting',args.duration_ms,{});
  }
  async function localAvatar(p,args){
    const {name,description,full_body}=args;
    valid(typeof name==='string'&&name.trim()&&name.length<=120&&typeof description==='string'&&
      description.trim()&&description.length<=3000&&typeof full_body==='boolean','Проверьте имя и описание.');
    const plan={name:name.trim(),template:'Vega',body:full_body?'full':'bust',options:Atlas.style(description)};
    if(!args.commit)return {...plan,committed:false,source_id:p.id};
    function guard(){
      requireRevision(p,args);
      safeToSwitch();
    }
    guard();
    const load=async path=>{const img=new Image();img.src=path;await img.decode();return img;};
    const [face,body]=await Promise.all([load('/vega-atlas.png'),full_body?load('/vega-body.png'):null]);
    guard();
    const project=await Atlas.assemble(face,description,plan.name,true,body);
    const summary=Workshop.report(project);guard();
    valid(!summary.missing.length&&!summary.defects.length&&!summary.parts?.length,
      'Сборка не прошла проверку связей или ракурсов. Текущий проект сохранён.');
    const saved=await api('save-copy',{project,keep_name:true});
    let opened=false;
    try{
      guard();S.tab='model';await adopt(saved);opened=S.project?.id===saved.id&&S.editorReady;
    }catch(error){
      return {...plan,...summary,project_id:saved.id,committed:true,opened:false,message:error.message};
    }
    return {...plan,...summary,source_id:p.id,project_id:saved.id,revision:saved._revision,committed:true,opened};
  }
  function reaction(args){
    valid(reacts(),'Реакции недоступны в этой версии.');
    const mode=args.action_name;
    if(mode==='status')return Reactions.status();
    if(mode==='release'){
      Reactions.releaseManual();drop('reaction');drop('effect');
    }else if(mode==='pause'||mode==='resume'){
      Reactions.setPaused(mode==='pause');drop('reaction');drop('effect');
    }else{
      valid(['effect','fire'].includes(mode),'Неизвестная команда реакции.');
      timed(args.duration_ms,15000);
      const info=Reactions.status();
      valid(mode==='fire'?info.rules.some(r=>r.id===args.target):info.effects.includes(args.target),'Неизвестная реакция или эффект.');
      Reactions[mode](args.target,args.duration_ms);
      schedule(mode==='fire'?'reaction':'effect',args.duration_ms,{name:args.target});
    }
    return Reactions.status();
  }
  function triggerEdit(p,args){
    valid(reacts()&&typeof Reactions.validate==='function','Обновите редактор для изменения триггеров.');
    const rules=[...(p.triggers||[])],i=rules.findIndex(r=>r.id===args.rule_id);
    valid(args.mode==='create'&&i<0||args.mode==='update'&&i>=0,'Проверьте режим и ID триггера.');
    valid(object(args.patch)&&Object.keys(args.patch).length&&!Object.hasOwn(args.patch,'id'),'Укажите поля для изменения, кроме ID.');
    const rule={...(i<0?{id:args.rule_id,enabled:true,source:'camera'}:rules[i]),...args.patch};
    rules[i<0?rules.length:i]=rule;
    Reactions.validate(rules);
    return {summary:{rule},apply:()=>{p.triggers=rules;LivePreview.request();}};
  }
  async function studio(p,args){
    const cmd=args.command;
    if(cmd==='capabilities')return capabilities();
    const host=typeof StreamHost==='undefined'?null:StreamHost;
    if(cmd==='stream_event'&&host)return host.event(args.kind,args.name);
    if(cmd==='speak'&&host)return PresenterVoice.line(args.text,args.audio);
    if(cmd==='navigate'){
      if(host?.away()||host&&!host.acceptRemote()&&(Capture.active||Capture.starting||PerformanceRig.micActive()||recording()||host.rehearsing()||StageLight.hasOutput()||PerformanceRig.streaming()))
        throw Error('Во время живого захвата ведущий переключает вкладки сам.');
      return navigate(args);
    }
    if(host&&!host.acceptRemote()&&(['reaction','pose','speech','play','lighting'].includes(cmd)||args.commit===true))
      throw Error('Эфир под управлением человека или на паузе. Ведущий может выбрать «Нейросеть» в окне «Эфир».');
    if(cmd==='release'){
      if(host?.ai())PresenterVoice.stop();
      resetLive();
      for(const id of LivePreview.mcpIds())LivePreview.setRemote(id,false);
    }else if(cmd==='reaction')return reaction(args);
    else if(cmd==='pose'){
      const v=args.values;valid(object(v),'Ожидается объект параметров.');
      for(const [id,value] of Object.entries(v)){
        const q=parameter(id);valid(q&&number(value,q.min,q.max),'Неизвестный параметр или значение вне диапазона '+id);
      }
      if(!Object.keys(v).length)drop('pose');
      else{timed(args.duration_ms);schedule('pose',args.duration_ms,{values:v});}
    }else if(cmd==='play')playClip(p,args);
    else if(cmd==='lighting')previewScene(args);
    else if(cmd==='speech'){
      if(Array.isArray(args.mouth)&&!args.mouth.length)drop('speech');
      else{
        const keys=validateTrack(args.mouth,0,1,120,'linear');
        const delay=args.delay_ms,ms=keys.at(-1).time*1000;
        valid(parameter('ParamMouthOpenY')&&keys[0].time===0&&ms>=100&&Number.isInteger(delay)&&number(delay,0,5000),
          'Нужны ParamMouthOpenY, начало в нуле, длительность 0,1–120 с и задержка 0–5000 мс.');
        schedule('speech',delay+ms,{keys,delay});
      }
    }else{
      requireRevision(p,args);
      if(cmd==='export'){
        valid(formats().includes(args.kind),'Этот формат экспорта недоступен. Проверьте подключение PSD2Live.');
        if(args.clip!==undefined)
          valid(['motion','baked-motion'].includes(args.kind)&&typeof args.clip==='string'&&Object.hasOwn(p.clips||{},args.clip),
            'Клип не найден или формат не подходит.');
        return {project_id:p.id,revision:p._revision,kind:args.kind};
      }
      valid(typeof args.commit==='boolean','Укажите commit.');
      if(cmd==='assemble')return localAvatar(p,args);
      const editors={edit_node:nodeEdit,add_clip:motion,trigger:triggerEdit,scene:()=>({summary:scenePatch(args)})};
      valid(Object.hasOwn(editors,cmd),'Неизвестная команда редактора.');
      const task=editors[cmd](p,args);
      if(args.commit){
        if(cmd==='scene'){
          drop('lighting');StageLight.applyScene(task.summary);
        }else change(task.apply);
        await save();
        valid(S.project===p&&S.editorReady,'Проект сменился. Проверьте результат.');
      }
      return {...task.summary,project_id:p.id,revision:p._revision,committed:args.commit};
    }
    return {project_id:p.id,mcp_active:activeControl(),mcp_active_ids:LivePreview.mcpIds()};
  }


  function inspect() {
    const p = S.project, {pose, sources} = LivePreview.current();
    const nodes = [...p.layers, ...(p.deformers || [])];
    const parameters = pose.parameters.map(q => ({
      id:q.id, name:q.name, min:q.min, max:q.max, default:q.default, preview_value:q.value,
      source:sources.get(q.id) || 'Холст',
      bound:nodes.some(n => n.keys?.[q.id]?.length || n.opacity_keys?.[q.id]?.length ||
        n.normal_poses?.some(k => k.parameter===q.id) || n.strand?.links.some(k => k.id===q.id) || n.dynamics?.some(d=>d.outputs.includes(q.id)) ||
        n.combinations?.some(c => c.parameters.includes(q.id) && c.keys.length))
    }));
    return {project_id:p.id, name:p.name, revision:p._revision, parameters,
      emotion_presets:EmotionPresets.available(p), expressions:p.expressions, active_ids:LivePreview.activeIds(), mcp_active_ids:LivePreview.mcpIds(),
      playing:S.playing, camera_active:Capture.active, mcp_live:activeControl()};
  }

  function build(action, args, previous, p) {
    if (action === 'update' && !previous) throw Error('Такого выражения нет в проекте');
    const expr = previous && action === 'update' ? clone(previous) : {id:args.id, name:'', values:{}, key:'', mode:'hold'};
    for (const field of ['name','key','mode','kind','fade_in_ms','fade_out_ms']) if (Object.hasOwn(args,field)) expr[field] = args[field];
    if (typeof expr.name !== 'string' || !expr.name.trim() || expr.name.trim().length > 80)
      throw Error('Введите название длиной до 80 символов');
    expr.name = expr.name.trim();
    if (!['hold','toggle'].includes(expr.mode) || typeof expr.key !== 'string' || (expr.key && !LivePreview.allowedKey(expr.key)))
      throw Error('Проверьте клавишу и режим выражения');
    if (p.expressions.some(e => e.id !== expr.id && expr.key && e.key === expr.key))
      throw Error('Эта клавиша уже назначена другому выражению');
    if(!['overlay','state'].includes(expr.kind??'overlay'))throw Error('Неизвестный тип выражения');
    for(const field of ['fade_in_ms','fade_out_ms'])
      if(Object.hasOwn(expr,field)&&(!Number.isInteger(expr[field])||expr[field]<0||expr[field]>5000))
        throw Error('Переход должен занимать от 0 до 5000 мс');
    const values = args.values;
    if (values !== undefined) {
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('Ожидается объект значений параметров');
      const next = new Map(Object.entries(expr.values));
      for (const [id, value] of Object.entries(values)) {
        const q = p.parameters.find(q => q.id === id);
        if (!q) throw Error('Неизвестный параметр ' + id);
        if (value === null && action === 'update') next.delete(id);
        else {
          if (!Number.isFinite(value) || value < q.min || value > q.max)
            throw Error(q.name + ' допускает значения от ' + q.min + ' до ' + q.max);
          next.set(id, value);
        }
      }
      expr.values = Object.fromEntries(next);
    }
    if (!Object.keys(expr.values).length) throw Error('Выберите хотя бы один параметр');
    if (!previous && p.expressions.length >= 128) throw Error('В проекте уже 128 выражений');
    return expr;
  }

  function equivalent(a,b) {
    return a.name===b.name && a.key===b.key && a.mode===b.mode && (a.kind??'overlay')===(b.kind??'overlay') &&
      ['fade_in_ms','fade_out_ms'].every(field=>EmotionTransition.duration(a,field)===EmotionTransition.duration(b,field)) &&
      Object.keys(a.values).length===Object.keys(b.values).length &&
      Object.entries(a.values).every(([id,v]) => Object.hasOwn(b.values,id) && b.values[id]===v);
  }

  async function apply(command) {
    const p = S.project;
    if (p?.id !== command.project_id || !S.editorReady) throw Error('В окне сменился проект. Повторите list_editors.');
    if (command.action === 'inspect') return inspect();
    const args = command.arguments;
    if(typeof StreamHost!=='undefined'&&!StreamHost.acceptRemote()&&
      (command.action==='preview'&&args.active||['create','update'].includes(command.action)||
      command.action==='workshop'&&args.operation!=='studio'&&args.commit))
      throw Error('Во время эфира управление остаётся у ведущего.');
    if(command.action==='workshop'){
      if(args.operation==='studio')return studio(p,args);
      if(args.operation==='parts')valid(!S.dirty&&!S.savePromise,'Перед анализом деталей дождитесь сохранения.');
      if(args.operation==='build')requireRevision(p,args);
      if(args.commit&&['build','portrait'].includes(args.operation))safeToSwitch();
      return Workshop.remote(args);
    }
    if (typeof args.id !== 'string' || !args.id.trim() || args.id.length>100) throw Error('Некорректный ID выражения');
    if (args.activate !== undefined && typeof args.activate !== 'boolean') throw Error('Проверьте значение activate');
    const previous = p.expressions.find(e => e.id === args.id);
    if (command.action === 'preview') {
      if (!previous || typeof args.active !== 'boolean') throw Error('Проверьте ID выражения и значение active');
      LivePreview.setRemote(args.id,args.active);
    } else {
      if (!['create','update'].includes(command.action)) throw Error('Неизвестная команда');
      if(args.revision!=null)requireRevision(p,args);
      if (S.conflict || S.drag || $('#dialog[open] #expression-form')) throw Error('Завершите текущую правку в редакторе и повторите команду');
      const expression = build(command.action,args,previous,p);
      const changed = !previous || !equivalent(previous,expression);
      if (previous && command.action==='create' && changed) throw Error('Этот ID уже занят. Используйте update_expression.');
      if (changed) {
        LivePreview.current();
        checkpoint();
        if (previous) p.expressions[p.expressions.indexOf(previous)] = expression;
        else p.expressions.push(expression);
        // Editing a card does not change the pose or stop a paused timeline preview.
        const atCursor=S.previewAtCursor;
        dirty(); S.previewAtCursor=atCursor;
        LivePreview.renderPanel();
        $('#undo').disabled=false; $('#redo').disabled=true;
      }
      // Report success only after the editor's revision-checked save. A retry
      // with the same ID also flushes a previous failed/pending save.
      await save();
      if (S.project !== p || !S.editorReady) throw Error('Проект сменился до подтверждения предпросмотра. Проверьте сохранённую карточку.');
      if (args.activate !== undefined) LivePreview.setRemote(args.id,args.activate);
    }
    return {project_id:p.id, revision:p._revision, expression:p.expressions.find(e=>e.id===args.id),
      active:LivePreview.activeIds().includes(args.id), mcp_active:LivePreview.mcpIds().includes(args.id)};
  }

  window.addEventListener('pagehide', () => {
    if (S.token) fetch('/api/editor-leave',{method:'POST', keepalive:true,
      headers:{'Content-Type':'application/json','X-Studio-Token':S.token},
      body:JSON.stringify({window_id:windowId})}).catch(()=>{});
  });

  async function listen() {
    for (;;) {
      try {
        if (S.editorReady && S.project) {
          const command = await api('editor-poll',{window_id:windowId, project_id:S.project.id, name:S.project.name});
          if (command) {
            let response = completed.get(command.id);
            if (!response) {
              try {response={result:await apply(command)};}
              catch (error) {response={error:error.message};}
              completed.set(command.id,response);
              if(completed.size>16)completed.delete(completed.keys().next().value);
            }
            await api('editor-reply',{window_id:windowId,id:command.id,response});
          }
          continue;
        }
      } catch (error) {
        // Restarting the local service changes its session token.
        if(error.status===403) {
          try {S.token=(await api('bootstrap')).token;} catch { /* service is restarting */ }
        }
      }
      await new Promise(resolve => setTimeout(resolve,1000));
    }
  }
  return {listen,mix,live,finishSpeech,resetLive};
})();
