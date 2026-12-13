'use strict';
function matchesPartSearch(name,query){const words=name.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u);return query.trim().toLocaleLowerCase().split(/\s+/).every(q=>!q||words.some(w=>w.startsWith(q)));}
function firstPaintLayer(){return [...S.project.layers].reverse().find(l=>!l.mask_only&&l.visible)?.id||S.project.layers.find(l=>!l.mask_only)?.id;}
function showSaveConflict(){
  if($('#conflict-copy'))return;
  modal('Обнаружена другая версия',`<p>В другом окне или помощником сохранены новые изменения. Ваша работа остаётся в этом окне. Сохраните её отдельным проектом, чтобы сохранить обе версии.</p><div class="dialog-actions"><button id="conflict-copy" class="primary">Сохранить мою версию копией</button></div>`);
  $('#conflict-copy').onclick=safely(async()=>{const p=await api('save-copy',{project:clone(S.project)});S.conflict=false;S.dirty=false;await adopt(p);closeModal();toast('Обе версии сохранены. Открыта ваша копия.');});
}
function editorInspectorHTML(l){
  if(S.tab!=='model')return '';
  return `<section class="inspector-section editor-workbench"><div class="inline"><h3>Мастерская форм</h3><span class="chip">0.5</span></div><p class="hint">Проверяйте поворот вместе с мимикой. Деталь и её ключи остаются редактируемыми.</p><div class="two-fields">${['X','Y'].map((axis,i)=>`<div class="field"><label for="pose-${axis}">Ось ${axis}</label><select id="pose-${axis}">${S.project.parameters.map(q=>`<option value="${esc(q.id)}" ${q.id===poseAxes()[i]?'selected':''}>${esc(q.name)}</option>`).join('')}</select></div>`).join('')}</div><div class="pose-grid" id="pose-grid" aria-label="Позы выбранных параметров"></div><div class="mini-actions"><button id="edit-pose">Править эту позу</button><button id="sweep-pose">Проверить движение</button></div><button id="add-head-axes" class="quiet wide">Добавить недостающие X/Y головы</button><div class="mini-actions"><button id="onion-pose">${S.onion?'Убрать':'Запомнить'} контур</button><button id="check-mesh">Проверить сетки</button></div><p class="hint">● — поправка сочетания, ◇ — без поправки. «Править» создаёт ключ для выбранной детали. Готовые деформеры создаёт кнопка «Поворот головы» над холстом.</p>${l?`<details class="mesh-workshop" open><summary>Инструменты детали</summary><label class="check"><input id="lock-part" type="checkbox" ${l.locked?'checked':''}> Зафиксировать на холсте</label>${l.type==='rotation'?`<label class="check"><input id="polar-rotation" type="checkbox" ${l.rotation_mode==='polar'?'checked':''}> Сохранять размер при вращении</label><p class="hint">Для старых ригов включается вручную. Опорные формы сохраняются, движение между ними изменится.</p>`:''}${!l.type?`<div class="mini-actions"><button id="insert-point">Добавить точку</button><button id="subdivide-mesh">Уплотнить сетку</button></div><button id="delete-point" class="wide">Удалить выбранную внутреннюю точку</button><div class="field"><label for="soft-radius">Мягкое влияние, px</label><input id="soft-radius" type="number" min="0" max="1000" value="${S.softRadius||0}"></div><p class="hint">Shift + щелчок — несколько точек. Новые точки наследуют формы и сочетания. Удаление доступно для внутренней точки с тремя соседями.</p><button id="replace-art" class="wide">Заменить рисунок, сохранить риг</button>`:''}${l.type==='warp'?'<button id="refine-warp" class="wide">Уплотнить решётку ×2</button>':''}</details>`:''}</section>`;
}
function poseAxes(){const ids=S.project.parameters.map(q=>q.id);return [ids.includes(S.poseX)?S.poseX:ids.includes('ParamAngleX')?'ParamAngleX':ids[0],ids.includes(S.poseY)?S.poseY:ids.includes('ParamAngleY')?'ParamAngleY':ids[1]];}
function poseGrid(){
  const el=$('#pose-grid');if(!el)return;
  const [x,y]=poseAxes().map(id=>S.project.parameters.find(q=>q.id===id));
  if(!x||!y||x===y){el.innerHTML='<p class="hint">Выберите два разных параметра.</p>';return;}
  const l=layer(),c=l?.combinations?.find(c=>c.parameters.includes(x.id)&&c.parameters.includes(y.id));
  const head=x.id==='ParamAngleX'&&y.id==='ParamAngleY';
  el.classList.toggle('head-grid',head);
  const stops=q=>head?[q.min,(q.min+q.default)/2,q.default,(q.default+q.max)/2,q.max]:[q.min,q.default,q.max];
  el.innerHTML=stops(y).reverse().flatMap((vy,row)=>stops(x).map((vx,col)=>{
    const keyed=c?.keys.some(k=>k.values[c.parameters.indexOf(x.id)]===vx&&k.values[c.parameters.indexOf(y.id)]===vy),active=Math.abs(x.value-vx)<1e-6&&Math.abs(y.value-vy)<1e-6;
    return `<button data-pose-x="${vx}" data-pose-y="${vy}" class="${active?'active':''}" aria-pressed="${active}" aria-label="${esc(x.name)} ${vx}, ${esc(y.name)} ${vy}"><span>${[['↖','↑','↗'],['←','•','→'],['↙','↓','↘']][head?Math.sign(row-2)+1:row][head?Math.sign(col-2)+1:col]}</span><small>${keyed?'●':'◇'} ${vx} / ${vy}</small></button>`;
  })).join('');
  $$('[data-pose-x]').forEach(b=>b.onclick=()=>{stop();S.keyMode=false;S.comboMode=false;change(()=>{x.value=+b.dataset.poseX;y.value=+b.dataset.poseY;},false);syncParams();poseGrid();});
}
function editCurrentPose(){
  const l=layer(),ids=poseAxes();if(!l)throw Error('Выберите деталь или деформер');if(l.locked)throw Error('Снимите фиксацию детали');
  if(!ids[0]||!ids[1]||ids[0]===ids[1])throw Error('Выберите две разные оси');
  let c=l.combinations?.find(c=>c.parameters.every(id=>ids.includes(id)));
  if(!c&&(l.combinations||[]).length>=10)throw Error('Не более 10 сочетаний на объект');
  // Other parameters stay as preview context; the correction is stored for these axes.
  change(()=>{l.combinations??=[];if(!c){c={parameters:ids,keys:[]};l.combinations.push(c);}S.param=c.parameters[0];S.comboSecond=c.parameters[1];S.comboMode=true;S.keyMode=true;ensureCombinationKey();S.tool='mesh';});
}
function stopPoseSweep(){if($('#sweep-pose'))$('#sweep-pose').textContent='Проверить движение';S.sweepToken=(S.sweepToken||0)+1;S.sweeping=false;}
function sweepPose(){
  if(S.sweeping){stopPoseSweep();renderInspector();return;}
  const qs=poseAxes().map(id=>S.project.parameters.find(q=>q.id===id));if(!qs[0]||!qs[1]||qs[0]===qs[1])throw Error('Выберите две разные оси');
  stop();S.keyMode=false;S.comboMode=false;const token=++S.sweepToken,start=performance.now();S.sweeping=true;$('#sweep-pose').textContent='Остановить проверку';
  const path=[[0,0],[-1,0],[-1,1],[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[0,0]];
  const tick=now=>{if(token!==S.sweepToken||!S.sweeping)return;const t=Math.min((now-start)/650,path.length-1),i=Math.min(path.length-2,Math.floor(t)),f=t-i,u=f*f*(3-2*f);
    qs.forEach((q,j)=>{const v=path[i][j]*(1-u)+path[i+1][j]*u;q.value=q.default+v*(v>=0?q.max-q.default:q.default-q.min);});syncParams();poseGrid();draw();
    if(t<path.length-1)requestAnimationFrame(tick);else{stopPoseSweep();dirty();renderInspector();}};requestAnimationFrame(tick);
}
function bindEditorInspector(l){
  if(S.tab!=='model')return;
  for(const axis of ['X','Y'])$('#pose-'+axis).onchange=e=>{stopPoseSweep();S['pose'+axis]=e.target.value;poseGrid();};
  poseGrid();$('#edit-pose').onclick=safely(editCurrentPose);$('#sweep-pose').onclick=safely(sweepPose);
  $('#add-head-axes').onclick=safely(()=>change(()=>{for(const [id,name] of [['ParamAngleX','Поворот головы X'],['ParamAngleY','Поворот головы Y']])if(!S.project.parameters.some(q=>q.id===id)){if(S.project.parameters.length>=192)throw Error('Достигнут предел параметров');S.project.parameters.push({id,name,min:-30,max:30,default:0,value:0});S.project.tracks[id]=[];}S.poseX='ParamAngleX';S.poseY='ParamAngleY';}));
  $('#onion-pose').onclick=()=>{S.onion=S.onion?null:{project:S.project.id,layers:S.project.layers.filter(l=>l.visible&&!l.mask_only).map(l=>({vertices:vertices(l),triangles:clone(l.triangles)}))};renderInspector();draw();};
  $('#check-mesh').onclick=()=>{const issues=EditorOps.diagnostics(S.project);modal('Проверка текущей позы',issues.length?`<p>Сжатые или перевёрнутые треугольники. Проверьте эти детали:</p><div class="issue-list">${issues.map(i=>`<button data-issue="${esc(i.id)}">${esc(i.name)} · ${i.count}</button>`).join('')}</div>`:'<p>В текущей позе не найдено сжатых или перевёрнутых треугольников. Просветы, края рисунка и качество мимики проверяются визуально.</p>');$$('[data-issue]').forEach(b=>b.onclick=()=>{S.layer=b.dataset.issue;S.tool='mesh';closeModal();render();});};
  if(!l)return;
  $('#lock-part').onchange=e=>change(()=>l.locked=e.target.checked);
  if($('#polar-rotation'))$('#polar-rotation').onchange=e=>change(()=>l.rotation_mode=e.target.checked?'polar':'legacy');
  if($('#insert-point'))$('#insert-point').onclick=()=>{S.tool='insert';$('#show-mesh').checked=true;toast('Нажмите внутри треугольника. V — движение, M — вершины.');draw();};
  if($('#subdivide-mesh'))$('#subdivide-mesh').onclick=safely(()=>change(()=>{if(l.locked)throw Error('Снимите фиксацию детали');EditorOps.subdivide(l);S.tool='mesh';S.vertex=null;S.selectedVertices=[];}));
  if($('#delete-point'))$('#delete-point').onclick=safely(()=>change(()=>{if(l.locked)throw Error('Снимите фиксацию детали');if(S.vertex==null)throw Error('Выберите точку на холсте');EditorOps.removeVertex(l,S.vertex);S.vertex=null;S.selectedVertices=[];}));
  if($('#soft-radius'))$('#soft-radius').onchange=e=>{S.softRadius=Math.max(0,Math.min(1000,+e.target.value||0));};
  if($('#refine-warp'))$('#refine-warp').onclick=safely(()=>change(()=>{EditorOps.refineWarp(l);S.vertex=null;S.selectedVertices=[];}));
  if($('#replace-art'))$('#replace-art').onclick=()=>$('#replace-file').click();
}
function initEditorUI(){
  $('#new-project').insertAdjacentHTML('afterend','<button id="copy-project" class="square" aria-label="Создать копию проекта" title="Создать копию проекта">⧉</button>');$('#copy-project').onclick=safely(async()=>{await save();const p=await api('save-copy',{project:clone(S.project)});await adopt(p);toast('Открыта самостоятельная копия проекта');});
  const group=$('.tool-group');group.insertAdjacentHTML('beforeend','<button id="hand-tool" aria-label="Перемещать холст (H)" title="Перемещать холст (H)">✥</button>');
  $('#fit').insertAdjacentHTML('beforebegin','<button id="focus-part" aria-label="Приблизить выбранную деталь">Деталь</button><button id="zoom-out" aria-label="Уменьшить">−</button><button id="zoom-in" aria-label="Увеличить">+</button>');
  $('#focus-part').onclick=safely(()=>{const l=layer();if(!l)throw Error('Выберите деталь');const ids=Rig.descendants(l.id,S.project),world=Rig.evaluator(S.project),points=(l.type?S.project.layers.filter(n=>ids.has(n.id)&&!n.mask_only):[l]).flatMap(world);if(!points.length)return;const xs=points.map(v=>v[0]),ys=points.map(v=>v[1]),x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y,box=canvas.getBoundingClientRect(),scale=Math.max(.02,Math.min(16,(box.width-100)/Math.max(w,80),(box.height-100)/Math.max(h,80)));S.view={scale,x:box.width/2-(x+w/2)*scale,y:box.height/2-(y+h/2)*scale};updateZoom();draw();});
  $('#hand-tool').onclick=()=>{S.tool='hand';render();};$('#zoom-in').onclick=()=>zoomAt(1.3);$('#zoom-out').onclick=()=>zoomAt(1/1.3);
  $('#layer-search').oninput=renderLayers;$('#show-masks').onchange=renderLayers;
  document.body.insertAdjacentHTML('beforeend','<input id="replace-file" type="file" accept=".png,.jpg,.jpeg,.webp" hidden>');
  $('#replace-file').onchange=safely(async e=>{try{const file=e.target.files[0],l=layer();if(!file||!l||l.type)return;if(file.size>64*1024*1024)throw Error('Файл больше 64 МБ');const id=l.id;await save();const content=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
    const p=await api('replace-asset',{project_id:S.project.id,layer_id:id,revision:S.project._revision,content});checkpoint();S.project=Rig.normalize(p);S.dirty=false;await loadImages();render();toast('Рисунок заменён. Геометрия и формы сохранены; проверьте совмещение.');}finally{e.target.value='';}});
  window.addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)||$('#dialog').open)return;if(e.key.toLowerCase()==='h'){S.tool='hand';render();}if(e.key==='Escape'){stopPoseSweep();S.tool='move';draw();}if(e.key==='+'||e.key==='=')zoomAt(1.2);if(e.key==='-')zoomAt(1/1.2);});
}

// UI state only. Camera, playback, tools, persistence and undo belong to the editor.
const Theatre=(()=>{
  let tree='folders',pane='layer',ready=false,previousView=null,bounds=null,interest=null;
  const folders=new Set(),frames=new Map(),framing=new Map();
  let renderTicket=0,lastTab='';
  const glyph=k=>`<svg aria-hidden="true" class="ui-icon" viewBox="0 0 24 24"><use href="#ui-${k}"></use></svg>`;
  const param=id=>S.project.parameters.find(q=>q.id===id);
  const number=v=>Number(v.toFixed(3)).toLocaleString('ru-RU',{maximumFractionDigits:3});
  const stops=q=>[q.min,(q.min+q.default)/2,q.default,(q.default+q.max)/2,q.max];
  const eyeIds=['ParamEyeBallX','ParamEyeBallY','ParamEyeIris','ParamPupil','ParamEyePupil','ParamPupilSize'];
  const iris=()=>S.project.layers.find(l=>l.id==='iris.L')||S.project.layers.find(l=>!l.mask_only&&/радужка|^iris\b/i.test(l.name));
  const hasEyes=()=>eyeIds.some(id=>param(id));
  const eyesOpen=()=>S.tab==='model'&&pane==='eyes';
  const faceBound=()=>S.project.layers.some(l=>l.visible&&!l.mask_only&&
    (l.role!==undefined?Avatar.head(l):HeadTurn.classify(l.name))==='face');
  const groupName=l=>{
    const folder=LayerFolders.path(l);
    if(folder||l.editor_folder==='')return folder;
    const label=l.name.toLowerCase();
    if(/ресниц|век[оаи]|глаз|бров|радуж|зрач|eyeball|eye|pupil|iris|brow/.test(label))return 'Глаза';
    if(/чёлк|челк|волос|локон|пряд|косич|hair|bangs/.test(label))return 'Волосы';
    if(/нос\b|губ|рот\b|лиц[оа]|щёк|скул|подбород|mouth|lip|face|nose/.test(label))return 'Лицо';
    return 'Без папки';
  };
  function reveal(k){
    tree='folders';for(const a of LayerFolders.parents(k))folders.add(a);
  }
  function reset(){
    $('#show-links').checked=false;
    tree='folders';folders.clear();frames.clear();framing.clear();renderTicket++;ready=false;previousView=null;
    lastTab='';bounds=null;interest=null;S.selectedVertices=[];S.parameterSearch='';S.tool='move';S.onion=null;
    $('#layer-search').value='';$('#show-mesh').checked=false;
    const eye=iris();
    pane=eye&&hasEyes()?'eyes':'layer';
    if(pane==='eyes'&&S.tab==='model')S.layer=eye.id;
    if(layer())reveal(groupName(layer()));
    $('#back-overview').hidden=true;
  }
  function navigate(tab){
    if(tab==='animation'&&S.tab!=='animation')S.previewAtCursor=true;
    if(tab!=='animation'&&S.tab==='animation'&&!S.playing)S.previewAtCursor=false;
    if(tab!=='model'&&['mesh','insert'].includes(S.tool))S.tool='move';
    S.tab=tab;
    if(tab==='model'&&layer()?.type&&pane==='eyes')pane='layer';
    $('#inspector').scrollTop=0;
  }
  function workspace(){
    const tab=S.tab,p=S.project;
    $('.app').dataset.mode=tab;
    $('#clip-library').hidden=tab!=='animation';
    if(tab!==lastTab){
      const view=$('#live-framing');
      if(lastTab)framing.set(lastTab,view.value);
      view.value=framing.get(tab)||(tab==='mimic'&&faceBound()?'face':'full');
      lastTab=tab;
    }
    const headings={mimic:'Мимика',capture:'Эфир',animation:p.active_clip||'Анимация'};
    $('.live-heading h2').textContent=headings[tab]||'Предпросмотр';
    const turn=param('ParamAngleX');
    $('#turn-strip').hidden=!(tab==='model'&&renderer&&p.layers.length&&turn&&turn.max>1&&EmotionPresets.bound(p).has(turn.id));
    $('#audit-poses').disabled=!p.layers.length;
    $('#mesh-tool').disabled=!layer();$('#focus-part').disabled=!layer();$('#head-turn').disabled=!p.layers.length;
    if(layer()?.type)tree='rig';
    if(S.keyMode&&pane!=='mesh')pane='forms';
    else if(layer()?.type&&pane==='eyes')pane='layer';
  }
  function selectLayer(){
    const l=layer();for(const k of LayerFolders.parents(groupName(l)))folders.add(k);previousView=null;$('#back-overview').hidden=true;
    if(S.tab==='model')pane=S.tool==='mesh'?'mesh':hasEyes()&&/(iris|радуж|зрач)/i.test(l.id+' '+l.name)?'eyes':'layer';
  }
  function layers(){
    const root=$('#layers'),query=$('#layer-search').value.trim(),mask=$('#show-masks').checked;

    const p=S.project,items=p.layers.slice().reverse(),has=items.some(l=>l.mask_only);
    const list=items.filter(l=>(!l.mask_only||mask)&&matchesPartSearch([l.name,l.id,groupName(l)].join(' '),query));
    $('#mask-option').hidden=!has;$('#layer-count').textContent=tree==='rig'?p.deformers.length:query?list.length:items.length;
    const rig=tree==='rig';
    $('.section-title h2').textContent=rig?'Деформеры':tree==='order'?'Порядок':'Слои';
    $('#layer-search').placeholder=rig?'Найти деформер':'Найти слой';
    for(const [id,key] of [['rig-view','rig'],['order-view','order']]){
      const b=$('#'+id);b.setAttribute('aria-pressed',String(tree===key));
      b.title=tree===key?'Вернуться к папкам':key==='order'?'Порядок отрисовки сверху вниз':'Деформеры';
      b.setAttribute('aria-label',b.title);b.innerHTML=glyph(tree===key?'Folder':key==='order'?'ArrowDownUp':'Boxes');
    }
    const row=l=>{
      const name=l.name.replace(/^Цвет · /,'');
      return `<div class="layer ${l.id===S.layer?'active':''} ${l.visible?'':'hidden-layer'}">
        <button class="select-layer" data-layer="${esc(l.id)}" aria-pressed="${l.id===S.layer}" title="${esc(l.name)}">
        <img loading="lazy" src="/assets/${esc(l.asset)}" alt=""><span class="name">${esc(name)}</span></button>
        <button class="visibility" data-eye="${esc(l.id)}" title="${l.visible?'Скрыть':'Показать'} слой" aria-label="${l.visible?'Скрыть':'Показать'} слой ${esc(l.name)}" aria-pressed="${l.visible}">${glyph(l.visible?'Eye':'EyeOff')}</button></div>`;
    };
    const folderHTML=tree==='folders'?LayerFolders.tree(list,folders,query,row,glyph):list.map(row).join('');
    $('#folder-new').hidden=tree!=='folders';
    const scroll=root.scrollTop;
    root.innerHTML=`<div class="rig-list" ${rig?'':'hidden'}>${rigTreeHTML()}</div>`+
      (rig?'':folderHTML||`<p class="hint no-match">${p.layers.length?'По запросу нет слоёв':'Импортируйте рисунок, чтобы здесь появились слои.'}</p>`);
    root.scrollTop=scroll;
    LayerFolders.bind(root);
    for(const d of $$('.layer-folder',root))d.ontoggle=()=>{
      if(d.isConnected&&!query){if(d.open)folders.add(d.dataset.folder);else folders.delete(d.dataset.folder);}
    };
  }
  function surface(g,p,scale){
    if(!$('#checkers').checked)return;
    const tile=16/scale;g.fillStyle='#50404a';g.fillRect(0,0,p.width,p.height);g.fillStyle='#42353f';
    const {x,y}=S.view;
    const col0=Math.max(0,Math.floor(-x/16)),row0=Math.max(0,Math.floor(-y/16));
    const cols=Math.min(p.width/tile,(canvas.clientWidth-x)/16),rows=Math.min(p.height/tile,(canvas.clientHeight-y)/16);
    for(let r=row0;r<rows;r++)for(let c=col0;c<cols;c++)if((r+c)%2===0)g.fillRect(c*tile,r*tile,tile,tile);
  }
  function focusBox([x,y,w,h],pad=1){
    const box=resizeCanvas();if(!box.width||!box.height)return;
    const scale=Math.max(.02,Math.min(16,box.width/(w*pad),box.height/(h*pad)));
    S.view={scale,x:box.width/2-(x+w/2)*scale,y:box.height/2-(y+h/2)*scale};S.viewProject=S.project.id;updateZoom();
  }
  function initialView(){
    if(eyesOpen()&&faceBound())focusBox(LivePreview.previewBox(S.project,'face'),1.13);
    else fit();
  }
  function resetZoom(){previousView=null;$('#back-overview').hidden=true;}
  function eyeCloseup(){
    if(!iris())return;
    if(previousView){S.view=previousView;resetZoom();updateZoom();draw();return;}
    previousView={...S.view};
    const [x,y,w,h]=HeadTurn.bounds(vertices(iris()));
    focusBox([x-w*.8,y-h*.4,w*2.6,h*1.8]);
    $('#back-overview').hidden=false;draw();
  }
  function showPane(name){pane=name;}
  function setPane(name){
    pane=name;
    if(name==='mesh'&&layer()){S.tool='mesh';$('#show-mesh').checked=true;}
    if(name==='eyes'||name==='layer'){S.tool='move';S.comboMode=S.keyMode=false;$('#show-mesh').checked=false;}
    $('#inspector').scrollTop=0;render();
  }
  function inspector(el,l){
    if(S.tab!=='model')return;
    const sections=$$('.inspector-section',el),bench=$('.editor-workbench',el),tools=$('.mesh-workshop',el);
    const options=[...(hasEyes()?[['eyes','Глаза']]:[]),['layer',l?.type?'Узел':'Слой'],...(l?[['mesh','Сетка']]:[]),['forms','Формы']];
    if(!options.some(a=>a[0]===pane))pane='layer';
    if(S.keyMode&&pane!=='mesh')pane='forms';
    const head=$('.inspector-header',el);
    head.classList.add('model-sections');
    head.innerHTML=options.map(([id,n])=>`<button data-pane="${id}" aria-pressed="${pane===id}">${n}</button>`).join('');
    for(const b of $$('[data-pane]',el))b.onclick=()=>setPane(b.dataset.pane);
    for(const section of sections)section.hidden=pane!=='layer';
    const params=$('#parameter-list',el).closest('section');
    params.hidden=bench.hidden=pane!=='forms';
    if(tools){
      const mesh=document.createElement('section');mesh.className='inspector-section mesh-tools';mesh.hidden=pane!=='mesh';
      mesh.innerHTML=`<h3>${esc(l.name)}</h3>`;mesh.append(tools);el.append(mesh);
      const precision=$('#vertex-index',el)?.closest('details');
      if(precision)mesh.append(precision);
      mesh.insertAdjacentHTML('beforeend','<button type="button" class="wide" id="inspect-geometry">Проверить сетки</button>');
      $('#inspect-geometry').onclick=()=>$('#check-mesh').click();
    }
    if(pane==='forms'){
      head.after(params);
      params.after(bench);
      const opts=document.createElement('details');opts.className='pose-options';opts.innerHTML='<summary>Сочетание осей и контуры</summary>';opts.append(bench);
      params.insertBefore(opts,$('#parameter-search').closest('.field'));
      if(S.comboMode)opts.open=true;
    }
    if(pane==='eyes')eyes(el,true);
    if(pane==='layer'&&l){
      const title=document.createElement('div');title.className='selection-title';
      title.innerHTML=(l.asset?`<img src="/assets/${esc(l.asset)}" alt="">`:glyph('Boxes'))+`<b>${esc(l.name)}</b>`;
      head.after(title);
      if(!l.type){
        title.insertAdjacentHTML('beforeend',`<button id="folder-move" title="Переместить в папку" aria-label="Переместить в папку">${glyph('Folder')}</button>`);
        $('#folder-move').onclick=()=>LayerFolders.dialog('move');
      }
    }
    if(l&&StudioLinks.enabled())StudioLinks.panel(head,l);
    if(!l&&pane==='layer')head.insertAdjacentHTML('afterend','<p class="placeholder">Выберите деталь или импортируйте рисунок.</p>');
  }


  const clamped=(v,q)=>Math.max(q.min,Math.min(q.max,v));
  const unit=q=>q.value===q.default?0:(q.value-q.default)/(q.value>q.default?q.max-q.default:q.default-q.min);
  const fromUnit=(q,n)=>clamped(q.default+n*(n>=0?q.max-q.default:q.default-q.min),q);
  function beginEdit(){stop();S.keyMode=S.comboMode=false;checkpoint();}
  function edit(values){
    const inputs=Object.entries(values).filter(([id,v])=>param(id)&&Number.isFinite(v));
    if(!inputs.length)return;
    PerformanceRig.manualInput(inputs[0][0],()=>{
      for(const [id,v] of inputs){const q=param(id);q.value=clamped(v,q);}
      dirty();
    });
    syncParams();draw();LivePreview.request();
    $('#undo').disabled=!S.history.length;$('#redo').disabled=true;
  }
  function apply(values){beginEdit();edit(values);poseGrid();}
  function sync(){
    if(!S.project)return;
    const px=param('ParamEyeBallX'),py=param('ParamEyeBallY');
    const test=$('#interest');if(test)test.setAttribute('aria-pressed',String(!!interest&&Object.entries(interest.to).every(([id,v])=>param(id)?.value===v)));
    const pad=$('#gaze-pad');
    if(pad&&px&&py){
      pad.style.setProperty('--x',(50+unit(px)*50)+'%');pad.style.setProperty('--y',(50-unit(py)*50)+'%');
      pad.setAttribute('aria-label',`Взгляд. X ${number(px.value)}, Y ${number(py.value)}. Управляйте стрелками.`);
    }
    for(const n of $$('[data-eye-param]')){
      const q=param(n.dataset.eyeParam);if(!q)continue;
      if(n!==document.activeElement||n.type==='range')n.value=+q.value.toFixed(3);
      if(n.type==='range')fill(n);
    }
    for(const b of $$('[data-turn]')){
      const q=param('ParamAngleX');b.setAttribute('aria-pressed',String(!!q&&Math.abs(q.value-Number(b.dataset.turn))<.001));
    }
  }
  function bindEyes(el){
    const pad=$('#gaze-pad',el),x=param('ParamEyeBallX'),y=param('ParamEyeBallY');
    if(pad){
      function place(e){
        const r=pad.getBoundingClientRect();
        edit({[x.id]:fromUnit(x,2*(e.clientX-r.left)/r.width-1),[y.id]:fromUnit(y,1-2*(e.clientY-r.top)/r.height)});
      }
      pad.onpointerdown=e=>{if(e.button!==0||!e.isPrimary)return;beginEdit();pad.setPointerCapture(e.pointerId);place(e);};
      pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))place(e);};
      pad.onkeydown=e=>{
        if(!e.key.startsWith('Arrow')&&e.key!=='Home')return;
        e.preventDefault();e.stopPropagation();
        if(!e.repeat)beginEdit();
        const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
        edit({[x.id]:fromUnit(x,e.key==='Home'?0:unit(x)+.1*dx),[y.id]:fromUnit(y,e.key==='Home'?0:unit(y)+.1*dy)});
      };
      $('#centre-eyes').onclick=()=>apply({[x.id]:x.default,[y.id]:y.default});
    }
    for(const n of $$('[data-eye-param]',el)){
      const q=param(n.dataset.eyeParam);
      if(n.type==='number'){
        n.onchange=()=>{if(n.value!==''&&Number.isFinite(n.valueAsNumber))apply({[q.id]:n.valueAsNumber});n.value=+q.value.toFixed(3);};
        continue;
      }
      let editing=false;
      n.oninput=()=>{if(!editing){beginEdit();editing=true;}edit({[q.id]:+n.value});};
      n.onchange=n.onblur=()=>{editing=false;};
    }
    if($('#eyes-reset'))$('#eyes-reset').onclick=()=>apply(Object.fromEntries(eyeIds.map(param).filter(Boolean).map(q=>[q.id,q.default])));
    if($('#eye-focus'))$('#eye-focus').onclick=eyeCloseup;
    if($('#add-pupil'))$('#add-pupil').onclick=pupilDialog;
    if($('#interest'))$('#interest').onclick=()=>{
      const values={};
      if(interest&&Object.entries(interest.to).every(([id,v])=>param(id)?.value===v)){
        apply(interest.from);interest=null;return;
      }
      for(const [id,amount] of [['ParamPupil',.84],['ParamEyeBallX',.22],['ParamEyeBallY',.16],['ParamMouthForm',.4]]){
        const q=param(id);if(q)values[id]=fromUnit(q,amount);
      }
      interest={from:Object.fromEntries(Object.keys(values).map(id=>[id,param(id).value])),to:values};
      apply(values);
    };
    sync();
  }

  // This recipe is restricted to matched, unedited 9 × 8 iris sheets with the
  // pupil painted at the same UV centre. Other rigs keep their authored controls.
  function pupilLayers(){
    const layers=S.project.layers.filter(l=>/^(?:(?:shade|shine)\.)?iris\.[LR]$/.test(l.id));
    if(![2,6].includes(layers.length)||S.project.parameters.length>=192||
       eyeIds.slice(3).some(param)||!['iris.L','iris.R'].every(id=>layers.some(l=>l.id===id)))return [];
    return layers.every(l=>!l.locked&&!l.strand&&!l.dynamics?.length&&!l.combinations?.length&&
      !Object.values(l.keys).some(a=>a.length)&&l.uv.length===72&&l.triangles.length===112&&
      l.parent==='gaze'+l.id.slice(-1)&&/радужка и зрачок/i.test(l.name)&&
      l.uv.every(([x,y],i)=>Math.abs(x-i%9/8)<.03&&Math.abs(y-Math.floor(i/9)/7)<.03))?layers:[];
  }
  function pupilDialog(){
    const p=S.project;
    modal('Размер зрачка',`<p>Зрачок и радужка нарисованы вместе. Добавить параметр «Размер зрачка» для обоих глаз?</p>
      <p>Сетки радужек станут плотнее. Создадутся формы сужения и расширения. Текстуры и текущий размер глаз сохранятся. Действие можно отменить.</p>
      <div class="dialog-actions"><button id="cancel-pupil">Отмена</button><button id="confirm-pupil" class="primary">Добавить параметр</button></div>`);
    $('#cancel-pupil').onclick=closeModal;
    $('#confirm-pupil').onclick=safely(()=>{
      const targets=pupilLayers();
      if(S.project!==p||!targets.length)throw Error('Состояние модели изменилось. Откройте настройки заново.');
      change(()=>{
        p.tracks.ParamPupil=[];
        p.parameters.push({id:'ParamPupil',name:'Размер зрачка',min:-1,max:1,value:0,default:0});
        for(const l of targets){
          // A shared midpoint per edge keeps adjacent triangles watertight.
          const halves=new Map();
          function mid(a,b){
            const k=Math.min(a,b)*8192+Math.max(a,b);if(halves.has(k))return halves.get(k);
            const idx=l.vertices.length;
            for(const arr of [l.uv,l.vertices])arr.push([(arr[a][0]+arr[b][0])/2,(arr[a][1]+arr[b][1])/2]);
            halves.set(k,idx);return idx;
          }
          l.triangles=l.triangles.flatMap(([a,b,c])=>{
            const d=mid(a,b),e=mid(b,c),f=mid(c,a);return [[a,d,f],[d,b,e],[f,e,c],[d,e,f]];
          });
          const [cx,cy]=l.vertices.slice(0,72).reduce(([u,v],[x,y])=>[u+x/72,v+y/72],[0,0]);
          const centre=cy-(l.vertices[67][1]-l.vertices[4][1])*.04;
          l.keys.ParamPupil=[-1,1].map(value=>({value,delta:l.vertices.map(([x,y],i)=>{
            const [u,v]=l.uv[i],r=Math.hypot(u-.497,(v-.466)*.889);
            const f=(value<0?-.58:.685)*(r<=.118?1:Math.max(0,.30-r)/.182*.118/r);
            return [(x-cx)*f,(y-centre)*f];
          })}));
        }
        S.vertex=null;S.selectedVertices=[];S.keyMode=S.comboMode=false;StageLight.reset();
      });
      closeModal();toast('Размер зрачка доступен в параметрах, мимике и анимации.');
    });
  }
  const numeric=(q,name)=>`<input type="number" step="any" min="${q.min}" max="${q.max}" data-eye-param="${esc(q.id)}" aria-label="${esc(name)} — значение">`;
  const slider=(q,name)=>`<div class="eye-slide"><div><span>${esc(name)}</span>${numeric(q,name)}</div>
    <input type="range" min="${q.min}" max="${q.max}" step="${(q.max-q.min)/200}" data-eye-param="${esc(q.id)}" aria-label="${esc(name)}"></div>`;
  function eyes(el,model){
    const x=param('ParamEyeBallX'),y=param('ParamEyeBallY'),part=iris();
    const extras=model?[]:['ParamAngleX','ParamAngleY','ParamAngleZ','ParamMouthOpenY'];
    const section=document.createElement('section');section.className='inspector-section eye-controls';
    section.innerHTML=`${model?`<div class="eye-id">${part?`<img src="/assets/${esc(part.asset)}" alt="">`:glyph('Eye')}<div><h2>Глаза</h2><small>Параметры модели</small></div></div>`:'<h2>Ракурс и взгляд</h2>'}
      ${x&&y?`<div class="eye-bar"><strong>Взгляд</strong><button id="centre-eyes">${glyph('LocateFixed')} По центру</button></div>
        <div class="gaze-set"><div tabindex="0" role="group" id="gaze-pad"><i></i></div><div>${[x,y].map((q,i)=>`<label>${i?'Y':'X'}${numeric(q,q.name)}</label>`).join('')}</div></div>`:''}
      ${[...(x&&y?eyeIds.slice(2):eyeIds),...extras].map(param).filter(Boolean).map(q=>slider(q,q.id==='ParamEyeIris'?'Размер радужки':q.name)).join('')}
      ${pupilLayers().length?'<button id="add-pupil" class="wide">＋ Добавить размер зрачка</button>':''}
      <div class="eye-bar">${param('ParamPupil')?'<button id="interest">Поза «Интерес»</button>':'<small>Оба глаза</small>'}${hasEyes()?'<button id="eyes-reset">Сбросить глаза</button>':''}</div>
      ${model&&part?`<button type="button" class="loupe" id="eye-focus" title="Увеличить глаз или вернуться к портрету" aria-label="Увеличить глаз или вернуться к портрету"><canvas width="480" height="170"></canvas>${glyph('Maximize2')}</button>`:''}`;
    el.append(section);

    bindEyes(section);
  }
  function specialInspector(el){
    if(S.tab==='mimic'){
      el.innerHTML='';
      if(hasEyes()||param('ParamAngleX'))eyes(el,false);
      el.insertAdjacentHTML('beforeend',`<section class="inspector-section"><button class="wide" id="mimic-poses" ${S.project.layers.length?'':'disabled'}>${glyph('Grid2X2')} Проверить 25 ракурсов</button>
       <button class="wide" id="edit-model">${glyph('Layers')} Открыть в модели</button></section>`);
      $('#mimic-poses').onclick=safely(Workshop.check);
      $('#edit-model').onclick=()=>$('[data-tab="model"]').click();
      return true;
    }
    if(S.tab!=='drawing')return false;
    const l=layer(),hasArt=l?.asset&&S.images.has(l.asset);
    const button=(id,k,n,active=true)=>`<button class="drawing-action" id="${id}" ${active?'':'disabled'}>${glyph(k)}<span>${n}</span>${glyph('ChevronRight')}</button>`;
    el.innerHTML=`<div class="inspector-header"><h2>Рисунок</h2></div>
      <section class="inspector-section"><h3>Исходники</h3>
      ${button('draw-import','FolderInput','Добавить рисунок')}
      ${button('draw-psd','FileStack','Обновить из PSD',S.project.layers.length)}
      <p class="hint">PNG, JPEG, WebP, PSD, архив проекта, движения и выражения.</p></section>
      <section class="inspector-section"><h3>${esc(l?.name||'Деталь')}</h3>
      ${button('draw-cut','Scissors','Вырезать деталь',hasArt)}
      ${button('draw-face','User','Разметить портрет',hasArt)}
      ${button('draw-swap','Replace','Заменить рисунок',hasArt)}
      ${hasArt?'':'<p class="hint">Для работы с деталью выберите слой с рисунком.</p>'}</section>
      <section class="inspector-section"><h3>Сборка</h3>
      ${button('draw-map','Layers','Разметка и сборка',S.project.layers.length)}
      ${button('draw-eyes','Eye','Собрать глаза из слоёв',S.project.layers.length)}
      ${button('draw-wizard','WandSparkles','Мастер аватара')}</section>`;
    $('#draw-import').onclick=()=>$('#file-input').click();$('#draw-psd').onclick=Workshop.updatePSD;
    $('#draw-cut').onclick=safely(()=>Workshop.editImage(false));$('#draw-face').onclick=safely(()=>Workshop.editImage(true));
    $('#draw-swap').onclick=()=>$('#replace-file').click();$('#draw-map').onclick=safely(Workshop.mapping);
    $('#draw-eyes').onclick=safely(openAssembly);$('#draw-wizard').onclick=Workshop.start;
    return true;
  }


  // Resize around the previous centre. A hidden stage has a zero-size box.
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h||!S.project)return;
    if(bounds&&S.viewProject===S.project.id){
      const k=Math.min(w/bounds.w,h/bounds.h);
      const adjust=v=>({x:w/2+(v.x-bounds.w/2)*k,y:h/2+(v.y-bounds.h/2)*k,scale:v.scale*k});
      S.view=adjust(S.view);if(previousView)previousView=adjust(previousView);updateZoom();
    }
    bounds={w,h};draw();
  }
  function renderArt(world,dpr){
    const p=S.project,{scale,x,y}=S.view;
    // At high zoom, render only visible geometry at screen resolution.
    const destScale=scale*dpr;
    if(destScale>1.3&&Math.max(canvas.width,canvas.height)<=4096){
      const frame=renderer.render({...p,width:canvas.width,height:canvas.height},S.images,
        l=>world(l).map(([a,b])=>[(a*scale+x)*dpr,(b*scale+y)*dpr]));
      ctx.drawImage(frame,-x/scale,-y/scale,canvas.width/destScale,canvas.height/destScale);
      loupe(frame,destScale,x*dpr,y*dpr);
    }else{
      const frame=renderer.render(p,S.images,world);
      ctx.drawImage(frame,0,0);loupe(frame);
    }
  }
  function loupe(image,factor=1,tx=0,ty=0){
    const small=$('#eye-focus canvas');if(!small||!ready||!eyesOpen())return;
    const part=iris();if(!part)return;
    const [x,y,w,h]=HeadTurn.bounds(vertices(part)),width=w*3.1,height=width*small.height/small.width;
    const g=small.getContext('2d');g.clearRect(0,0,small.width,small.height);
    const sx=(x+(w-width)/2)*factor+tx,sy=(y+(h-height)/2)*factor+ty;
    if(sx+width*factor<0||sy+height*factor<0||sx>image.width||sy>image.height){
      g.drawImage(S.images.get(part.asset),(small.width-small.height)/2,0,small.height,small.height);
    }else g.drawImage(image,sx,sy,width*factor,height*factor,0,0,small.width,small.height);
  }
  function onDraw(){sync();}
  // The thumbnails use neutral poses. Changing a live parameter does not invalidate them.
  let portraitUpdate;
  function invalidate(){
    frames.clear();
    renderTicket++;
    clearTimeout(portraitUpdate);
    portraitUpdate=setTimeout(portraits,190);
  }
  function imagesReady(){
    ready=true;frames.clear();
    if(S.tab==='drawing')renderInspector();
    portraits();
  }
  function thumbnail(key,values,el){
    const d=el.getContext('2d'),size=el.width;
    if(!frames.has(key)){
      const p=S.project,pose={...p,parameters:p.parameters.map(q=>({...q,value:values[q.id]??q.default}))};
      const world=Rig.evaluator(pose);
      const [x,y,w,h]=LivePreview.previewBox(p,'face');
      const scale=size/Math.max(w,h),dx=(size-w*scale)/2-x*scale,dy=(size-h*scale)/2-y*scale;
      const frame=renderer.render({...pose,width:size,height:size},S.images,l=>world(l).map(([a,b])=>[a*scale+dx,b*scale+dy]));
      const save=document.createElement('canvas');save.width=save.height=size;
      save.getContext('2d').drawImage(frame,0,0);frames.set(key,save);
      if(frames.size>60)frames.delete(frames.keys().next().value);
    }
    d.drawImage(frames.get(key),0,0,size,size);
  }
  function portraits(){
    clearTimeout(portraitUpdate);
    const token=++renderTicket;
    if(!ready||!renderer||!S.project?.layers.length)return;
    const jobs=[];
    const turn=$('#turn-strip'),x=param('ParamAngleX');
    if(!turn.hidden&&x&&!document.body.classList.contains('player')){
      turn.innerHTML=stops(x).map(v=>`<button data-turn="${v}" aria-label="Поворот ${number(v)} градусов"><canvas width="148" height="148"></canvas><span>${v>0?'+':''}${number(v)}°</span></button>`).join('');
      for(const b of $$('[data-turn]')){
        const value=+b.dataset.turn;
        b.onclick=()=>apply({[x.id]:value});
        jobs.push(['turn/'+value,{[x.id]:value},$('canvas',b)]);
      }
      sync();
    }
    if(['mimic','capture'].includes(S.tab)||document.body.classList.contains('player')){
      for(const b of $$('[data-perform]').slice(0,24)){
        const e=S.project.expressions.find(e=>e.id===b.dataset.perform);if(!e)continue;
        let c=$('canvas',b);
        if(!c){c=document.createElement('canvas');c.width=c.height=124;c.setAttribute('aria-hidden','true');b.prepend(c);}
        const values={};
        for(const [id,v] of Object.entries(e.values)){
          const q=param(id);if(!q)continue;
          values[id]=clamped(e.blends?.[id]==='Add'?q.default+v:e.blends?.[id]==='Multiply'?q.default*v:v,q);
        }
        jobs.push(['exp/'+e.id+JSON.stringify(values),values,c]);
      }
    }
    // Yield between uncached portraits so playback and input stay responsive.
    function step(){
      if(token!==renderTicket||!jobs.length)return;
      do{
        const job=jobs.shift();if(!job[2].isConnected)continue;
        const cached=frames.has(job[0]);thumbnail(...job);
        if(!cached)break;
      }while(jobs.length);
      if(jobs.length)requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function timeline(){
    $('#playing-now').hidden=!S.playing;
    if(S.tab!=='animation')return;
    const p=S.project,host=$('#clip-library'),clips=Object.entries(p.clips||{});
    $('.live-heading h2').textContent=p.active_clip||'Анимация';
    const old=host.scrollTop;
    host.innerHTML=`<div class="section-title"><h2>Клипы</h2><small>${clips.length}</small></div>`+
      clips.map(([name,c])=>`<button data-clip="${esc(name)}" title="${esc(name)}" aria-pressed="${name===p.active_clip}">${glyph('Clapperboard')}<span>${esc(name.replace(/^\d+[а-я]?\s*[·.]?\s+/i,''))}</span><small>${number(name===p.active_clip?p.duration:c.duration)} с</small></button>`).join('')+
      (!clips.length?'<div class="placeholder">Здесь появятся движения модели. Можно записать позы в эфире или импортировать движение.</div>':'')+
      `<button id="load-motion">${glyph('FolderInput')} Импорт движения</button>`;
    for(const b of $$('[data-clip]',host))b.onclick=safely(()=>selectMotionClip(b.dataset.clip));
    $('#load-motion').onclick=()=>$('#file-input').click();host.scrollTop=old;
    const curves=$('#curves'),y=curves.scrollTop;
    let tracks=p.parameters.filter(q=>p.tracks[q.id]?.length);
    if(parameter()&&!tracks.includes(parameter()))tracks.unshift(parameter());
    const colors=['#ffc47d','#ff8a9e','#d1adff','#9be0ca','#efb3a5'];
    curves.innerHTML=tracks.map((q,j)=>{
      const keys=p.tracks[q.id]||[],t=v=>Number((500*v/p.duration).toFixed(2)),h=v=>Number((29-23*(v-q.min)/(q.max-q.min)).toFixed(2));
      // Sample only the enclosing keyframes. Large recordings can contain thousands of keys.
      const ordered=[...keys].sort((a,b)=>a.time-b.time);
      let at=0;
      const points=Array.from({length:129},(_,i)=>{
        const time=p.duration*i/128;
        while(at+1<ordered.length&&ordered[at+1].time<=time)at++;
        return [t(time),h(Rig.sample(ordered.slice(at,at+2),time,q.value))].join(',');
      }).join(' ');
      const diamonds=keys.length>55?'':keys.map(k=>`M${t(k.time)} ${h(k.value)-3}l3 3-3 3-3-3z`).join(' ');
      return `<button class="track-row" data-track="${esc(q.id)}" aria-pressed="${S.param===q.id}" title="${esc(q.name)}">
       <span>${esc(q.name)}</span><small>${keys.length}</small>
       <svg viewBox="0 0 500 34" preserveAspectRatio="none" style="color:${colors[j%colors.length]}" aria-hidden="true"><polyline points="${points}" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="1.45" fill="none"/><path d="${diamonds}" fill="currentColor"/></svg></button>`;
    }).join('');
    curves.scrollTop=y;
    for(const b of $$('[data-track]',curves))b.onclick=e=>{
      const r=$('svg',b).getBoundingClientRect();S.param=b.dataset.track;
      if(e.clientX>=r.left){stop();setTime(Math.min(1,(e.clientX-r.left)/r.width)*p.duration);}
      renderInspector();renderTimeline();
    };
    cursor();
  }
  function cursor(){
    if(S.tab==='animation')$('#curves').style.setProperty('--at',100*S.time/S.project.duration+'%');
  }
  function player(on){
    if(on){
      $('.player-tools').append($('.perform-tools'),$('.stage-actions'),$('#live-status'),$('#live-sources'));
    }else{
      $('.live-controls').prepend($('.perform-tools'),$('.stage-actions'),$('#live-status'));
      $('.live-controls').append($('#live-sources'));
    }
    $('#clip-library').inert=on;$('#turn-strip').inert=on;
    if(!on){
      if(['model','drawing','ai'].includes(S.tab))$('#live-framing').value='full';
      const back=$('#expand-preview');
      (back.offsetWidth?back:$('#ws-screen')).focus({preventScroll:true});
    }
    else $('#ws-screen').focus({preventScroll:true});
    portraits();
  }
  function fill(input){
    const a=Number(input.min||0),b=Number(input.max||100);
    input.style.setProperty('--amount',(b>a?100*(+input.value-a)/(b-a):0)+'%');
  }
  function finish(){
    for(const i of $$('input[type="range"]'))fill(i);
    portraits();
  }
  function init(){
    const tools=$('#project-tools');
    $('#playing-now').onclick=play;
    $('#running-inputs').onclick=()=>PerformanceRig.player(true);
    function activeSources(){
      const items=[['live-camera','Камера'],['ws-mic','Микрофон'],['ws-record','Запись'],['ws-obs','OBS']];
      const list=items.filter(([id])=>$('#'+id).getAttribute('aria-pressed')==='true');
      const status=$('#running-inputs');status.hidden=!list.length;status.textContent=list.map(a=>a[1]).join(' · ');
    }
    const indicator=new MutationObserver(activeSources);
    for(const id of ['live-camera','ws-mic','ws-record','ws-obs'])indicator.observe($('#'+id),{attributes:true,attributeFilter:['aria-pressed']});
    tools.addEventListener('click',e=>{if(e.target.closest('button'))tools.open=false;});
    document.addEventListener('pointerdown',e=>{if(!tools.contains(e.target))tools.open=false;});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')tools.open=false;});
    $('#wizard').onclick=()=>Workshop.start();
    $('#copy-project').className='';$('#copy-project').innerHTML=glyph('Copy')+'Создать копию';
    for(const [id,k] of [['hand-tool','Hand'],['zoom-in','ZoomIn'],['zoom-out','ZoomOut'],['focus-part','Scan']]){
      const b=$('#'+id);b.innerHTML=glyph(k);b.title=b.getAttribute('aria-label');
    }
    $('#hand-tool').after($('#mesh-tool'));
    $('#audit-poses').onclick=safely(Workshop.check);
    $('#back-overview').onclick=eyeCloseup;
    $('#expand-preview').onclick=()=>PerformanceRig.player(true);
    $('#canvas-shell').insertAdjacentHTML('beforeend',`<label class="paper check" title="Показать прозрачность холста"><input type="checkbox" id="checkers"><span>Фон</span></label>`);
    $('#checkers').onchange=draw;
    for(const [id,key] of [['rig-view','rig'],['order-view','order']])$('#'+id).onclick=()=>{
      tree=tree===key?'folders':key;$('#layers').scrollTop=0;renderLayers();
    };
    document.addEventListener('input',e=>{if(e.target.type==='range')fill(e.target);});
    const updates=new MutationObserver(records=>{
      for(const rec of records)for(const el of rec.addedNodes)if(el.nodeType===1){
        if(el.matches('input[type="range"]'))fill(el);
        for(const n of $$('input[type="range"]',el))fill(n);
      }
    });
    updates.observe($('#dialog-content'),{childList:true,subtree:true});
  }
  return {groupName,reveal,init,reset,resize,renderArt,workspace,navigate,layers,selectLayer,inspector,specialInspector,showPane,
          imagesReady,invalidate,finish,eyesOpen,onDraw,initialView,surface,resetZoom,sync,timeline,cursor,player};
})();

