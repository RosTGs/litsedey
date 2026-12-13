'use strict';
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = x => JSON.parse(JSON.stringify(x));
const S = {physicsPreview:false,project:null, projects:[], token:'', settings:{}, jobs:[], layer:null, param:'ParamAngleX', tab:'model', tool:'move', keyMode:false, time:0, playing:false, dirty:false, revision:0, history:[], future:[], images:new Map(), view:{scale:1,x:0,y:0}, drag:null, savePromise:null, aiDraft:{provider:'fal',endpoint:'fal-ai/flux/schnell',prompt:'',inputs:'{}',checkpoint:'',workflow:'',reference:false}};
const canvas=$('#canvas'), ctx=canvas.getContext('2d');
const iconPaths={model:'M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',capture:'M3 5h12v14H3V5Zm12 5 6-4v12l-6-4',animation:'m8 5 11 7-11 7V5Z',ai:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z',move:'m4 3 15 10-7 1-3 7-5-18Z',mesh:'M4 4h16v16H4V4ZM4 4l16 16M20 4 4 20M12 4v16M4 12h16'};
const icon=name=>`<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"></path></svg>`;
let renderer;try{renderer=new SceneRenderer();}catch(e){console.warn(e.message);}
let toastTimer;
function toast(message,error=false){const el=$('#toast');el.textContent=message;el.classList.toggle('error',error);el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,error?8500:4500);}
async function api(path,data){const response=await fetch('/api/'+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Studio-Token':S.token},body:data===undefined?undefined:JSON.stringify(data)});const result=await response.json();if(!response.ok){const e=Error(result.error||'Ошибка запроса');e.code=result.code;e.status=response.status;throw e;}return result;}
function safely(fn){return async e=>{try{await fn(e);}catch(error){toast(error.message,true);}};}
function checkpoint(){if(!S.project)return;S.history.push(clone(S.project));if(S.history.length>40)S.history.shift();S.future=[];}
function dirty(){S.previewAtCursor=false;S.dirty=true;S.revision++;$('#save-status').textContent='Не сохранено';}
function layer(){return S.project&&[...S.project.layers,...(S.project.deformers||[])].find(x=>x.id===S.layer);}
function parameter(){return S.project?.parameters.find(x=>x.id===S.param);}
function change(fn,refresh=true){const before=clone(S.project);checkpoint();try{fn();if(S.project.parameters.length>192)throw Error('Не более 192 параметров');if(S.project.layers.length>384)throw Error('В проекте не может быть больше 384 слоёв');dirty();Theatre.invalidate();if(refresh)render();else draw();}catch(e){S.project=before;S.history.pop();render();throw e;}}
async function save(){
  if(S.savePromise){await S.savePromise;if(S.dirty)return save();return;}
  if(!S.project||!S.dirty)return;
  if(S.conflict){showSaveConflict();throw Error('Сначала сохраните конфликтующие изменения копией.');}
  const revision=S.revision,p=clone(S.project);$('#save-status').textContent='Сохраняется…';
  S.savePromise=api('save',{project:p});
  try{const saved=await S.savePromise;S.project._revision=saved._revision;S.project.feature_version=saved.feature_version;if(S.revision===revision){S.dirty=false;$('#save-status').textContent='Сохранено локально';}}
  catch(e){$('#save-status').textContent='Ошибка сохранения';if(e.code==='revision_conflict'){S.conflict=true;showSaveConflict();}throw e;}finally{S.savePromise=null;}
}
async function refreshProjects(){const data=await api('bootstrap');S.projects=data.projects;S.settings=data.settings;S.jobs=data.jobs;renderProjectList();}
function renderProjectList(){$('#project-select').title=S.project?.name||'Проекты';$('#project-select').innerHTML=S.projects.map(p=>`<option value="${esc(p.id)}" ${p.id===S.project?.id?'selected':''}>${esc(p.name)}</option>`).join('');}
async function loadProject(id){S.editorReady=false;
  let next;
  try {await save();next=Rig.normalize(await api('projects/'+encodeURIComponent(id)));}
  catch(error){S.editorReady=!!S.project;throw error;}
  stopCapture();stop();LivePreview.reset();StageLight.reset();S.project=next;S.physicsPreview=!!next.physics?.length;S.vertex=null;S.layer=firstPaintLayer();S.viewProject=null;Theatre.reset();S.expandedDeformers=new Set();S.selectedVertices=[];S.history=[];S.future=[];S.dirty=false;S.keyMode=false;S.comboMode=false;S.time=0;S.param=S.project.parameters[0]?.id;render();await loadImages();draw();LivePreview.paintNow();S.editorReady=true;}
async function adopt(p){S.editorReady=false;stopCapture();stop();LivePreview.reset();StageLight.reset();S.project=Rig.normalize(p);S.physicsPreview=!!p.physics?.length;S.vertex=null;S.layer=firstPaintLayer();S.viewProject=null;Theatre.reset();S.param=p.parameters[0]?.id;S.history=[];S.future=[];S.dirty=false;S.keyMode=false;S.comboMode=false;S.time=0;await refreshProjects();render();await loadImages();draw();LivePreview.paintNow();S.editorReady=true;}
async function loadImages(){
  const p=S.project,used=new Set(p.layers.flatMap(l=>[l.asset,l.normal_asset,...(l.normal_poses||[]).map(v=>v.asset)].filter(Boolean)));
  for(const asset of [p.scene?.asset,p.scene?.normal_asset])if(asset)used.add(asset);
  for(const id of S.images.keys())if(!used.has(id))S.images.delete(id);
  await Promise.all([...used].map(async id=>{
    if(S.images.has(id))return;
    const img=new Image();img.src='/assets/'+encodeURIComponent(id);await img.decode();
    if(S.project===p)S.images.set(id,img);
  }));
  if(S.project===p)Theatre.imagesReady();
}
function render(){
  if(!S.project)return;
  Theatre.workspace();$('#canvas-size').textContent=`${S.project.width} × ${S.project.height} px · Слоёв ${S.project.layers.length} · Деформеров ${S.project.deformers.length} · Параметров ${S.project.parameters.length}`;
  $('#save-status').textContent=S.conflict?'Есть другая версия':S.dirty?'Не сохранено':'Сохранено локально';
  $('#empty-canvas').hidden=!!S.project.layers.length;
  $('#undo').disabled=!S.history.length;$('#redo').disabled=!S.future.length;
  Workspace.sync();
  $('#hand-tool').classList.toggle('selected',S.tool==='hand');$('#move-tool').classList.toggle('selected',S.tool==='move');$('#mesh-tool').classList.toggle('selected',S.tool==='mesh');
  $('#move-tool').setAttribute('aria-pressed',String(S.tool==='move'));$('#mesh-tool').setAttribute('aria-pressed',String(S.tool==='mesh'));
  renderLayers();renderInspector();renderTimeline();renderProjectList();LivePreview.renderPanel();StageLight.panel();Theatre.finish();draw();
}
function renderLayers(){
  Theatre.layers();
  bindRigTree();
  $$('[data-layer]').forEach(b=>b.onclick=()=>{S.layer=b.dataset.layer;Theatre.selectLayer();S.vertex=null;S.selectedVertices=[];S.keyMode=false;S.comboMode=false;render();});
  $$('[data-eye]').forEach(b=>b.onclick=()=>change(()=>{const l=S.project.layers.find(l=>l.id===b.dataset.eye);l.visible=!l.visible;}));
}
function renderInspector(){
  const el=$('#inspector');
  if(Theatre.specialInspector(el))return;
  if(S.tab==='capture'){renderCapture(el);return;}
  if(S.tab==='ai'){renderAI(el);return;}
  const l=layer(),p=parameter();
  const intro=S.tab==='animation'?animationHTML():'';
  el.innerHTML=`<div class="inspector-header"><h2>${S.tab==='animation'?'Ключевые кадры':'Свойства модели'}</h2></div>${intro}
  ${S.tab==='model'?`<section class="inspector-section">${l&&!l.type?`<div class="field"><label for="layer-name">Имя слоя</label><input id="layer-name" value="${esc(l.name)}" maxlength="120"></div><div class="field"><label for="opacity">Непрозрачность <span id="opacity-value">${Math.round(l.opacity*100)}%</span></label><input id="opacity" type="range" min="0" max="1" step="0.01" value="${l.opacity}"></div><div class="mini-actions"><button id="layer-up">Выше ↑</button><button id="layer-down">Ниже ↓</button><button id="layer-copy">Копия</button></div><details><summary>Трансформация и сетка</summary><div class="two-fields"><div class="field"><label for="scale-factor">Масштаб, %</label><input id="scale-factor" type="number" min="10" max="300" value="100"></div><div class="field"><label for="rotation">Поворот, °</label><input id="rotation" type="number" min="-180" max="180" value="0"></div></div><button id="transform-layer" class="wide">Применить к базовой форме</button><p class="hint">${l.vertices.length} вершин · ${l.triangles.length} треугольника. Перемещение: V. Вершины: M. Стрелки: 1 px; Shift: 10 px.</p><button id="remove-layer" class="wide danger danger-zone">Удалить слой</button></details>`:'<p class="hint">Выберите слой или настройте деформер ниже.</p>'}</section>`:''}
  ${editorInspectorHTML(l)}${opacityEditorHTML(l,p)}${rigInspectorHTML(l)}<section class="inspector-section"><div class="inline" style="justify-content:space-between"><h3>Параметры</h3><button id="add-param" class="square" aria-label="Добавить параметр">+</button></div>
  ${S.tab==='model'&&l&&p?`<div class="key-mode"><label class="check"><input id="key-mode" type="checkbox" ${S.keyMode?'checked':''}> Редактировать ключевую форму</label><p>${S.keyMode?(S.comboMode?'Правка сочетания: '+esc(S.param)+' × '+esc(S.comboSecond):'Перетаскивание вершин записывает форму выбранного параметра.'):'Включите, чтобы связать движение сетки с параметром.'}</p><div class="key-buttons">${[...new Set([p.min,p.default,p.max])].map(v=>`<button data-key="${v}" class="${l.keys[p.id]?.some(k=>k.value===v)?'has-key':''}">${v} ${l.keys[p.id]?.some(k=>k.value===v)?'◆':'◇'}</button>`).join('')}</div>${S.keyMode?'<button id="remove-key" class="quiet wide" style="font-size:11px">Удалить текущую форму</button>':''}</div>`:''}
  <div class="field"><label for="parameter-search">Найти параметр</label><input id="parameter-search" type="search" value="${esc(S.parameterSearch||'')}" placeholder="Поворот, глаз, рот…"></div><div id="parameter-list">${S.project.parameters.map(q=>`<div class="param ${q.id===S.param?'active':''}"><div class="param-title"><button data-param-select="${esc(q.id)}">${esc(q.name)}</button><input type="number" aria-label="${esc(q.name)} — значение" data-param-number="${esc(q.id)}" min="${q.min}" max="${q.max}" step="0.01" value="${Number(q.value.toFixed(2))}"></div><input type="range" aria-label="${esc(q.name)}" data-param="${esc(q.id)}" min="${q.min}" max="${q.max}" step="${(q.max-q.min)/200}" value="${q.value}"><div class="param-code"><span>${esc(q.id)}</span><span>${allNodes().some(l=>l.keys[q.id]?.length||l.opacity_keys?.[q.id]?.length||(l.combinations||[]).some(c=>c.parameters.includes(q.id)&&c.keys.length))?'◆ связан':'◇ без форм'}</span></div></div>`).join('')}</div><button id="reset-params" class="quiet wide" style="margin-top:12px">Сбросить параметры</button></section>`;
  if(l&&!l.type&&S.tab==='model'){
    $('#layer-name').onchange=e=>change(()=>l.name=e.target.value.trim()||'Слой');
    $('#opacity').onpointerdown=checkpoint;$('#opacity').onkeydown=()=>{if(!S.opacityKeyboard){checkpoint();S.opacityKeyboard=true;}};$('#opacity').onkeyup=()=>S.opacityKeyboard=false;
    $('#opacity').oninput=e=>{Theatre.invalidate();l.opacity=+e.target.value;$('#opacity-value').textContent=Math.round(l.opacity*100)+'%';dirty();draw();};
    $('#layer-up').onclick=()=>change(()=>{const i=S.project.layers.indexOf(l);if(i<S.project.layers.length-1)[S.project.layers[i],S.project.layers[i+1]]=[S.project.layers[i+1],l];});
    $('#layer-down').onclick=()=>change(()=>{const i=S.project.layers.indexOf(l);if(i>0)[S.project.layers[i],S.project.layers[i-1]]=[S.project.layers[i-1],l];});
    $('#layer-copy').onclick=()=>change(()=>{const c=clone(l);delete c.dynamics;c.id=crypto.randomUUID();c.name=(l.name+' · копия').slice(0,120);S.project.layers.splice(S.project.layers.indexOf(l)+1,0,c);S.layer=c.id;});
    $('#remove-layer').onclick=()=>change(()=>{S.project.layers=S.project.layers.filter(q=>q!==l);S.project.layers.forEach(q=>q.masks=(q.masks||[]).filter(id=>id!==l.id));S.layer=S.project.layers.at(-1)?.id;S.keyMode=false;S.comboMode=false;});
    $('#transform-layer').onclick=safely(()=>{const factor=+$('#scale-factor').value/100,angle=+$('#rotation').value*Math.PI/180;if(!Number.isFinite(factor)||factor<.1||factor>3||!Number.isFinite(angle))throw Error('Проверьте масштаб и угол');change(()=>{const cx=l.vertices.reduce((s,v)=>s+v[0],0)/l.vertices.length,cy=l.vertices.reduce((s,v)=>s+v[1],0)/l.vertices.length;const rotate=([x,y])=>[factor*(x*Math.cos(angle)-y*Math.sin(angle)),factor*(x*Math.sin(angle)+y*Math.cos(angle))];l.vertices=l.vertices.map(([x,y])=>{const [a,b]=rotate([x-cx,y-cy]);return [cx+a,cy+b];});[...Object.values(l.keys).flat(),...(l.combinations||[]).flatMap(c=>c.keys)].forEach(k=>k.delta=k.delta.map(rotate));S.keyMode=false;S.comboMode=false;});});
  }
  bindOpacityEditor(l,p);bindRigInspector(l);bindAnimation();bindEditorInspector(l);
  $('#add-param').onclick=addParamDialog;const filterParams=()=>{$$('.param').forEach(el=>el.hidden=!el.textContent.toLocaleLowerCase().includes((S.parameterSearch||'').toLocaleLowerCase()));};$('#parameter-search').oninput=e=>{S.parameterSearch=e.target.value;filterParams();};filterParams();
  if($('#key-mode'))$('#key-mode').onchange=e=>{S.comboMode=false;S.keyMode=e.target.checked;if(S.keyMode){checkpoint();isolate();ensureKey();dirty();}render();};
  $$('[data-key]').forEach(b=>b.onclick=()=>{checkpoint();S.comboMode=false;p.value=+b.dataset.key;S.keyMode=true;isolate();ensureKey();dirty();render();});
  if($('#remove-key'))$('#remove-key').onclick=()=>change(()=>{if(S.comboMode){const c=activeCombination(),key=ensureCombinationKey();c.keys=c.keys.filter(k=>k!==key);}else l.keys[p.id]=(l.keys[p.id]||[]).filter(k=>Math.abs(k.value-p.value)>1e-6);S.keyMode=false;S.comboMode=false;});
  $$('[data-param-select]').forEach(b=>b.onclick=()=>{S.param=b.dataset.paramSelect;S.keyMode=false;S.comboMode=false;renderInspector();renderTimeline();draw();});
  $$('[data-param]').forEach(input=>{
    input.onpointerdown=()=>{checkpoint();S.keyMode=false;S.comboMode=false;};input.onkeydown=()=>{if(!input.dataset.edit){checkpoint();input.dataset.edit='1';S.keyMode=false;S.comboMode=false;}};input.onkeyup=()=>delete input.dataset.edit;
    input.oninput=()=>{const q=S.project.parameters.find(q=>q.id===input.dataset.param);PerformanceRig.manualInput(q.id,()=>{q.value=+input.value;S.param=q.id;dirty()});syncParams();draw();};input.onchange=()=>{renderInspector();renderTimeline();};
  });
  $$('[data-param-number]').forEach(input=>input.onchange=()=>change(()=>{const q=S.project.parameters.find(q=>q.id===input.dataset.paramNumber);const n=+input.value;q.value=Number.isFinite(n)?Math.min(q.max,Math.max(q.min,n)):q.default;S.param=q.id;S.keyMode=false;S.comboMode=false;}));
  Theatre.inspector(el,l);
  $('#reset-params').onclick=()=>change(()=>{S.project.parameters.forEach(q=>q.value=q.default);S.keyMode=false;S.comboMode=false;});
}
function syncParams(){
  const qs=new Map(S.project.parameters.map(q=>[q.id,q.value]));
  for(const el of $$('[data-param]'))el.value=qs.get(el.dataset.param);
  for(const el of $$('[data-param-number]'))el.value=Number(qs.get(el.dataset.paramNumber).toFixed(2));
  Theatre.sync();
}
function isolate(){for(const q of S.project.parameters)if(q.id!==S.param)q.value=q.default;}
function ensureKey(){if(S.comboMode)return ensureCombinationKey();const l=layer(),p=parameter();if(!l||!p)return null;l.keys[p.id]??=[];let k=l.keys[p.id].find(k=>Math.abs(k.value-p.value)<1e-6);if(!k){const delta=parameterDelta(l,p);k={value:p.value,delta};l.keys[p.id].push(k);}return k;}
function parameterDelta(l,p){if(l.type==='rotation'&&l.rotation_mode==='polar')return Rig.local({...l,keys:{[p.id]:l.keys[p.id]||[]},combinations:[]},[p]).map((v,i)=>v.map((x,j)=>x-l.vertices[i][j]));return Rig.delta(l,p);}
function vertices(l){return Rig.world(l,S.project);}
function resizeCanvas(){const box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1,w=Math.round(box.width*dpr),h=Math.round(box.height*dpr);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}return box;}
function fit(){const box=resizeCanvas(),p=S.project;if(!p)return;const scale=Math.max(.02,Math.min((box.width-80)/p.width,(box.height-68)/p.height));S.view={scale,x:(box.width-p.width*scale)/2,y:(box.height-p.height*scale)/2};S.viewProject=p.id;updateZoom();}
function updateZoom(){$('#zoom-label').textContent=Math.round(S.view.scale*100)+'%';}
function zoomAt(factor,cx,cy){const box=canvas.getBoundingClientRect();cx??=box.width/2;cy??=box.height/2;const old=S.view.scale,scale=Math.max(.02,Math.min(16,old*factor)),ratio=scale/old;S.view={scale,x:cx-(cx-S.view.x)*ratio,y:cy-(cy-S.view.y)*ratio};updateZoom();draw();}
function draw(){
  if(!S.project)return;resizeCanvas();if(!canvas.clientWidth||!canvas.clientHeight){LivePreview.request();return;}if(S.viewProject!==S.project.id)Theatre.initialView();const {scale,x,y}=S.view,dpr=window.devicePixelRatio||1,p=S.project,frameWorld=Rig.evaluator(p);
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,canvas.width/dpr,canvas.height/dpr);ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
  Theatre.surface(ctx,p,scale);
  ctx.save();ctx.beginPath();ctx.rect(0,0,p.width,p.height);ctx.clip();
  if(renderer){ctx.imageSmoothingQuality=scale*dpr<1?'high':'low';Theatre.renderArt(frameWorld,dpr);}else{for(const l of p.layers){if(!l.visible)continue;const image=S.images.get(l.asset);if(!image)continue;ctx.globalAlpha=Rig.opacity(l,p.parameters);const vs=vertices(l);for(const triangle of l.triangles)drawTriangle(image,triangle.map(i=>l.uv[i]),triangle.map(i=>vs[i]));}}
  ctx.restore();ctx.globalAlpha=1;if(S.onion&&S.onion.project===S.project.id){ctx.save();ctx.strokeStyle='#6abaff';ctx.globalAlpha=.4;ctx.lineWidth=1/scale;for(const n of S.onion.layers)for(const t of n.triangles){ctx.beginPath();t.forEach((i,j)=>j?ctx.lineTo(...n.vertices[i]):ctx.moveTo(...n.vertices[i]));ctx.closePath();ctx.stroke();}ctx.restore();}
  const l=layer();if(l&&(l.type||l.visible)&&S.tab==='model'){const vs=vertices(l);if(l.type||$('#show-mesh').checked||S.tool==='mesh'||S.keyMode){ctx.strokeStyle=S.keyMode?'#ff8b89':'#ffc981';ctx.lineWidth=1/scale;ctx.globalAlpha=.65;for(const tri of nodeTriangles(l)){ctx.beginPath();tri.forEach((idx,j)=>j?ctx.lineTo(...vs[idx]):ctx.moveTo(...vs[idx]));ctx.closePath();ctx.stroke();}ctx.globalAlpha=1;for(let i=0;i<vs.length;i++){ctx.beginPath();ctx.arc(...vs[i],(S.vertex===i||S.selectedVertices?.includes(i)?5:3)/scale,0,Math.PI*2);ctx.fillStyle='#ffe8bb';ctx.fill();ctx.strokeStyle='#552132';ctx.stroke();}}else if(!Theatre.eyesOpen()){const xs=vs.map(v=>v[0]),ys=vs.map(v=>v[1]);ctx.strokeStyle='#e3aa72';ctx.lineWidth=1/scale;ctx.setLineDash([4/scale,4/scale]);ctx.strokeRect(Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));}}
  ctx.restore();StudioLinks.draw(frameWorld);const badge=$('#edit-badge');badge.classList.toggle('key',S.keyMode);badge.textContent=S.keyMode?`${S.comboMode?'Сочетание · ':''}${parameter()?.name} · ключ ${parameter()?.value}`:S.tab==='capture'?'Проверка захвата · без записи':S.tab==='animation'?(S.physicsPreview?'Анимация · физика':'Анимация'):S.tool==='hand'?'Перемещение холста':S.tool==='insert'?'Добавление точки':S.tool==='mesh'?'Редактирование сетки':'Базовая форма';
  Theatre.onDraw();LivePreview.request();
}
function drawTriangle(image,uv,dest){
  const s=uv.map(([u,v])=>[u*image.naturalWidth,v*image.naturalHeight]);
  const [u0,v0]=s[0],[u1,v1]=s[1],[u2,v2]=s[2];const det=u0*(v1-v2)+u1*(v2-v0)+u2*(v0-v1);if(Math.abs(det)<1e-7)return;
  const coeff=values=>[(values[0]*(v1-v2)+values[1]*(v2-v0)+values[2]*(v0-v1))/det,(values[0]*(u2-u1)+values[1]*(u0-u2)+values[2]*(u1-u0))/det,(values[0]*(u1*v2-u2*v1)+values[1]*(u2*v0-u0*v2)+values[2]*(u0*v1-u1*v0))/det];
  const [a,c,e]=coeff(dest.map(v=>v[0])),[b,d,f]=coeff(dest.map(v=>v[1]));ctx.save();ctx.beginPath();ctx.moveTo(...dest[0]);ctx.lineTo(...dest[1]);ctx.lineTo(...dest[2]);ctx.closePath();ctx.clip();ctx.transform(a,b,c,d,e,f);ctx.drawImage(image,0,0);ctx.restore();
}
function point(event){const rect=canvas.getBoundingClientRect();return [(event.clientX-rect.left-S.view.x)/S.view.scale,(event.clientY-rect.top-S.view.y)/S.view.scale];}
function shift(dx,dy,vertex=null){const l=layer();if(!l||l.locked)return;const vs=vertices(l),selected=S.selectedVertices?.length?S.selectedVertices:[vertex],radius=S.softRadius||0,changes=vs.map((v,i)=>{let weight=1;if(vertex!==null&&!selected.includes(i)){if(!radius)return [0,0];const distance=Math.min(...selected.map(j=>Math.hypot(v[0]-vs[j][0],v[1]-vs[j][1])));weight=Math.max(0,1-distance/radius);weight=weight*weight*(3-2*weight);if(!weight)return [0,0];}const a=Rig.toLocal(l,v,S.project),b=Rig.toLocal(l,[v[0]+dx*weight,v[1]+dy*weight],S.project);return [b[0]-a[0],b[1]-a[1]];});const target=S.keyMode?ensureKey().delta:l.vertices;target.forEach((v,i)=>{v[0]+=changes[i][0];v[1]+=changes[i][1];});Theatre.invalidate();dirty();draw();}
canvas.onpointerdown=safely(e=>{
  if(!S.project)return;
  if(e.button===1||(e.button===0&&S.tool==='hand')){e.preventDefault();S.drag={pan:true,x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);return;}
  if(e.button===0&&StudioLinks.enabled()){StudioLinks.pick(e);return;}
  if(e.button!==0||S.tab==='capture')return;const l=layer();if(!l||l.locked||(!l.type&&!l.visible))return;const p=point(e);
  if(S.tool==='insert'){change(()=>{S.vertex=EditorOps.insertAt(l,S.project,p);S.selectedVertices=[S.vertex];});return;}
  let vertex=null;if(S.tool==='mesh'){let distance=15/S.view.scale;vertices(l).forEach((v,i)=>{const d=Math.hypot(v[0]-p[0],v[1]-p[1]);if(d<distance){distance=d;vertex=i;}});if(vertex===null)return;
    if(e.shiftKey){const set=new Set(S.selectedVertices||[]);set.has(vertex)?set.delete(vertex):set.add(vertex);S.selectedVertices=[...set];S.vertex=vertex;draw();return;}
    if(!S.selectedVertices?.includes(vertex))S.selectedVertices=[vertex];}
  checkpoint();S.vertex=vertex;S.drag={point:p,vertex};canvas.setPointerCapture(e.pointerId);canvas.focus();
});
canvas.onpointermove=e=>{if(!S.drag)return;if(S.drag.pan){S.view.x+=e.clientX-S.drag.x;S.view.y+=e.clientY-S.drag.y;S.drag.x=e.clientX;S.drag.y=e.clientY;draw();return;}const p=point(e);try{shift(p[0]-S.drag.point[0],p[1]-S.drag.point[1],S.drag.vertex);S.drag.point=p;}catch(error){S.drag=null;toast(error.message,true);}};
canvas.onpointerup=()=>{S.drag=null;draw();};canvas.onpointercancel=()=>{S.drag=null;draw();};
canvas.addEventListener('wheel',e=>{if(!S.project)return;e.preventDefault();const r=canvas.getBoundingClientRect();if(e.shiftKey){S.view.x-=e.deltaX;S.view.y-=e.deltaY;draw();}else zoomAt(Math.exp(-e.deltaY*.002),e.clientX-r.left,e.clientY-r.top);},{passive:false});
canvas.onkeydown=e=>{if(S.tab==='capture'||!layer()||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const n=e.shiftKey?10:1;if(S.tool==='hand'){S.view.x+=e.key==='ArrowLeft'?-20:e.key==='ArrowRight'?20:0;S.view.y+=e.key==='ArrowUp'?-20:e.key==='ArrowDown'?20:0;draw();return;}checkpoint();shift(e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0,e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0,S.tool==='mesh'?S.vertex:null);};
function renderTimeline(){const p=S.project;
  const clips=Object.keys(p.clips||{}),picker=$('#motion-clip');
  picker.hidden=!clips.length;
  const playerClips=$('#ws-clips');
  playerClips.replaceChildren(...clips.map(name=>new Option(name,name,false,name===p.active_clip)));
  if(!p.active_clip)playerClips.selectedIndex=-1;
  playerClips.hidden=!clips.length;
  picker.replaceChildren(...clips.map(name=>new Option(name,name,false,name===p.active_clip)));
  if(!p.active_clip)picker.selectedIndex=-1;
$('#add-frame').textContent='+ Ключ параметра';$('#delete-frame').textContent='Удалить ключ';$('#duration').value=p.duration;$('#scrubber').max=p.duration;$('#scrubber').step='any';$('#scrubber').value=S.time;$('#time-label').textContent=`${S.time.toFixed(2)} / ${p.duration.toFixed(2)} с`;$('#timeline-ticks').innerHTML=Array.from({length:7},(_,i)=>`<span>${(p.duration*i/6).toFixed(1)}с</span>`).join('');$('#frame-markers').innerHTML=(p.tracks[S.param]||[]).map(f=>`<button style="left:${f.time/p.duration*100}%" data-frame-time="${f.time}" aria-label="Ключ ${f.time.toFixed(3)} секунд">◆</button>`).join('');$$('[data-frame-time]').forEach(b=>b.onclick=()=>{stop();setTime(+b.dataset.frameTime);if(S.tab==='animation')renderInspector();});$('#play').textContent=S.playing?'Ⅱ':'▶';$('#play').setAttribute('aria-label',S.playing?'Остановить анимацию':'Воспроизвести анимацию');Theatre.timeline();}
function showTime(){
  Theatre.cursor();
  $('#scrubber').value=S.time;$('#scrubber').style.setProperty('--amount',100*S.time/S.project.duration+'%');
  $('#time-label').textContent=`${S.time.toFixed(2)} / ${S.project.duration.toFixed(2)} с`;
  const exact=$('#exact-time');
  if(exact && exact!==document.activeElement)exact.value=S.time.toFixed(3);
  LivePreview.request();
}
function setTime(t){
  S.time=Math.max(0,Math.min(t,S.project.duration));
  S.previewAtCursor=true;
  showTime();
}
let playbackFrame = 0;
let gestureReturn = null;
function stop(holdFrame=false){
  gestureReturn=null;
  S.gesturePose=null;
  S.gestureMix=null;
  stopPoseSweep();
  cancelAnimationFrame(playbackFrame);
  S.playing=false;
  S.previewAtCursor=holdFrame;
  if(S.project){renderTimeline();LivePreview.request();}
}
function play(){
  if(gestureReturn){
    gestureReturn.paused=!gestureReturn.paused;
    if(gestureReturn.paused)cancelAnimationFrame(playbackFrame);
    else gestureReturn.resume();
    $('#play').textContent=gestureReturn.paused?'▶':'Ⅱ';
    return;
  }
  if(S.playing){stop(true);return;}
  if(!trackTimes().length){toast('Сначала добавьте ключ на дорожку',true);return;}
  stopPoseSweep();
  S.playing=true;
  const start=performance.now(), offset=S.time>=S.project.duration?0:S.time;
  renderTimeline();
  const tick=now=>{
    if(!S.playing)return;
    // The animation-frame timestamp can predate the play click in the same frame.
    const elapsed=offset+Math.max(0,now-start)/1000, end=!S.project.loop&&elapsed>=S.project.duration;
    S.time=end?S.project.duration:elapsed%S.project.duration;
    showTime();
    if(end){stop(true);return;}
    playbackFrame=requestAnimationFrame(tick);
  };
  playbackFrame=requestAnimationFrame(tick);
}
function modal(title,html,{keepPlaying=false}={}){if(!keepPlaying)stop();$('#dialog-title').textContent=title;$('#dialog-content').innerHTML=html;$('#dialog-content').scrollTop=0;$('#dialog').showModal();}
function closeModal(){$('#dialog').close();}
function addParamDialog(){modal('Новый параметр',`<form id="param-form"><div class="field"><label for="param-name">Название</label><input id="param-name" required maxlength="120" value="Новый параметр"></div><div class="field"><label for="param-id">ID для Live2D</label><input id="param-id" required pattern="[A-Za-z][A-Za-z0-9_]*" maxlength="80" value="ParamCustom${S.project.parameters.length}"></div><div class="two-fields"><div class="field"><label for="param-min">Минимум</label><input id="param-min" type="number" value="0" min="-10000" max="10000" step="any" required></div><div class="field"><label for="param-max">Максимум</label><input id="param-max" type="number" value="1" min="-10000" max="10000" step="any" required></div></div><div class="field"><label for="param-default">Значение по умолчанию</label><input id="param-default" type="number" value="0" step="any" required></div><div class="dialog-actions"><button class="primary">Создать параметр</button></div></form>`);$('#param-form').onsubmit=safely(e=>{e.preventDefault();const q={id:$('#param-id').value,name:$('#param-name').value,min:+$('#param-min').value,max:+$('#param-max').value,default:+$('#param-default').value,value:+$('#param-default').value};if(q.min>=q.max||q.default<q.min||q.default>q.max)throw Error('Значение по умолчанию должно быть внутри диапазона');if(S.project.parameters.some(p=>p.id===q.id))throw Error('Такой ID уже существует');change(()=>{S.project.parameters.push(q);S.project.timeline.forEach(f=>f.values[q.id]=q.default);S.project.tracks[q.id]=[];S.param=q.id;});closeModal();});}
function newProjectDialog(){modal('Новый персонаж',`<form id="project-form"><div class="field"><label for="new-name">Название проекта</label><input id="new-name" required maxlength="120" value="Новый персонаж"></div><div class="two-fields"><div class="field"><label for="new-width">Ширина, px</label><input id="new-width" type="number" min="16" max="4096" required value="1024"></div><div class="field"><label for="new-height">Высота, px</label><input id="new-height" type="number" min="16" max="4096" required value="1536"></div></div><div class="dialog-actions"><button class="primary">Создать проект</button></div></form>`);$('#project-form').onsubmit=safely(async e=>{e.preventDefault();await save();const p=await api('create',{name:$('#new-name').value,width:+$('#new-width').value,height:+$('#new-height').value});S.tab='model';await adopt(p);closeModal();});}
function exportDialog(){
  modal('Экспорт модели',Workspace.exportOptions());
  const output=$('#export-result'),buttons=$$('[data-export]');
  for(const b of buttons)b.onclick=safely(async()=>{
    const kind=b.dataset.export,clip=$('#clip-export')?.value;
    buttons.forEach(el=>el.disabled=true);
    output.textContent=['vtube-studio','cmo3','moc3'].includes(kind)?
      'Собираем модель из слоёв. Для большого проекта это может занять несколько минут…':'Подготавливаем файл…';
    output.scrollIntoView({block:'nearest'});
    try{
      stop();await save();
      const p=S.project;
      const result=await api('export',{project_id:p.id,revision:p._revision,kind,
        ...(clip&&['motion','baked-motion'].includes(kind)?{clip}:{})});
      if(!output.isConnected||!$('#dialog').open){toast('Файл готов · '+result.file);return}
      const hint=kind==='vtube-studio'?'Распакуйте ZIP и перенесите папку Avatar целиком в папку Live2DModels в VTube Studio.':
        result.entry?'После распаковки откройте '+result.entry:'';
      output.innerHTML=`<div class="download-result"><strong>Файл готов</strong>
        <p>${esc(result.file)}</p>${hint?'<p>'+esc(hint)+'</p>':''}
        <div class="inline"><a href="${esc(result.url)}" download>Скачать файл</a>
        <button id="reveal-export">Показать в Finder</button></div><p id="audit-result"></p></div>`;
      $('#reveal-export',output).onclick=safely(()=>api('open-export',{file:result.file}));
      const report=$('#audit-result',output);
      if('losses' in result){
        const issues=result.losses;
        const notes=Array.isArray(issues)?issues.map(row=>String(row?.note||'')):[];
        const hidden=notes.filter(s=>s.includes('HiddenDrawableOmitted')).length;
        const tracking=notes.join('\n').match(/Face tracking mapping covers:\s*(\d+)\s+of\s+(\d+)/);
        report.textContent=[
          'Риг собран заново. Проверьте движения в целевом приложении.',
          hidden?'Пропущено скрытых элементов — '+hidden+'.':'',
          tracking?'Сопоставлено каналов отслеживания лица — '+tracking[1]+' из '+tracking[2]+'.':'',
          Array.isArray(issues)?'Всего замечаний — '+issues.length+'. Отчёт внутри ZIP.':'Сборщик не предоставил отчёт.'
        ].filter(Boolean).join(' ');
      }else if(kind==='psd'){
        const check=await api('audit',{file:result.file});
        report.textContent=check.ok?'Структура PSD проверена. Откройте рисунок в Cubism для визуальной проверки.':
          'Проверка PSD · '+check.errors.join(', ');
      }
      output.scrollIntoView({block:'nearest'});
    }catch(e){output.textContent=e.message;throw e}
    finally{buttons.forEach(el=>el.disabled=false)}
  });
}

function settingsDialog(){modal('Подключения',`<p>Генерация выполняется выбранным сервисом. Проекты и результаты сохраняются на этом компьютере.</p><form id="settings-form"><section class="connect-card"><h3>fal <span class="chip">ОБЛАКО</span></h3><div class="field"><label for="fal-key">API-ключ</label><input id="fal-key" type="password" autocomplete="off" placeholder="${S.settings.fal_configured?'Ключ уже сохранён · оставьте поле пустым':'Вставьте ваш FAL_KEY'}"></div><label class="check"><input id="remove-fal" type="checkbox"> Удалить сохранённый ключ</label><p class="hint">Ключ хранится отдельно от проектов в локальных настройках. Нажатие «Сгенерировать» отправит запрос и выбранный референс в fal; оплата по тарифу сервиса.</p></section><section class="connect-card"><h3>ComfyUI <span class="chip">ЛОКАЛЬНО</span></h3><div class="field"><label for="comfy-url">Адрес сервера</label><input id="comfy-url" value="${esc(S.settings.comfy_url)}"></div><button id="check-comfy" type="button">Проверить подключение</button><p class="hint" id="comfy-status">Запустите ComfyUI и загрузите подходящую модель.</p></section><section class="connect-card"><h3>Live2D Cubism <span class="chip">МОСТ</span></h3><div class="field"><label for="cubism-port">Локальный порт API</label><input id="cubism-port" type="number" min="1024" max="65535" value="${S.settings.cubism_port}"></div><button id="check-cubism" type="button">Проверить редактор</button><p class="hint" id="cubism-status">File → External Application Integration → On. Подключение читает модель и параметры; конвертация сеток в CMO3 ещё не реализована.</p></section><div class="dialog-actions"><button class="primary">Сохранить подключения</button></div></form>`);
  const persist=async()=>{S.settings=await api('settings',{fal_key:$('#fal-key').value,remove_fal_key:$('#remove-fal').checked,comfy_url:$('#comfy-url').value,cubism_port:+$('#cubism-port').value});$('#fal-key').value='';$('#remove-fal').checked=false;};
  $('#settings-form').onsubmit=safely(async e=>{e.preventDefault();await persist();closeModal();renderInspector();toast('Подключения сохранены');});
  $('#check-comfy').onclick=safely(async e=>{e.target.disabled=true;$('#comfy-status').textContent='Проверяем…';try{await persist();await api('check-comfy',{});$('#comfy-status').textContent='ComfyUI подключён';}catch(error){$('#comfy-status').textContent=error.message;}finally{e.target.disabled=false;}});
  $('#check-cubism').onclick=safely(async e=>{e.target.disabled=true;$('#cubism-status').textContent='Проверяем…';try{await persist();const r=await api('check-cubism',{});$('#cubism-status').textContent=r.connected?`Подключён. Параметров: ${r.parameters?.Parameters?.length||0}.`:(r.error||r.next_step||'В редакторе нужно разрешить подключение');}finally{e.target.disabled=false;}});
}
function captureAIDraft(){if(!$('#ai-prompt'))return;S.aiDraft={provider:$('#ai-provider').value,endpoint:$('#ai-endpoint').value,prompt:$('#ai-prompt').value,inputs:$('#ai-inputs').value,checkpoint:$('#ai-checkpoint').value,workflow:$('#ai-workflow').value,reference:$('#ai-reference').checked};}
function renderAI(el){const d=S.aiDraft;el.innerHTML=`<div class="inspector-header"><h2>Мастерская ИИ</h2><span class="chip">GENERATE</span></div><section class="inspector-section"><span class="eyebrow">ИЗ ИДЕИ В ПЕРСОНАЖА</span><h2 class="ai-title">Начните с образа</h2><p class="ai-subtitle">Создавайте концепты и отдельные детали. Добавляйте результат в модель и настраивайте движение.</p><div class="field"><label for="ai-provider">Где генерировать</label><select id="ai-provider"><option value="fal" ${d.provider==='fal'?'selected':''}>fal · облачная генерация</option><option value="comfy" ${d.provider==='comfy'?'selected':''}>ComfyUI · локальная генерация</option></select></div><div class="field" id="fal-fields"><label for="ai-endpoint">Модель</label><input id="ai-endpoint" value="${esc(d.endpoint)}" placeholder="fal-ai/flux/schnell"><p class="hint">${S.settings.fal_configured?'Ключ сохранён. Запросы оплачиваются в fal.':'Добавьте API-ключ в «Подключениях».'}</p></div><div class="field" id="comfy-fields"><label for="ai-checkpoint">Checkpoint в ComfyUI</label><input id="ai-checkpoint" value="${esc(d.checkpoint)}" placeholder="sd_xl_base_1.0.safetensors"><p class="hint">Встроенный граф рассчитан на SD 1.5 / SDXL. Для других моделей вставьте API workflow ниже.</p></div><div class="field"><label for="ai-prompt">Что создать</label><textarea id="ai-prompt" rows="6" placeholder="Лунный лис, вид спереди, симметричная нейтральная поза, отдельные читаемые детали…">${esc(d.prompt)}</textarea></div><div class="preset-grid"><button data-preset="concept">Концепт</button><button data-preset="layer">Отдельная деталь</button><button data-preset="expression">Эмоция</button><button data-preset="hair">Заменить прядь</button><button data-preset="under">За волосами</button><button data-preset="lid">Закрытое веко</button></div><label class="check"><input id="ai-reference" type="checkbox" ${d.reference?'checked':''}> Выбранный слой как референс</label><p class="hint">Только для модели, принимающей image_urls. Для ComfyUI используйте входы своего workflow.</p><details><summary>Расширенные параметры</summary><div class="field"><label for="ai-inputs">Входные параметры fal, JSON</label><textarea id="ai-inputs" rows="3">${esc(d.inputs)}</textarea></div><div class="field"><label for="ai-workflow">ComfyUI workflow в формате API</label><textarea id="ai-workflow" rows="3" placeholder='{"3": {"class_type": "KSampler", "inputs": {…}}}'>${esc(d.workflow)}</textarea><p class="hint">Готовый граф используется без изменений: prompt, seed и референсы задаются в его узлах.</p></div></details><button id="generate" class="primary wide">✧ Сгенерировать изображение</button><p class="hint">Результат — рисунок. Разделение на слои и настройка рига выполняются отдельно.</p></section><section class="inspector-section"><div class="inline" style="justify-content:space-between"><h3>История генераций</h3><span class="eyebrow" id="jobs-count"></span></div><div id="jobs"></div></section>`;
  const visibility=()=>{$('#fal-fields').hidden=$('#ai-provider').value!=='fal';$('#comfy-fields').hidden=$('#ai-provider').value!=='comfy';};visibility();
  $$('input,textarea,select',el).forEach(input=>input.addEventListener('input',captureAIDraft));$('#ai-provider').onchange=()=>{captureAIDraft();visibility();};
  const presets={hair:'Single isolated lock of hair for the selected VTuber, same silhouette, palette, light and attachment point. Only this strand, plain background.',under:'Reconstruct the complete unobstructed face base behind the hair, same scale, pose, skin, ears and outline. No eyes, mouth, eyebrows or hair. Plain background.',lid:'A single fully closed eyelid, same proportions and eyelash design as the reference, calm expression, gentle curved line, isolated, no face or iris, plain background.',concept:'Character concept for a 2D puppet: a moon fox, front view, neutral symmetrical pose, full body, clean silhouette, separated arms, consistent soft lighting, plain background, no text.',layer:'Single isolated character part for a layered 2D puppet: fox tail, full part visible including hidden attachment area, match the reference colors and linework, no shadow, plain background.',expression:'Same character as the reference, happy expression, keep exact camera, proportions, palette and composition, eyes and mouth clearly readable, no text.'};
  $$('[data-preset]').forEach(b=>b.onclick=()=>{$('#ai-prompt').value=presets[b.dataset.preset];captureAIDraft();});
  $('#generate').onclick=safely(async e=>{captureAIDraft();const d=S.aiDraft;if(!d.prompt.trim()&&!d.workflow.trim())throw Error('Опишите изображение или добавьте workflow');if(d.reference&&!layer())throw Error('Выберите слой для референса');const inputs=JSON.parse(d.inputs||'{}'),workflow=d.workflow.trim()?JSON.parse(d.workflow):undefined;if(!inputs||Array.isArray(inputs)||typeof inputs!=='object')throw Error('Параметры fal должны быть JSON-объектом');if(d.reference&&d.provider==='comfy')throw Error('В ComfyUI укажите референс в самом workflow и выключите флажок');if(d.reference&&d.endpoint==='fal-ai/flux/schnell')throw Error('FLUX Schnell работает с текстом. Выберите endpoint редактирования с поддержкой image_urls.');e.target.disabled=true;try{await save();await api('generate',{project_id:S.project.id,provider:d.provider,endpoint:d.endpoint,prompt:d.prompt,inputs,workflow,checkpoint:d.checkpoint,reference_asset:d.reference?layer().asset:null,reference_field:'image_urls'});S.jobs=await api('jobs');renderJobs();toast('Генерация добавлена в очередь');}finally{e.target.disabled=false;}});
  renderJobs();
}
function renderJobs(){if(!$('#jobs'))return;const jobs=S.jobs.filter(j=>j.project_id===S.project.id);$('#jobs-count').textContent=jobs.length;const labels={queued:'В очереди',running:'Генерация',completed:'Готово',failed:'Ошибка',interrupted:'Прервано'};$('#jobs').innerHTML=jobs.map(j=>`<article class="job ${esc(j.status)}"><div class="job-top"><span>${esc(j.spec.provider)} · ${new Date(j.created*1000).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})}</span><span>${labels[j.status]||esc(j.status)}</span></div><p>${esc(j.spec.prompt||'ComfyUI workflow')}</p>${j.error?`<p class="error-text">${esc(j.error)}</p>`:''}${j.remote_id?`<code>ID: ${esc(j.remote_id)}</code>`:''}${j.assets.map(asset=>`<img src="/assets/${esc(asset)}" alt="Результат генерации"><button class="wide" data-add-asset="${esc(asset)}" data-job="${esc(j.id)}">Добавить как слой</button><button class="wide" data-new-art="${esc(asset)}">Заменить выбранный рисунок</button>`).join('')}</article>`).join('')||'<p class="hint" style="margin-top:18px">Здесь появятся запросы, результаты и ошибки. История сохраняется после закрытия.</p>';$$('[data-new-art]').forEach(b=>b.onclick=safely(async()=>{
  const target=layer();
  if(!target?.asset||target.locked)throw Error('Выберите незакреплённый слой.');
  const asset=b.dataset.newArt;
  modal('Заменить рисунок · '+target.name,'<div class="ws-row">'+[target.asset,asset].map(id=>'<img alt="Сравнение" style="width:48%;height:230px;object-fit:contain" src="/assets/'+esc(id)+'">').join('')+'</div><div style="position:relative;height:146px">'+[target.asset,asset].map((id,i)=>'<img '+(i?'id="ws-overlay"':'')+' alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:'+(i?.5:1)+'" src="/assets/'+esc(id)+'">').join('')+'</div><label>Наложение <input id="ws-mix" type="range" min="0" max="100" value="50"></label><p>Сетка, маски и привязки сохранятся. Новый рисунок займёт ту же область. Проверьте пропорции и карту нормалей.</p><button class="primary" id="ws-replace">Заменить рисунок</button>');
  $('#ws-mix').oninput=e=>$('#ws-overlay').style.opacity=+e.target.value/100;
  $('#ws-replace').onclick=safely(async()=>{if(target!==layer())throw Error('Слой изменился.');change(()=>target.asset=asset);closeModal();await loadImages();draw();await save();});
}));$$('[data-add-asset]').forEach(b=>b.onclick=safely(async()=>{await save();const p=await api('add-generated',{project_id:S.project.id,job_id:b.dataset.job,asset:b.dataset.addAsset});S.project=Rig.normalize(p);S.vertex=null;S.layer=p.layers.at(-1).id;S.dirty=false;await loadImages();render();toast('Изображение добавлено как отдельный слой');}));}
async function importFiles(files){stop();await save();for(const file of files){if(file.size>64*1024*1024)throw Error('Файл больше 64 МБ');const content=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});$('#status-text').textContent='Импорт: '+file.name;const result=await api('import',{name:file.name,project_id:S.project.id,content});await adopt(result.project);if(result.warnings.length)toast(result.warnings.join(' '),true);}$('#status-text').textContent='Импорт завершён. Изменения сохранены локально.';}
$('#file-input').onchange=safely(async e=>{try{await importFiles([...e.target.files]);}finally{e.target.value='';}});
for(const id of ['import-button','empty-import'])$('#'+id).onclick=()=>$('#file-input').click();
$('#canvas-shell').ondragover=e=>e.preventDefault();$('#canvas-shell').ondrop=safely(async e=>{e.preventDefault();if(e.dataTransfer.files.length)await importFiles([...e.dataTransfer.files]);});
$('#assembly-button').onclick=Workshop.start;
$('#new-project').onclick=newProjectDialog;$('#project-select').onchange=safely(e=>loadProject(e.target.value));
$('#save-button').onclick=safely(async()=>{await save();toast('Проект сохранён на этом компьютере');});
$('#export-button').onclick=exportDialog;$('#settings-button').onclick=settingsDialog;
$('#rename').onclick=()=>{modal('Название проекта',`<form id="rename-form"><div class="field"><label for="rename-input">Название</label><input id="rename-input" value="${esc(S.project.name)}" maxlength="120" required></div><div class="dialog-actions"><button class="primary">Сохранить</button></div></form>`);$('#rename-form').onsubmit=safely(async e=>{e.preventDefault();change(()=>S.project.name=$('#rename-input').value.trim()||'Персонаж');await save();await refreshProjects();closeModal();});};
$$('[data-tab]').forEach(b=>b.onclick=()=>{captureAIDraft();Theatre.navigate(b.dataset.tab);S.keyMode=false;S.comboMode=false;render();});
$('#move-tool').onclick=()=>{$('#show-links').checked=false;S.tool='move';render();};$('#mesh-tool').onclick=()=>{Theatre.showPane('mesh');S.tool='mesh';$('#show-mesh').checked=true;render();};$('#show-mesh').onchange=draw;$('#fit').onclick=()=>{Theatre.resetZoom();fit();draw();};
function undo(){if(!S.history.length)return;S.future.push(clone(S.project));const version=S.project._revision;S.project=Rig.normalize(S.history.pop());S.project._revision=version;S.selectedVertices=[];S.layer=allNodes().some(l=>l.id===S.layer)?S.layer:S.project.layers.at(-1)?.id;S.keyMode=false;S.comboMode=false;dirty();render();loadImages().then(draw).catch(e=>toast(e.message,true));}
function redo(){if(!S.future.length)return;S.history.push(clone(S.project));const version=S.project._revision;S.project=Rig.normalize(S.future.pop());S.project._revision=version;S.selectedVertices=[];S.keyMode=false;S.comboMode=false;dirty();render();loadImages().then(draw).catch(e=>toast(e.message,true));}
$('#undo').onclick=undo;$('#redo').onclick=redo;
$('#add-frame').onclick=()=>recordKey(false);
$('#delete-frame').onclick=()=>change(()=>S.project.tracks[S.param]=(S.project.tracks[S.param]||[]).filter(k=>Math.abs(k.time-S.time)>1/S.project.fps/2));
$('#scrubber').oninput=e=>{const t=+e.target.value;stop();setTime(t);};$('#play').onclick=play;
function activateClip(name,resume){
  const p=S.project;
  stop();
  change(()=>{
    if(p.active_clip)p.clips[p.active_clip]={duration:p.duration,fps:p.fps,loop:p.loop,tracks:clone(p.tracks)};
    Object.assign(p,clone(p.clips[name]),{active_clip:name,timeline:[]});
    S.time=0;
  });
  setTime(0);
  if(resume)play();
}
function selectMotionClip(name){
  const p=S.project,resume=S.playing;
  if(!p.clips?.[name])return;
  if(gestureReturn){gestureReturn.target=name;return;}
  if(name===p.active_clip)return;
  const arm=['R','L'].flatMap(s=>{
    const ids=['ParamArm'+s+'Lift','ParamArm'+s+'Pose','ParamHand'+s+'Form','ParamHand'+s+'Wave'];
    return ids.every(id=>p.tracks[id]?.length)?ids:[];
  });
  if(!arm.length){activateClip(name,resume);return;}
  const pose=Object.fromEntries(LivePreview.current().pose.parameters.map(q=>[q.id,q.value]));
  if(!arm.some(id=>Math.abs(pose[id])>0.0001)){activateClip(name,resume);return;}
  // Interpolate the underlying motion before live inputs and expressions. Holding
  // the source frame through the entire return used to freeze a wink or syllable.
  const start=S.playing||S.previewAtCursor?LivePreview.animatedValues(p,S.time,false):
    Object.fromEntries(p.parameters.map(q=>[q.id,q.value]));
  const simulated=new Set(S.physicsPreview?(p.physics||[]).filter(g=>g.enabled!==false).map(g=>g.output):[]);
  const channels=p.parameters.filter(q=>!arm.includes(q.id)&&!simulated.has(q.id));
  stop();
  S.previewAtCursor=true;
  const transition=gestureReturn={target:name};
  let phase=arm.some(id=>id.endsWith('Lift')&&pose[id]>0)?'lower':'reset',elapsed=0,previous=performance.now();
  let total=0,from=start,target=name,span=phase==='lower'?.88:.4;
  S.gestureMix={...start};
  function advance(now){
    if(gestureReturn!==transition||S.project!==p)return;
    const dt=Math.min(.05,Math.max(0,(now-previous)/1000));
    if(target!==transition.target){
      target=transition.target;from={...S.gestureMix};total=0;
      span=Math.max(.2,(phase==='lower'?1.2:.4)-elapsed);
    }
    elapsed+=dt;total+=dt;previous=now;
    const t=Math.min(1,elapsed/(phase==='lower'?.8:.4)),weight=1-t*t*(3-2*t);
    const tracks=p.clips[target].tracks;
    for(const q of channels){
      const duration=/^Param(Eye|Mouth|Jaw|Tongue)/.test(q.id)?Math.min(.28,span):span;
      const u=Math.min(1,total/duration),blend=u*u*(3-2*u);
      S.gestureMix[q.id]=from[q.id]*(1-blend)+Rig.sample(tracks[q.id],0,q.value)*blend;
    }
    S.gesturePose=Object.fromEntries(arm.map(id=>[id,id.endsWith('Lift')?
      (phase==='lower'?pose[id]*weight:0):pose[id]*(phase==='lower'?1:weight)]));
    LivePreview.request();
    if(t===1){
      if(phase==='reset'&&total+1e-8>=span){
        playbackFrame=requestAnimationFrame(()=>{if(gestureReturn===transition)activateClip(transition.target,resume);});
        return;
      }
      if(phase==='lower'){phase='reset';elapsed=0;}
    }
    playbackFrame=requestAnimationFrame(advance);
  }
  transition.resume=()=>{previous=performance.now();playbackFrame=requestAnimationFrame(advance);};
  $('#play').textContent='Ⅱ';
  $('#motion-clip').value=name;
  playbackFrame=requestAnimationFrame(advance);
}
$('#ws-clips').onchange=$('#motion-clip').onchange=safely(e=>selectMotionClip(e.target.value));
$('#duration').onchange=safely(e=>{const duration=+e.target.value;if(duration<.1||duration>120)throw Error('Длительность: 0,1–120 секунд');if(trackTimes().some(t=>t>duration)){e.target.value=S.project.duration;throw Error('Сначала удалите кадры за новой границей анимации');}change(()=>{S.project.duration=duration;S.time=Math.min(S.time,duration);});});
$('#close-dialog').onclick=closeModal;
window.addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)||$('#dialog').open)return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save().catch(e=>toast(e.message,true));}if(e.key.toLowerCase()==='v'){S.tool='move';render();}if(e.key.toLowerCase()==='m'&&S.tab==='model'&&layer())$('#mesh-tool').click();if(e.code==='Space'){e.preventDefault();play();}});
window.addEventListener('beforeunload',e=>{if(S.dirty){e.preventDefault();e.returnValue='';}});
new ResizeObserver(Theatre.resize).observe($('#canvas-shell'));
let pollBusy=false;setInterval(async()=>{if(pollBusy)return;pollBusy=true;try{if(S.dirty&&!S.conflict&&!S.drag&&!S.sweeping)await save();if(S.tab==='ai'||S.jobs.some(j=>['queued','running'].includes(j.status))){S.jobs=await api('jobs');renderJobs();}}catch(e){$('#save-status').textContent='Нет связи · изменения не сохранены';}finally{pollBusy=false;}},2500);
$('#head-turn').onclick=safely(headTurnDialog);
StageLight.init();
Reactions.init();
LivePreview.init();
initEditorUI();
Theatre.init();
Workspace.init();
ExpressionControl.listen();
(async()=>{try{const data=await api('bootstrap');Object.assign(S,{token:data.token,projects:data.projects,settings:data.settings,jobs:data.jobs});if(!S.projects.length){await adopt(await api('create',{name:'Мой персонаж'}));}else {
  const pid=/^#project=([0-9a-f]{32})$/.exec(location.hash)?.[1];
  if(pid&&!S.projects.some(p=>p.id===pid))throw Error('Проект не найден в библиотеке');
  await loadProject(pid||S.projects[0].id);
}Workshop.init();}catch(e){toast(e.message,true);$('#save-status').textContent='Не удалось открыть проект';}})();
