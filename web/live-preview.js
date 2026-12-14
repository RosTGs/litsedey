'use strict';

// The document owns editable values. Only the performance canvas reads this mix.
const LivePreview = (() => {
  const active = new Map(); // Activation order resolves overlapping expressions.
  let transitions;
  let pendingFrame = 0;
  let channelRows = [];
  let physicsRevision = -1;
  let physicsProject;
  let physics;
  let framing;

  function defaults(project) {
    const params = new Map(project.parameters.map(q => [q.id, q]));
    const brows = ['ParamBrowY', 'ParamBrowLY', 'ParamBrowRY'].filter(id => params.has(id));
    const expressions = [];
    if (brows.length) expressions.push({
      id: 'surprise', name: 'Удивление', key: 'Digit1', mode: 'hold',
      values: Object.fromEntries(brows.map(id => [id, params.get(id).max]))
    });
    if (params.has('ParamEyeLOpen')) expressions.push({
      id: 'wink-left', name: 'Подмигивание', key: 'Digit2', mode: 'hold',
      values: {ParamEyeLOpen: params.get('ParamEyeLOpen').min}
    });
    return expressions;
  }

  function reset() {
    active.clear();
    PerformanceRig.reset();
    if(typeof Reactions!=='undefined')Reactions.reset();
    if(typeof ExpressionControl!=='undefined')ExpressionControl.resetLive?.();
    transitions=null;
    physics = null;
    framing = null;
    $('#live-framing').value = 'full';
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
  }

  function animatedValues(project, time, simulate=true) {
    const values = Object.fromEntries(project.parameters.map(q => [
      q.id, Rig.sample(project.tracks[q.id], time, q.value)
    ]));
    if (simulate && S.physicsPreview && project.physics?.some(group => group.enabled !== false)) {
      if (!physics || physicsProject !== project || physicsRevision !== S.revision) {
        physics = new PhysicsPreview(project);
        physicsProject = project;
        physicsRevision = S.revision;
      }
      physics.apply(values, time);
    }
    return values;
  }

  function mix(project, animation, camera, expressions) {
    const sources = new Map();
    const values = new Map();
    function overlay(id, value, source) {
      values.set(id, value);
      sources.set(id, source);
    }
    if (animation) {
      for (const q of project.parameters) {
        if (project.tracks[q.id]?.length || animation[q.id] !== q.value)
          overlay(q.id, animation[q.id], 'Анимация');
      }
    }
    for (const [id, value] of Object.entries(camera || {})) overlay(id, value, 'Камера');
    for (const expression of expressions)
      for (const [id, value] of Object.entries(expression.values)) overlay(id, value, expression.name);
    const parameters = project.parameters.map(q => values.has(q.id) ? {...q, value: values.get(q.id)} : q);
    return {pose: {...project, parameters}, sources};
  }

  function current(now=performance.now()) {
    const p = S.project;
    const host=typeof StreamHost==='undefined'?null:StreamHost;
    if(host?.away()){
      const idle=mix(p,null,null,[]);
      host.animate(idle,now);
      return {...idle,moving:true};
    }
    const expressions = [...active.keys()].map(id => p.expressions.find(e => e.id === id)).filter(Boolean);
    const control=typeof ExpressionControl!=='undefined'?ExpressionControl:null;
    const rules=typeof Reactions!=='undefined'?Reactions:null;
    const live=!!(control?.live?.(now)||rules?.active()||S.captureValues||PerformanceRig.micActive()||S.gesturePose||expressions.length||PerformanceRig.settling(now));
    const animation=S.gestureMix??(S.playing||S.previewAtCursor?animatedValues(p,S.time,!live):null);
    const base=mix(p,animation,S.captureValues,[]);
    const opening=host?.ai()?host.aiVoice(base,now):PerformanceRig.voice(base,now);
    control?.mix?.(base,now);
    const voiceOwnsMouth=opening&&base.sources.get('ParamMouthOpenY')!=='MCP';
    host?.animate(base,now);
    const reaction=rules?.update(base,now)??{expressions:[]};
    transitions??=new EmotionTransition();
    const result=transitions.evaluate(base,[...reaction.expressions,...expressions],now);
    if(reaction.moving)result.moving=true;
    if(S.gesturePose)result.pose={...result.pose,parameters:result.pose.parameters.map(q=>
      Object.hasOwn(S.gesturePose,q.id)?{...q,value:S.gesturePose[q.id]}:q)};
    // A held expression can change smile or cheeks without freezing speech.
    // An explicit MCP pose or a timed speech track retains its own mouth.
    if(voiceOwnsMouth)VoiceMotion.finish(result,opening.value,opening.weight,opening.label);
    control?.finishSpeech?.(result,now);
    if(live||reaction.live||host?.wantsFrames())PerformanceRig.step(result,now);
    return result;
  }

  // Keep the frame still through head turns and blinks. A moving bounding box
  // produces artificial zoom during the very motions the artist wants to judge.
  function previewBox(p, mode) {
    const full=[0,0,p.width,p.height];
    if(mode==='full')return full;
    if(framing?.project===p && framing.revision===S.revision && framing.mode===mode)return framing.box;
    const neutral={...p,parameters:p.parameters.map(q=>({...q,value:q.default}))};
    const ev=Rig.evaluator(neutral);
    const heads=p.layers.filter(l=>l.visible&&!l.mask_only&&
      (l.role!==undefined?Avatar.head(l):HeadTurn.classify(l.name))==='face');
    const faces=heads.map(l=>HeadTurn.bounds(ev(l))).sort((a,b)=>b[2]*b[3]-a[2]*a[3]);
    let box=full;
    if(faces.length){
      const [x,y,w,h]=faces[0], unit=Math.max(w,h),cx=x+w/2;
      const close=mode==='face';
      const bw=Math.min(p.width,unit*(close?2.16:4.25));
      const bh=Math.min(p.height,unit*(close?2.02:3.88));
      box=[Math.max(0,Math.min(p.width-bw,cx-bw/2)),
           Math.max(0,Math.min(p.height-bh,y+h*.54-unit*.853)),bw,bh];
    }else{
      // Fallback for hand-painted models with no face role or descriptive names.
      const factor=mode==='face'?.46:.76;
      box=[p.width*(1-factor)/2,0,p.width*factor,p.height*factor];
    }
    framing={project:p,revision:S.revision,mode,box};
    return box;
  }

  function paint() {
    pendingFrame = 0;
    if (!S.project || !renderer) return;
    const now=performance.now();
    const {pose:performancePose,sources,moving}=current(now);
    PerformanceRig.sample(performancePose);
    const pose=VoiceInput.preview(performancePose,sources,now);
    if(moving||PerformanceRig.busy()||StreamHost.wantsFrames())request();
    const canvas = $('#live-canvas'), area = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(area.width * dpr), height = Math.round(area.height * dpr);
    if ((!width || !height) && !StageLight.hasOutput() && !PerformanceRig.streaming() && !Rehearsal.active()) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const g = canvas.getContext('2d');
    const stageOnly=document.body.classList.contains('stage-only');
    const mode=stageOnly?'full':$('#live-framing').value;
    const [x,y,w,h]=previewBox(S.project,mode);
    const scale = (stageOnly?1:.94) * Math.min(width / w, height / h);
    const dx=width/2-(x+w/2)*scale;
    let dy=height/2-(y+h/2)*scale;
    if(mode!=='full')dy=Math.min(dy,height*.035);
    g.clearRect(0, 0, width, height);
    g.imageSmoothingQuality=scale<1?'high':'low';
    const deform=Rig.evaluator(pose), lighting=StageLight.frame(pose,S.images);
    const scene=Reactions.decorate(renderer.render(pose,S.images,deform,lighting),pose,deform);
    StageLight.preview(g,scene,pose,S.images,{dx,dy,scale,stageOnly,mode});
    if(StageLight.hasOutput()||PerformanceRig.streaming()||Rehearsal.active()){
      const clean=lighting?.diagnostic ? Reactions.decorate(renderer.render(pose,S.images,deform,lighting.light.enabled?{...lighting,diagnostic:false}:null),pose,deform) : scene;
      const program=StageLight.compose(clean,pose,S.images);
      if(StageLight.hasOutput())StageLight.present(program);
      PerformanceRig.present(program);
      if(Rehearsal.active())Rehearsal.frame(program);
    }
    if ($('#live-sources').open) {
      pose.parameters.forEach((q, i) => {
        if (channelRows[i]) channelRows[i].textContent = (sources.get(q.id) || 'Холст') + ' · ' + Number(q.value.toFixed(2));
      });
    }
  }

  function paintNow() {
    // WKWebView can throttle animation frames in a background editor.
    // Present the fully decoded scene once before reporting editor readiness.
    cancelAnimationFrame(pendingFrame);
    paint();
  }

  function request() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(paint);
  }

  function updateButtons() {
    for (const button of $$('[data-perform]'))
      button.setAttribute('aria-pressed', String(active.has(button.dataset.perform)));
    const release = $('#release-mcp');
    $('#release-emotions').disabled=!active.size&&!(typeof Reactions!=='undefined'&&Reactions.active());
    if (release) release.hidden = !mcpIds().length&&!(typeof ExpressionControl!=='undefined'&&ExpressionControl.live?.());
    request();
  }

  function clearRemote(){
    for(const [id,owners] of active){owners.delete('mcp');if(!owners.size)active.delete(id)}
    transitions=null;updateButtons();
  }
  function handoff(){
    active.clear();ExpressionControl.resetLive();Reactions.release();transitions=null;
    PerformanceRig.clearPhysics();updateButtons();
  }
  function setOwner(id, owner, enabled) {
    if(enabled&&typeof StreamHost!=='undefined'&&StreamHost.away())return;
    const now=performance.now();
    current(now);
    const expression=S.project.expressions.find(e=>e.id===id);
    if(enabled&&expression?.kind==='state'){
      for(const e of S.project.expressions)if(e.id!==id&&e.kind==='state')active.delete(e.id);
    }
    const owners = active.get(id) || new Set();
    if (enabled) owners.add(owner);
    else owners.delete(owner);
    if (owners.size) active.set(id,owners);
    else active.delete(id);
    current(now);
    updateButtons();
  }

  function trigger(id, owner, pressed) {
    const expression = S.project?.expressions?.find(e => e.id === id);
    if (!expression) return;
    if (expression.mode === 'toggle') {
      if(pressed){
        const owner=active.get(id)?.has('audition')?'audition':'toggle';
        setOwner(id,owner,!active.get(id)?.has(owner));
      }
    } else {
      setOwner(id,owner,pressed);
      if(pressed&&active.get(id)?.has('audition'))setOwner(id,'audition',false);
    }
  }

  function mcpIds() {
    return [...active].filter(([,owners]) => owners.has('mcp')).map(([id]) => id);
  }

  function releaseOwner(owner) {
    for(const [id,owners] of active)if(owners.has(owner))setOwner(id,owner,false);
  }

  function reconcileStates(){
    const states=[...active.keys()].filter(id=>S.project.expressions.some(e=>e.id===id&&e.kind==='state'));
    for(const id of states.slice(0,-1))active.delete(id);
  }

  function releaseHolds() {
    for (const owner of ['keyboard','pointer','button','assistive']) releaseOwner(owner);
    updateButtons();
  }

  const allowedKey = code => /^(Digit[0-9]|Key[A-Z])$/.test(code) && !['KeyV','KeyM','KeyH'].includes(code);
  const keyLabel = code => code.replace(/^(Digit|Key)/, '');
  function onKey(event, pressed) {
    if (!S.project || !allowedKey(event.code)) return;
    if (pressed && (event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        $('#dialog').open || event.target.closest?.('input,textarea,select,[contenteditable="true"]'))) return;
    const expression = S.project.expressions.find(e => e.key === event.code);
    if (!expression) return;
    if (!pressed && !active.get(expression.id)?.has('keyboard')) return;
    event.preventDefault();
    trigger(expression.id, 'keyboard', pressed);
  }

  function renderPanel() {
    VoiceInput.syncModel();StreamHost.sync();
    const p = S.project;
    p.expressions ??= defaults(p);
    for (const id of active.keys()) if (!p.expressions.some(e => e.id === id)) active.delete(id);
    reconcileStates();
    const list = $('#live-expressions');
    releaseOwner('pointer');
    releaseOwner('button');
    list.innerHTML = p.expressions.map(e => `<div class="expression-card">
      <button type="button" data-perform="${esc(e.id)}" aria-pressed="${active.has(e.id)}" title="${e.mode==='hold'?'Пока держу':'Переключать'}">
        ${e.key ? '<kbd>'+esc(keyLabel(e.key))+'</kbd>' : ''}<span>${esc(e.name)}</span>
      </button><button type="button" class="edit-expression" data-edit-expression="${esc(e.id)}" aria-label="Настроить выражение ${esc(e.name)}">⋯</button></div>`).join('');
    for (const button of $$('[data-perform]', list)) {
      const id = button.dataset.perform;
      button.onpointerdown = event => {
        if (event.button !== 0) return;
        button.setPointerCapture(event.pointerId);
        trigger(id, 'pointer', true);
      };
      button.onlostpointercapture = () => trigger(id, 'pointer', false);
      button.onkeydown = event => {
        if (!['Space','Enter'].includes(event.code)) return;
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) trigger(id, 'button', true);
      };
      button.onkeyup = event => {
        if (!['Space','Enter'].includes(event.code)) return;
        event.preventDefault(); event.stopPropagation(); trigger(id, 'button', false);
      };
      button.onblur = () => trigger(id, 'button', false);
      // Assistive technology can send click without pointer or keyboard events.
      button.onclick = event => {
        if (event.detail === 0) {
          trigger(id, 'assistive', true);
          if (p.expressions.find(e => e.id === id)?.mode === 'hold') trigger(id, 'assistive', false);
        }
      };
    }
    for (const button of $$('[data-edit-expression]', list))
      button.onclick = () => editExpression(p.expressions.find(e => e.id === button.dataset.editExpression));
    $('#live-channel-list').innerHTML = p.parameters.map(q =>
      `<div><span>${esc(q.name)}</span><output></output></div>`).join('');
    channelRows = $$('#live-channel-list output');
    updateButtons();
  }

  function drawPortrait(canvas, base, values) {
    if(!renderer||!S.images.size)return;
    const pose={...base,parameters:base.parameters.map(q=>Object.hasOwn(values,q.id)?{...q,value:values[q.id]}:q)};
    const deform=Rig.evaluator(pose);
    const face=pose.layers.find(l=>!l.mask_only&&(l.role!==undefined?Avatar.head(l):HeadTurn.classify(l.name))==='face');
    let cx=pose.width/2,cy=pose.height/2,size=Math.max(pose.width,pose.height);
    if(face){
      const [x,y,w,h]=HeadTurn.bounds(deform(face));
      cx=x+w/2;cy=y+h*.45;size=Math.max(w,h)*1.43;
    }
    const g=canvas.getContext('2d');
    g.clearRect(0,0,canvas.width,canvas.height);
    g.drawImage(renderer.render(pose,S.images,deform),cx-size/2,cy-size/2,size,size,0,0,canvas.width,canvas.height);
  }

  function editExpression(existing, palette=false) {
    const p=S.project;
    if(!existing&&p.expressions.length>=128){toast('В проекте уже 128 выражений',true);return;}
    const old=existing||{name:'',key:'',mode:palette?'toggle':'hold',kind:palette?'state':'overlay',values:{}};
    const preview=current().pose, presets=EmotionPresets.available(p);
    const captured=EmotionPresets.capture(p,preview);
    let key=old.key,baseValues=null;
    modal(existing?'Настроить выражение':palette?'Палитра эмоций':'Новое выражение',`<form id="expression-form">
      ${!existing?`<div class="emotion-choices" aria-label="Шаблоны эмоций">${presets.map(t=>`<button type="button" data-emotion="${t.id}" aria-pressed="false"><canvas width="100" height="100" aria-hidden="true"></canvas><span>${t.name}</span></button>`).join('')}</div>
      ${!presets.length?'<p class="hint">Шаблоны появятся, когда у параметров мимики будут ключевые формы. Ниже можно выбрать параметры вручную.</p>':''}
      <button type="button" id="capture-emotion" ${Object.keys(captured).length?'':'disabled'} title="Сохранить изменённые параметры лица из текущего предпросмотра">Взять мимику из предпросмотра</button>`:''}
      <div class="emotion-draft"><canvas id="emotion-portrait" width="190" height="190" aria-label="Предпросмотр выражения"></canvas><div>
        <div class="field"><label for="expr-name">Название</label><input id="expr-name" required maxlength="80" placeholder="Название эмоции" value="${esc(old.name)}"></div>
        ${!existing?`<label class="field" id="emotion-strength-row" hidden>Сила эмоции <output id="emotion-strength-label">100%</output><input id="emotion-strength" type="range" min="0" max="100" value="100"></label>`:''}
        <div class="field"><label for="expr-kind">При включении</label><select id="expr-kind"><option value="state">Сменить эмоцию</option><option value="overlay">Наложить жест</option></select></div>
      </div></div>
      <div class="two-fields"><div class="field"><label for="expr-in">Вход, мс</label><input id="expr-in" type="number" min="0" max="5000" step="1" required value="${EmotionTransition.duration(old,'fade_in_ms')}"></div>
      <div class="field"><label for="expr-out">Выход, мс</label><input id="expr-out" type="number" min="0" max="5000" step="1" required value="${EmotionTransition.duration(old,'fade_out_ms')}"></div></div>
      <details id="emotion-options" ${existing||!palette?'open':''}><summary>Клавиша и параметры лица</summary>
      <div class="two-fields"><div class="field"><label for="expr-key">Горячая клавиша</label><button type="button" id="expr-key">${esc(keyLabel(key))||'Назначить'}</button></div>
      <div class="field"><label for="expr-mode">Кнопка</label><select id="expr-mode"><option value="hold">Пока держу</option><option value="toggle">Переключать</option></select></div></div>
      <fieldset class="expression-values"><legend>Параметры выражения</legend>${p.parameters.map((q,i)=>`<div><label><input type="checkbox" data-expr-param="${i}" ${Object.hasOwn(old.values,q.id)?'checked':''}> ${esc(q.name)}</label>
        <input type="number" required aria-label="Значение: ${esc(q.name)}" min="${q.min}" max="${q.max}" step="any" value="${old.values[q.id]??q.value}"></div>`).join('')}</fieldset></details>
      <p role="status" id="expr-message"></p><div class="dialog-actions">${existing?'<button type="button" class="danger" id="expr-delete">Удалить</button>':''}<button type="submit">Сохранить</button>
      <button type="submit" class="primary" value="perform">Сохранить и включить</button></div></form>`,{keepPlaying:true});
    const form=$('#expression-form'), checks=$$('[data-expr-param]',form), portrait=$('#emotion-portrait');
    const message=$('#expr-message');
    const entries=()=>Object.fromEntries(checks.filter(c=>c.checked&&c.parentElement.nextElementSibling.validity.valid).map(c=>[p.parameters[+c.dataset.exprParam].id,c.parentElement.nextElementSibling.valueAsNumber]));
    const paintDraft=()=>drawPortrait(portrait,preview,entries());
    function setValues(values){
      checks.forEach((c,i)=>{
        const q=p.parameters[i],input=c.parentElement.nextElementSibling;
        c.checked=Object.hasOwn(values,q.id);input.disabled=!c.checked;
        input.value=c.checked?values[q.id]:q.value;
      });
      paintDraft();
    }
    function pick(id,name,values){
      baseValues=values;
      $('#expr-name').value=name;$('#emotion-strength-row').hidden=false;
      $('#emotion-strength').value=100;$('#emotion-strength-label').value='100%';
      for(const b of $$('[data-emotion]',form))b.setAttribute('aria-pressed',String(b.dataset.emotion===id));
      setValues(values);
    }
    for(const button of $$('[data-emotion]',form)){
      const t=presets.find(t=>t.id===button.dataset.emotion);
      drawPortrait($('canvas',button),preview,t.values);
      button.onclick=()=>pick(t.id,t.name,t.values);
    }
    if(!existing){
      $('#capture-emotion').onclick=()=>pick(null,'Моя эмоция',captured);
      $('#emotion-strength').oninput=e=>{
        $('#emotion-strength-label').value=e.target.value+'%';setValues(EmotionPresets.scaled(p,baseValues,e.target.valueAsNumber/100));
      };
    }
    $('#expr-mode').value=old.mode;$('#expr-kind').value=old.kind||'overlay';
    const assign=$('#expr-key');
    assign.onclick=()=>{assign.textContent='Нажмите клавишу';message.textContent='Буква или цифра. Backspace снимает привязку.';};
    assign.onkeydown=event=>{
      if(['Tab','Escape'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();
      if(['Backspace','Delete'].includes(event.key))key='';
      else if(allowedKey(event.code)&&!(event.metaKey||event.ctrlKey||event.altKey||event.shiftKey))key=event.code;
      else{message.textContent='Выберите букву или цифру. H, M и V заняты инструментами.';return;}
      assign.textContent=keyLabel(key)||'Назначить';message.textContent='';
    };
    for(const check of checks){
      const input=check.parentElement.nextElementSibling;
      input.disabled=!check.checked;
      function manual(){
        if(!existing){
          baseValues=null;$('#emotion-strength-row').hidden=true;
          for(const b of $$('[data-emotion]',form))b.setAttribute('aria-pressed','false');
        }
        paintDraft();
      }
      check.onchange=()=>{input.disabled=!check.checked;manual();};input.oninput=manual;
    }
    if(palette&&presets.length)pick(presets[0].id,presets[0].name,presets[0].values);else paintDraft();
    form.onsubmit=safely(event=>{
      event.preventDefault();
      if(p!==S.project){closeModal();return;}
      const name=$('#expr-name').value.trim(),values=entries();
      if(!name||!Object.keys(values).length){message.textContent='Укажите название и выберите хотя бы один параметр.';return;}
      if(key&&p.expressions.some(e=>e.id!==existing?.id&&e.key===key)){message.textContent='Эта клавиша уже назначена другому выражению.';return;}
      const expr={id:existing?.id||crypto.randomUUID(),name,key,mode:$('#expr-mode').value,kind:$('#expr-kind').value,values,
        fade_in_ms:$('#expr-in').valueAsNumber,fade_out_ms:$('#expr-out').valueAsNumber};
      current(); // Sample the old targets before an active card is edited.
      const atCursor=S.previewAtCursor;
      change(()=>{if(existing)p.expressions[p.expressions.indexOf(existing)]=expr;else p.expressions.push(expr);});
      S.previewAtCursor=atCursor;
      if(event.submitter?.value==='perform')setOwner(expr.id,'audition',true);
      closeModal();request();
    });
    if(existing)$('#expr-delete').onclick=()=>{
      current();change(()=>{p.expressions=p.expressions.filter(e=>e.id!==existing.id);});closeModal();
    };
  }

  function init() {
    $('#live-framing').onchange=request;
    $('#release-mcp').onclick = () => {ExpressionControl.resetLive();releaseOwner('mcp');updateButtons();};
    $('#new-expression').onclick=()=>editExpression();
    $('#emotion-palette').onclick=()=>editExpression(null,true);
    $('#release-emotions').onclick=()=>{
      const now=performance.now();current(now);active.clear();StreamHost.clear();Reactions.release();current(now);updateButtons();
    };
    $('#live-sources').ontoggle = request;
    $('#live-camera').onclick = () => Capture.active || Capture.starting ? stopCapture() : startCapture();
    window.addEventListener('keydown', e => onKey(e, true));
    window.addEventListener('keyup', e => onKey(e, false));
    window.addEventListener('blur', releaseHolds);
    document.addEventListener('visibilitychange', () => {if (document.hidden) releaseHolds();});
    new ResizeObserver(request).observe($('#live-stage'));
  }
  return {previewBox, init, reset, handoff, clearRemote, renderPanel, request, paintNow, mix, current, defaults, animatedValues, allowedKey,
    activeIds:() => [...active.keys()], mcpIds, setRemote:(id,on) => setOwner(id,'mcp',on)};
})();
