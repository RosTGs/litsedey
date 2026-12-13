'use strict';
function allNodes(){return [...S.project.layers,...S.project.deformers];}
function parentOptions(node){const forbidden=Rig.descendants(node.id,S.project);return '<option value="">Корень модели</option>'+S.project.deformers.filter(d=>!forbidden.has(d.id)).map(d=>`<option value="${esc(d.id)}" ${d.id===node.parent?'selected':''}>${esc(d.name)}</option>`).join('');}
function rigTreeHTML(){
  S.expandedDeformers??=new Set();
  const query=$('#layer-search').value.trim().toLocaleLowerCase(),allowed=new Set();
  if(query)for(const n of allNodes())if(matchesPartSearch(n.name,query)){allowed.add(n.id);for(const d of Rig.chain(n,S.project))allowed.add(d.id);}
  let html='<div class="rig-heading"><h3>Деформеры</h3><button id="add-deformer" aria-label="Добавить деформер">+</button></div>';
  function tree(parent,depth){for(const d of S.project.deformers.filter(d=>(d.parent||null)===parent&&(!query||allowed.has(d.id)))){
    const hasChildren=S.project.deformers.some(n=>n.parent===d.id),open=!!query||S.expandedDeformers.has(d.id);
    html+=`<div class="deformer-branch" style="padding-left:${depth*10}px">${hasChildren?`<button class="fold-deformer" data-fold="${esc(d.id)}" aria-expanded="${open}" aria-label="${open?'Свернуть':'Раскрыть'} ${esc(d.name)}">${open?'−':'+'}</button>`:'<span class="fold-spacer"></span>'}<button class="deformer-row ${S.layer===d.id?'active':''}" data-node="${esc(d.id)}" aria-pressed="${d.id===S.layer}"><span aria-hidden="true">${d.type==='rotation'?'↻':'▦'}</span><span>${esc(d.name)}</span><small>${allNodes().filter(n=>n.parent===d.id).length}</small></button></div>`;
    if(open)tree(d.id,depth+1);
  }}tree(null,0);
  return html+'<div class="rig-heading"><h3>Порядок слоёв</h3><small>верх → низ</small></div>';
}
function bindRigTree(){
  $('#add-deformer').onclick=addDeformerDialog;
  $$('[data-node]').forEach(b=>b.onclick=()=>{stop();S.layer=b.dataset.node;S.keyMode=false;S.comboMode=false;S.selectedVertices=[];S.vertex=null;S.tab='model';render();});
  $$('[data-fold]').forEach(b=>b.onclick=()=>{const id=b.dataset.fold;S.expandedDeformers.has(id)?S.expandedDeformers.delete(id):S.expandedDeformers.add(id);renderLayers();});
}
function rigInspectorHTML(l){if(!l||S.tab!=='model')return '';return `<section class="inspector-section rig-properties">${l.type?`<h3>${l.type==='rotation'?'Вращательный деформер':'Деформер сетки'}</h3><div class="field"><label for="node-name">Название</label><input id="node-name" value="${esc(l.name)}" maxlength="120"></div><p class="hint">${l.type==='rotation'?'Центр и рычаг управляют положением, углом и масштабом дочерних деталей.':'Точки решётки плавно деформируют все дочерние детали.'}</p>`:''}<div class="field"><label for="node-parent">Родительский деформер</label><select id="node-parent">${parentOptions(l)}</select></div><p class="hint">Дочерние детали наследуют движение родителя. При смене родителя текущая поза сохраняется. Изогнутый родитель требует возврата в нейтраль.</p>${!l.type?`<details><summary>Маски и обрезка</summary><div class="field"><label for="layer-mask">Обрезать по слою</label><select id="layer-mask"><option value="">Без маски</option>${S.project.layers.filter(q=>q!==l).map(q=>`<option value="${esc(q.id)}" ${l.masks?.includes(q.id)?'selected':''}>${esc(q.name)}</option>`).join('')}</select></div><label class="check"><input id="mask-invert" type="checkbox" ${l.mask_invert?'checked':''}> Инвертировать маску</label><label class="check"><input id="mask-only" type="checkbox" ${l.mask_only?'checked':''}> Этот слой — только маска</label><p class="hint">Прозрачность маски обрезает слой. Скрытый источник продолжает работать как маска.</p></details>`:`<button id="remove-deformer" class="wide danger">Удалить деформер с отвязкой деталей</button>`}<button id="edit-combination" class="wide" style="margin-top:12px">Сочетание двух параметров</button><details><summary>Точная правка точки</summary><div class="field"><label for="vertex-index">Точка сетки</label><select id="vertex-index">${l.vertices.map((v,i)=>`<option value="${i}" ${i===(S.vertex??0)?'selected':''}>${l.type==='rotation'?(i?'Рычаг':'Центр'):'Точка '+(i+1)}</option>`).join('')}</select></div><div class="two-fields"><div class="field"><label for="vertex-x">X, px</label><input id="vertex-x" type="number" step="0.1"></div><div class="field"><label for="vertex-y">Y, px</label><input id="vertex-y" type="number" step="0.1"></div></div><button id="set-vertex" class="wide">Применить координаты</button><p class="hint">Координаты до родительских деформеров. Стрелки на холсте перемещают выбранную точку в режиме сетки.</p></details></section>`;}
function bindRigInspector(l){if(!l||S.tab!=='model')return;
  if($('#node-name'))$('#node-name').onchange=e=>change(()=>l.name=e.target.value.trim()||'Деформер');
  $('#node-parent').onchange=safely(e=>change(()=>{EditorOps.reparent(S.project,l.id,e.target.value||null);S.keyMode=false;S.comboMode=false;}));
  if($('#remove-deformer'))$('#remove-deformer').onclick=safely(()=>change(()=>{EditorOps.removeDeformer(S.project,l.id);S.layer=firstPaintLayer();S.keyMode=false;S.comboMode=false;}));
  if($('#layer-mask'))$('#layer-mask').onchange=safely(e=>{const id=e.target.value,seen=new Set([l.id]);function cycle(i){if(seen.has(i))return true;seen.add(i);return (S.project.layers.find(q=>q.id===i)?.masks||[]).some(cycle);}if(id&&cycle(id)){e.target.value=l.masks?.[0]||'';throw Error('Маски не могут ссылаться друг на друга по кругу');}change(()=>l.masks=id?[id]:[]);});
  if($('#mask-invert'))$('#mask-invert').onchange=e=>change(()=>l.mask_invert=e.target.checked);
  if($('#mask-only'))$('#mask-only').onchange=e=>change(()=>l.mask_only=e.target.checked);
  $('#edit-combination').onclick=combinationDialog;
  const sync=()=>{S.vertex=+$('#vertex-index').value;const v=Rig.local(l,S.project.parameters)[S.vertex];$('#vertex-x').value=+v[0].toFixed(2);$('#vertex-y').value=+v[1].toFixed(2);draw();};$('#vertex-index').onchange=()=>{S.selectedVertices=[+$('#vertex-index').value];sync();};sync();
  $('#set-vertex').onclick=safely(()=>{const x=+$('#vertex-x').value,y=+$('#vertex-y').value;if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>16384||Math.abs(y)>16384)throw Error('Координаты: от −16384 до 16384');change(()=>{const i=+$('#vertex-index').value,old=Rig.local(l,S.project.parameters)[i],target=S.keyMode?ensureKey().delta:l.vertices;target[i][0]+=x-old[0];target[i][1]+=y-old[1];});});
}
function addDeformerDialog(){const selected=layer();modal('Новый деформер',`<form id="deformer-form"><div class="field"><label for="deformer-name">Название</label><input id="deformer-name" value="${selected?esc(selected.name)+' · движение':'Общий деформер'}" maxlength="120" required></div><div class="field"><label for="deformer-type">Тип</label><select id="deformer-type"><option value="warp">Сетка — изгиб и объём</option><option value="rotation">Вращение — наклон и поворот</option></select></div><div class="field"><label for="deformer-grid">Деления сетки (X × Y)</label><select id="deformer-grid"><option value="2,2">2 × 2</option><option value="2,3">2 × 3</option><option value="3,2">3 × 2</option><option value="3,3">3 × 3</option></select></div><p>Выберите детали с общим родителем. Новый деформер будет охватывать их в базовой форме.</p><div class="attach-list">${allNodes().map(n=>`<label class="check"><input type="checkbox" data-attach="${esc(n.id)}" ${n===selected?'checked':''}>${esc(n.name)}${n.type?' · деформер':''}</label>`).join('')}</div><div class="dialog-actions"><button class="primary">Создать деформер</button></div></form>`);$('#deformer-form').onsubmit=safely(e=>{e.preventDefault();if(S.project.deformers.length>=100)throw Error('Не более 100 деформеров');const nodes=$$('[data-attach]:checked').map(b=>allNodes().find(n=>n.id===b.dataset.attach)),parents=new Set(nodes.map(n=>n.parent||null));if(parents.size>1)throw Error('Выберите детали с одинаковым родителем');const points=nodes.flatMap(n=>n.vertices.map(v=>Rig.bindPoint(n,v))),xs=points.map(v=>v[0]),ys=points.map(v=>v[1]);const bounds=points.length?[Math.min(...xs)-20,Math.min(...ys)-20,Math.max(...xs)-Math.min(...xs)+40,Math.max(...ys)-Math.min(...ys)+40]:[0,0,S.project.width,S.project.height];const d=Rig.deformer($('#deformer-type').value,$('#deformer-name').value.trim()||'Деформер',bounds,nodes[0]?.parent||null,...$('#deformer-grid').value.split(',').map(Number));change(()=>{S.project.parameters.forEach(q=>q.value=q.default);S.project.deformers.push(d);nodes.forEach(n=>n.parent=d.id);S.layer=d.id;S.tool='mesh';S.vertex=0;S.keyMode=false;});closeModal();});}
function nodeTriangles(n){if(!n.type)return n.triangles;if(n.type==='rotation')return [[0,1]];const ts=[],x=n.divisions_x??n.divisions,y=n.divisions_y??n.divisions;for(let r=0;r<y;r++)for(let c=0;c<x;c++){const a=r*(x+1)+c;ts.push([a,a+1,a+x+2,a+x+1]);}return ts;}
function trackTimes(){return [...new Set(Object.values(S.project.tracks).flat().map(k=>k.time))].sort((a,b)=>a-b);}
function recordKey(all=false){if(S.physicsPreview&&S.project.physics?.some(g=>g.enabled!==false&&(all||S.param===g.output))){toast('Отключите физику для записи ключей её выходного канала.',true);return;}change(()=>{const t=Math.min(S.project.duration,Math.round(S.time*S.project.fps)/S.project.fps);for(const q of S.project.parameters.filter(q=>all||q.id===S.param)){const keys=S.project.tracks[q.id]??=[];const old=keys.find(k=>Math.abs(k.time-t)<1e-6);if(old)old.value=q.value;else keys.push({time:t,value:q.value,interpolation:'linear'});keys.sort((a,b)=>a.time-b.time);}S.time=t;});}
function animationHTML(){const p=parameter();return `<section class="inspector-section"><button id="bone-settings" class="wide primary" style="margin-top:10px">Кости и упругость · ${Flex.collect(S.project).length}</button><button id="physics-settings" class="wide" style="margin:10px 0">Настроить физику · ${(S.project.physics||[]).length}</button><label class="check"><input id="physics-preview" type="checkbox" ${S.physicsPreview?'checked':''}> Предпросмотр с физикой</label><p class="hint">Каждый параметр имеет собственные ключи. Кнопка «Ключ параметра» записывает только выбранную дорожку.</p><button id="apply-timeline-pose" class="wide">Перенести позу таймлайна на холст</button><div class="field"><label for="track-select">Редактируемая дорожка</label><select id="track-select">${S.project.parameters.map(q=>`<option value="${esc(q.id)}" ${q.id===S.param?'selected':''}>${esc(q.name)} · ${(S.project.tracks[q.id]||[]).length} ключей</option>`).join('')}</select></div><div class="two-fields"><div class="field"><label for="exact-time">Время, с</label><input id="exact-time" type="number" min="0" max="${S.project.duration}" step="${1/S.project.fps}" value="${S.time.toFixed(3)}"></div><div class="field"><label for="fps">Кадров/с</label><input id="fps" type="number" min="1" max="120" value="${S.project.fps}"></div></div><button id="seek-time" class="wide" style="margin-bottom:12px">Перейти к указанному времени</button><label class="check"><input id="loop-motion" type="checkbox" ${S.project.loop?'checked':''}> Повторять анимацию</label><button id="record-pose" class="wide" style="margin-top:12px">Записать все параметры</button>${p?`<svg id="curve-preview" viewBox="0 0 260 100" role="img" aria-label="Кривая выбранного параметра"><path class="curve-grid" d="M0 50H260M0 99H260M1 0V100"/><path class="curve-path" d="${Array.from({length:101},(_,i)=>{const value=Rig.sample(S.project.tracks[p.id],i/100*S.project.duration,p.default);return (i?'L':'M')+(i*2.6).toFixed(2)+' '+(90-(value-p.min)/(p.max-p.min)*80).toFixed(2);}).join(' ')}"/></svg><div id="track-keys">${(S.project.tracks[p.id]||[]).map((k,i)=>`<div class="track-key"><button data-seek-key="${i}" aria-label="Перейти к ключу ${k.time.toFixed(3)} секунд">◆</button><input aria-label="Время ключа ${i+1}" data-key-time="${i}" type="number" step="0.001" min="0" max="${S.project.duration}" value="${+k.time.toFixed(4)}"><input aria-label="Значение ключа ${i+1}" data-key-value="${i}" type="number" step="0.01" min="${p.min}" max="${p.max}" value="${k.value}"><select aria-label="Переход после ключа ${i+1}" data-key-easing="${i}">${[['linear','Линейно'],['smooth','Плавно'],['step','Ступень']].map(([v,n])=>`<option value="${v}" ${k.interpolation===v?'selected':''}>${n}</option>`).join('')}</select><button data-delete-key="${i}" aria-label="Удалить ключ ${i+1}">×</button></div>`).join('')||'<p class="hint">На этой дорожке пока нет ключей.</p>'}</div>`:''}</section>`;}
function bindAnimation(){if(S.tab!=='animation')return;$('#apply-timeline-pose').onclick=()=>{
  const values=LivePreview.animatedValues(S.project,S.time);
  stop();change(()=>{S.keyMode=false;S.comboMode=false;for(const q of S.project.parameters)q.value=values[q.id];});
};$('#bone-settings').onclick=bonesDialog;$('#physics-settings').onclick=physicsDialog;$('#physics-preview').onchange=e=>{S.physicsPreview=e.target.checked;PerformanceRig.clearPhysics();setTime(S.time);};$('#track-select').onchange=e=>{S.param=e.target.value;renderInspector();renderTimeline();};$('#exact-time').onchange=safely(e=>{const t=+e.target.value;if(!Number.isFinite(t)||t<0||t>S.project.duration)throw Error('Время вне анимации');stop();setTime(t);renderInspector();});$('#seek-time').onclick=()=>$('#exact-time').onchange({target:$('#exact-time')});$('#fps').onchange=safely(e=>{const n=+e.target.value;if(!Number.isInteger(n)||n<1||n>120)throw Error('Частота: 1–120 кадров/с');change(()=>S.project.fps=n);});$('#loop-motion').onchange=e=>change(()=>S.project.loop=e.target.checked);$('#record-pose').onclick=()=>recordKey(true);const keys=S.project.tracks[S.param]||[],q=parameter();$$('[data-seek-key]').forEach(b=>b.onclick=()=>{stop();setTime(keys[+b.dataset.seekKey].time);renderInspector();});$$('[data-key-time]').forEach(input=>input.onchange=safely(()=>{const i=+input.dataset.keyTime,t=+input.value;if(!Number.isFinite(t)||t<0||t>S.project.duration||keys.some((k,j)=>j!==i&&Math.abs(k.time-t)<1e-6))throw Error('Время вне анимации или уже занято другим ключом');change(()=>{keys[i].time=t;keys.sort((a,b)=>a.time-b.time);});}));$$('[data-key-value]').forEach(input=>input.onchange=safely(()=>{const n=+input.value;if(!Number.isFinite(n)||n<q.min||n>q.max)throw Error('Значение вне диапазона');change(()=>keys[+input.dataset.keyValue].value=n);}));$$('[data-key-easing]').forEach(input=>input.onchange=()=>change(()=>keys[+input.dataset.keyEasing].interpolation=input.value));$$('[data-delete-key]').forEach(b=>b.onclick=()=>change(()=>keys.splice(+b.dataset.deleteKey,1)));}

// A private draft drives the player inside the dialog. Only Apply creates an undo step.
function physicsDialog(){
  const p=S.project,draft=clone(p.physics||[]),params=p.parameters;
  const labels=new Map(params.map(q=>[q.id,q.name]));
  const names=g=>g.inputs||[{id:g.input,weight:1}];
  const rigOutputs=new Set(Flex.collect(p).flatMap(({d})=>d.outputs));
  const rigAxes=Flex.collect(p).flatMap(({d})=>d.axes);
  const bands=new Map();
  for(const l of p.layers)for(const [i,link] of (l.strand?.links||[]).entries()){
    if(!bands.has(link.id))bands.set(link.id,{i,links:l.strand.links});
  }
  let index=0,clock=S.time,clipTime=clock,frame=0,last=0,sim,preview=p,dirtyDraft=false,timer;
  const clip=p.active_clip||'Текущее движение';
  modal('Физика движения',`<div class="sim-panel">
    <div class="sim-grid">
      <div class="sim-monitor"><canvas id="sim-view" width="600" height="720" aria-label="Движение с настройками"></canvas>
        <div class="inline"><button id="sim-run">▶ Пуск</button><label class="check"><input type="checkbox" id="sim-on" checked>Физика</label><output id="sim-time"></output></div>
        <input aria-label="Позиция в движении" id="sim-seek" type="range" min="0" max="${p.duration}" step="any" value="${clock}">
        <label class="check"><input type="checkbox" id="sim-test">Пробный импульс</label>
        <div class="hint" id="sim-clip">${esc(clip)}</div>
        <div class="inline"><span>Отклик</span><output id="sim-value"></output></div>
        <svg id="sim-curve" viewBox="0 0 300 62" role="img" aria-label="Значение выхода на протяжении клипа"></svg>
      </div>
      <div class="sim-right">
        <div class="sim-select"><select id="sim-group" aria-label="Деталь"></select><button id="sim-add">+ Группа</button></div>
        <div id="sim-form"></div><div id="sim-error" role="alert"></div>
      </div>
    </div>
    <div class="sim-actions"><span class="hint" id="sim-status"></span><button id="sim-cancel">Отмена</button><button class="primary" id="sim-apply">Применить</button></div>
  </div>`);
  const dialog=$('#dialog'),root=$('.sim-panel'),view=$('#sim-view'),ctx=view.getContext('2d');
  const error=m=>$('#sim-error').textContent=m;
  const group=()=>draft[index];
  const options=(list,id)=>list.map(q=>`<option value="${esc(q.id)}" ${id===q.id?'selected':''}>${esc(q.name)}</option>`).join('');
  const updateStatus=()=>$('#sim-status').textContent=draft.length+' / 128 групп'+(dirtyDraft?'  ·  есть изменения':'');
  function fillGroups(){
    $('#sim-group').innerHTML=draft.map((g,i)=>`<option value="${i}" ${i===index?'selected':''}>${g.enabled===false?'○ ':''}${esc(g.name)}</option>`).join('');
    $('#sim-group').disabled=!draft.length;
    $('#sim-add').disabled=draft.length>=128;updateStatus();
  }
  const testing=()=>$('#sim-test').checked;
  const pose=t=>Object.fromEntries(params.map(q=>[q.id,Rig.sample(preview.tracks[q.id],t,testing()?q.default:q.value)]));
  function redraw(){
    if(!dialog.open||!root.isConnected)return;
    const values=pose(clock);
    if($('#sim-on').checked&&sim)sim.apply(values,clock);
    const q={...p,parameters:params.map(k=>({...k,value:values[k.id]}))};
    const ev=Rig.evaluator(q);
    const s=Math.min(view.width/p.width,view.height/p.height);
    const scaled={...q,width:Math.floor(p.width*s),height:Math.floor(p.height*s)};
    const pic=renderer.render(scaled,S.images,l=>ev(l).map(([x,y])=>[x*s,y*s]),StageLight.frame(q,S.images));
    const dx=(view.width-pic.width)/2,dy=(view.height-pic.height)/2;
    ctx.clearRect(0,0,view.width,view.height);ctx.drawImage(pic,dx,dy);
    const g=group(),b=bands.get(g?.output);
    if(b){
      const layer=p.layers.find(l=>l.strand?.links===b.links),points=ev(layer);
      const {start,stride,columns}=layer.strand;
      const at=i=>points[(start+i*stride)*columns+(columns>>1)];
      const line=(i,j,color,width)=>{
        ctx.beginPath();for(let n=i;n<=j;n++){const [x,y]=at(n);ctx[n===i?'moveTo':'lineTo'](dx+x*s,dy+y*s)}
        ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.stroke();
      };
      line(0,b.links.length,'#ffa672b0',3);line(b.i,b.i+1,'#391323',12);line(b.i,b.i+1,'#ffdc91',6);
    }
    $('#sim-time').textContent=clock.toFixed(2)+' с';
    $('#sim-seek').value=clock;
    $('#sim-value').textContent=g?values[g.output].toFixed(3):'';
    const mark=$('#sim-mark');if(mark)mark.setAttribute('transform','translate('+(300*clock/preview.duration)+' 0)');
  }
  function calculate(){
    if(!dialog.open||!root.isConnected)return;
    const g=group(),q=params.find(k=>k.id===g?.output);
    const test=$('#sim-test');
    test.disabled=!g;
    if(!g&&test.checked){test.checked=false;clock=clipTime}
    preview={...p,physics:draft};
    if(test.checked){
      const source=names(g).reduce((a,b)=>Math.abs(b.weight)>Math.abs(a.weight)?b:a);
      const driver=params.find(v=>v.id===source.id);
      const {min,max,default:rest}=driver;
      const main=max-rest>=rest-min?max:min,reverse=main===max?min:max;
      const curve=[[0,rest],[.32,rest],[.53,main],[.74,reverse],[.98,rest],[2.8,rest]];
      preview.tracks={[source.id]:curve.map(([time,value])=>({time,value,interpolation:'smooth'}))};
      preview.duration=2.8;
      $('#sim-clip').textContent='Импульс · '+driver.name;
    }else $('#sim-clip').textContent=clip;
    $('#sim-seek').max=preview.duration;
    sim=new PhysicsPreview(preview);
    const points=[];
    if(q)for(let i=0;i<=150;i++){
      const t=preview.duration*i/150,v=sim.apply(pose(t),t)[q.id];
      points.push((i*2)+','+(58-54*(v-q.min)/(q.max-q.min)).toFixed(2));
    }
    $('#sim-curve').innerHTML=`<path d="M0 31H300" stroke="#694453"/><polyline fill="none" stroke="#ffc47d" stroke-width="1.8" points="${points.join(' ')}"/><path id="sim-mark" d="M0 0V62" stroke="#8bdcc6" stroke-width="2"/>`;
    redraw();
  }
  function changed(){
    dirtyDraft=true;updateStatus();clearTimeout(timer);timer=setTimeout(calculate,85);
  }
  function tick(now){
    if(!dialog.open||!root.isConnected)return;
    if(last)clock=(clock+(now-last)/1000)%preview.duration;
    last=now;redraw();frame=requestAnimationFrame(tick);
  }
  function pause(){cancelAnimationFrame(frame);frame=0;last=0;$('#sim-run').textContent='▶ Пуск'}
  $('#sim-run').onclick=()=>{if(frame)return pause();$('#sim-run').textContent='Ⅱ Пауза';frame=requestAnimationFrame(tick)};
  $('#sim-on').onchange=redraw;
  $('#sim-test').onchange=()=>{
    pause();
    if(testing()){clipTime=clock;clock=0}else clock=clipTime;
    calculate();
    if(testing())$('#sim-run').click();
  };
  $('#sim-seek').oninput=e=>{pause();clock=+e.target.value;redraw()};
  dialog.addEventListener('close',()=>{cancelAnimationFrame(frame);clearTimeout(timer);LivePreview.request()},{once:true});
  const valid=()=>!$('input:invalid, select:invalid',root)||$('input:invalid, select:invalid',root).reportValidity();
  function form(){
    error('');fillGroups();
    const g=group(),host=$('#sim-form');
    if(!g){host.innerHTML='<p>Добавьте группу и выберите параметр с готовыми ключевыми формами.</p>';calculate();return}
    const band=bands.get(g.output),outs=new Set(draft.map(a=>a.output));
    const channels=params.filter(q=>!outs.has(q.id));
    const incoming=new Set([...rigAxes,...draft.flatMap(a=>[a.input,...names(a).map(k=>k.id)])]);
    const free=params.filter(q=>q.id===g.output||(!outs.has(q.id)&&!incoming.has(q.id)));
    const downstream=draft.some(a=>a.parent_output===g.output);
    const locked=band||downstream||g.angular_particle||rigOutputs.has(g.output);
    const parent=draft.slice(0,index).filter(a=>a.response).map(a=>({id:a.output,name:a.name}));
    const slider=(k,title,min,max,step,d)=>`<label class="sim-slider"><span>${title}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${g[k]??d}" data-sim="${k}"><output>${(g[k]??d).toFixed(2)}</output></label>`;
    const strip=band?`<div class="sim-chain" aria-label="Звенья от корня к кончику">${band.links.map((v,i)=>`<button data-bone="${i}" ${outs.has(v.id)?'':'disabled'} aria-pressed="${i===band.i}" title="${esc(labels.get(v.id))}">${i+1}</button>`).join('')}</div>`:'';
    host.innerHTML=strip+`<div class="inline sim-head">
      <label class="check"><input id="sim-enabled" type="checkbox" ${g.enabled===false?'':'checked'}>Включена</label>
      <button id="sim-remove" class="quiet" ${locked?'disabled':''} title="${locked?'Для связанной группы доступно отключение':'Удалить группу'}">Удалить</button></div>
      <div class="two-fields"><label class="field">Название<input id="physics-name" value="${esc(g.name)}" maxlength="120" required></label>
      <label class="field">Выход<select id="physics-output" ${locked?'disabled':''}>${options(free,g.output)}</select></label></div>`;
    if(g.angular_particle){
      host.insertAdjacentHTML('beforeend',`<p>Угловая частица · вход ${esc(labels.get(g.input))}. Сохранены исходные коэффициенты импортированной физики.</p>`);
    }else{
      host.insertAdjacentHTML('beforeend',`<div class="two-fields">
        <label class="field">Отклик<select id="sim-response" ${rigOutputs.has(g.output)?'disabled':''}>${!g.response?'<option value="">Классический</option>':''}<option value="follow" ${g.response==='follow'?'selected':''}>Следование</option><option value="inertia" ${g.response==='inertia'?'selected':''}>Инерция</option></select></label>
        <label class="field">Предыдущая пружина<select id="sim-parent"><option value="">Нет</option>${options(parent,g.parent_output)}</select></label>
        </div><div class="sim-tuning">
        ${slider('frequency','Частота, Гц',.1,10,.01,2)}
        ${slider('damping','Затухание',.05,2,.01,.5)}
        ${slider('strength','Сила',-2,2,.01,1)}
        ${slider('limit','Предел',.01,1,.01,1)}
        ${g.parent_output?slider('coupling','Связь',0,1,.01,.8):''}</div>
        <div class="inline sim-sub"><strong>Входы и веса</strong><button id="sim-more" ${names(g).length>=8||channels.length<=names(g).length?'disabled':''}>+ Вход</button></div>
        <div class="sim-inputs">${names(g).map((ch,i)=>`<div class="sim-channel"><select data-channel="${i}" aria-label="Вход ${i+1}">${options(channels,ch.id)}</select>
        <input data-weight="${i}" aria-label="Вес ${i+1}" type="number" step="any" min="-1" max="1" value="${ch.weight}" required>
        <button data-unlink="${i}" aria-label="Удалить вход ${i+1}" ${names(g).length===1?'disabled':''}>×</button></div>`).join('')}</div>`);
      for(const el of $$('[data-sim]',host))el.oninput=()=>{
        g[el.dataset.sim]=+el.value;el.nextElementSibling.textContent=(+el.value).toFixed(2);changed();
      };
      $('#sim-response').onchange=e=>{g.response=e.target.value;if(!g.response)delete g.response;changed();form()};
      $('#sim-parent').onchange=e=>{
        if(e.target.value){g.parent_output=e.target.value;g.coupling??=.8;g.response??='follow'}
        else{delete g.parent_output;delete g.coupling}
        changed();form()
      };
      const useInputs=()=>g.inputs??=[{id:g.input,weight:1}];
      for(const el of $$('[data-weight]',host))el.oninput=()=>{if(el.validity.valid){useInputs()[+el.dataset.weight].weight=+el.value;changed()}};
      for(const el of $$('[data-channel]',host))el.onchange=()=>{
        const a=useInputs(),i=+el.dataset.channel;
        if(a.some((ch,j)=>j!==i&&ch.id===el.value)){el.value=a[i].id;return error('Этот вход уже выбран.')}
        a[i].id=el.value;g.input=a[0].id;changed();error('')
      };
      for(const el of $$('[data-unlink]',host))el.onclick=()=>{
        useInputs().splice(+el.dataset.unlink,1);g.input=g.inputs[0].id;changed();form()
      };
      $('#sim-more').onclick=()=>{
        const q=channels.find(q=>!names(g).some(ch=>ch.id===q.id));
        if(q){useInputs().push({id:q.id,weight:.25});changed();form()}
      };
    }
    for(const button of $$('[data-bone]',host))button.onclick=()=>{
      if(!valid())return;
      index=draft.findIndex(a=>a.output===band.links[+button.dataset.bone].id);form()
    };
    $('#physics-output').onchange=e=>{g.output=e.target.value;changed();form()};
    $('#physics-name').oninput=e=>{if(e.target.value.trim()){g.name=e.target.value.trim();changed();fillGroups()}};
    $('#sim-enabled').onchange=e=>{g.enabled=e.target.checked;changed();fillGroups()};
    $('#sim-remove').onclick=()=>{draft.splice(index,1);index=Math.max(0,index-1);changed();form()};
    calculate()
  }
  $('#sim-group').onchange=e=>{if(valid()){index=+e.target.value;form()}else e.target.value=index};
  $('#sim-add').onclick=()=>{
    if(!valid())return;
    const occupied=new Set(draft.map(g=>g.output)),sources=new Set([...rigAxes,...draft.flatMap(g=>names(g).map(v=>v.id))]);
    const input=params.find(q=>!occupied.has(q.id));
    const output=params.find(q=>!occupied.has(q.id)&&!sources.has(q.id)&&q!==input);
    if(!output)return error('Нужны два разных свободных параметра. Сначала добавьте форму качания.');
    index=draft.length;
    draft.push({name:'Новая группа',id:crypto.randomUUID(),input:input.id,output:output.id,frequency:2,damping:.55,strength:.6,enabled:true,response:'inertia',limit:1});
    changed();form();
  };
  $('#sim-cancel').onclick=closeModal;
  $('#sim-apply').onclick=safely(()=>{
    if(!valid())return;
    if(dirtyDraft){
      if(S.project!==p)return error('Сменился проект. Откройте настройки заново.');
      change(()=>{p.physics=draft;p.feature_version=7;S.physicsPreview=true});
      PerformanceRig.clearPhysics();setTime(testing()?clipTime:clock);
    }
    closeModal();
  });
  form();
}

function activeCombination(){const l=layer();return l?.combinations?.find(c=>c.parameters[0]===S.param&&c.parameters[1]===S.comboSecond);}
function ensureCombinationKey(){const l=layer(),c=activeCombination(),values=c.parameters.map(id=>S.project.parameters.find(q=>q.id===id).value);let key=c.keys.find(k=>k.values.every((v,i)=>Math.abs(v-values[i])<1e-6));if(!key){if(c.keys.length>=100)throw Error('Достигнут предел в 100 поз на сочетание.');const delta=Rig.combinationDelta(l,S.project.parameters,c);key={values,delta};c.keys.push(key);}return key;}
function combinationDialog(){const l=layer();if(!l)return;modal('Сочетание двух параметров',`<p>Исправляйте диагональные повороты, сочетание улыбки и открытия рта или моргание при повороте. Поправка дополняет обычные ключевые формы и плавно смешивается между значениями.</p><form id="combo-form">${[0,1].map(axis=>`<div class="two-fields"><div class="field"><label for="combo-param-${axis}">Параметр ${axis+1}</label><select id="combo-param-${axis}">${S.project.parameters.map((q,i)=>`<option value="${esc(q.id)}" ${axis===0?q.id===S.param?'selected':'':i===1?'selected':''}>${esc(q.name)}</option>`).join('')}</select></div><div class="field"><label for="combo-value-${axis}">Значение</label><input id="combo-value-${axis}" type="number" step="any" value="30" required></div></div>`).join('')}<div class="dialog-actions"><button class="primary">Править сочетание</button></div></form><p class="hint">Без заданной поправки узел сочетания равен нулю. Созданные сочетания: ${(l.combinations||[]).map(c=>c.parameters.join(' × ')).join(', ')||'нет'}.</p>`);for(const i of [0,1]){$('#combo-param-'+i).onchange=()=>{const q=S.project.parameters.find(q=>q.id===$('#combo-param-'+i).value);$('#combo-value-'+i).value=q.max;};$('#combo-param-'+i).onchange();}$('#combo-form').onsubmit=safely(e=>{e.preventDefault();const ids=[0,1].map(i=>$('#combo-param-'+i).value),values=[0,1].map(i=>+$('#combo-value-'+i).value);if(ids[0]===ids[1])throw Error('Выберите два разных параметра');ids.forEach((id,i)=>{const q=S.project.parameters.find(q=>q.id===id);if(!Number.isFinite(values[i])||values[i]<q.min||values[i]>q.max)throw Error('Значение вне диапазона '+q.name);});const old=(l.combinations||[]).find(c=>c.parameters.every(id=>ids.includes(id)));if(!old&&(l.combinations||[]).length>=10)throw Error('Не более 10 сочетаний на объект');change(()=>{l.combinations??=[];const combo=old||{parameters:ids,keys:[]};if(!old)l.combinations.push(combo);S.project.parameters.forEach(q=>q.value=ids.includes(q.id)?values[ids.indexOf(q.id)]:q.default);S.param=combo.parameters[0];S.comboSecond=combo.parameters[1];S.comboMode=true;S.keyMode=true;ensureCombinationKey();S.tool='mesh';});closeModal();});}

function opacityEditorHTML(l,p){
  if(S.tab!=='model'||!l||l.type||!p)return '';
  const keys=[...(l.opacity_keys?.[p.id]||[])].sort((a,b)=>a.value-b.value);
  return `<section class="inspector-section"><h3>Видимость по параметру</h3><p class="hint">${esc(p.name)} = ${Number(p.value.toFixed(2))}. Задайте видимость и сохраните ключ. Она умножается на общую непрозрачность слоя.</p><div class="field"><label for="key-opacity">Видимость, %</label><input id="key-opacity" type="number" min="0" max="100" step="1" value="${Math.round(Rig.opacityFactor(l,p)*100)}"></div><button id="save-opacity-key" class="wide">Сохранить ключ видимости</button><div class="key-buttons">${keys.map(k=>`<button data-opacity-key="${k.value}">${k.value} · ${Math.round(k.opacity*100)}%</button>`).join('')}</div>${keys.some(k=>Math.abs(k.value-p.value)<1e-6)?'<button id="delete-opacity-key" class="quiet wide">Удалить ключ видимости</button>':''}</section>`;
}
function bindOpacityEditor(l,p){
  if(!$('#save-opacity-key'))return;
  $('#save-opacity-key').onclick=safely(()=>{const value=+$('#key-opacity').value;if(!Number.isFinite(value)||value<0||value>100)throw Error('Видимость: от 0 до 100%');change(()=>{l.opacity_keys??={};l.opacity_keys[p.id]??=[];let key=l.opacity_keys[p.id].find(k=>Math.abs(k.value-p.value)<1e-6);if(!key){if(l.opacity_keys[p.id].length>=30)throw Error('Не более 30 ключей видимости');key={value:p.value};l.opacity_keys[p.id].push(key);}key.opacity=value/100;});});
  $$('[data-opacity-key]').forEach(b=>b.onclick=()=>change(()=>{p.value=+b.dataset.opacityKey;S.keyMode=false;S.comboMode=false;}));
  if($('#delete-opacity-key'))$('#delete-opacity-key').onclick=()=>change(()=>l.opacity_keys[p.id]=l.opacity_keys[p.id].filter(k=>Math.abs(k.value-p.value)>1e-6));
}
