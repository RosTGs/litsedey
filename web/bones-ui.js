'use strict';
// A draft, its simulation and its camera are private to the modal.
function bonesDialog(){
  const p=S.project,w=clone(p),A=Armature,revision=S.revision;
  w.deformers??=[];w.physics??=[];
  const nodes=[...w.deformers,...w.layers],selected=layer();
  const candidates=nodes.filter(n=>n.type!=='rotation'&&!n.mask_only);
  const own=Flex.collect(w).find(e=>e.node.id===selected?.id||e.node.id===selected?.parent);
  let current=own||Flex.collect(w)[0],index=0,dirtyDraft=false,cursor=S.time,sim,timer,raf=0,prev;
  let mode='clip',clip=w,playing=false,drag=null,coords,pose,anchors=[],aimPoint,axis=0,editing=false;
  const opts=(pairs,value)=>pairs.map(([k,title])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(title)}</option>`).join('');
  const choose=(el,fn)=>{el.onchange=e=>fn(e.target.value)};
  const dt=()=>current.d,soft=()=>dt().kind==='soft',n=()=>A.count(dt());
  const members=()=>A.groups(w,dt()),row=()=>members()[index*(soft()?2:1)+axis];
  const info={
    spring:'Соседние звенья передают задержку. Цепь возвращается в исходную форму при остановке.',
    pendulum:'Длина звена и направление тяжести меняют скорость возврата.',
    wave:'Волна идёт вдоль цепи. Смените знак задержки, чтобы развернуть направление.',
    fk:'Входные параметры задают углы. У обычной цепи поворот сустава увлекает все следующие кости.',
    ik:'Потяните золотую цель. Досягаемость ограничена длиной цепи и допустимым углом каждой кости.',
    elastic:'Каждый уровень имеет пружины X и Y. На границе овала смещение затухает до нуля.'
  };
  modal('Кости и упругость',`<div class="bone-panel">
    <section class="bone-see">
      <div class="bone-flex"><select id="bone-source" aria-label="Движение"><option value="clip">Текущий клип</option><option value="test">Импульс и остановка</option><option value="hold">Поворот и удержание</option></select><button id="bone-fit" aria-pressed="true">Крупно</button></div>
      <canvas width="840" height="900" id="bone-view" aria-label="Схема суставов и область действия"></canvas>
      <div class="bone-flex"><button id="bone-run">▶ Пуск</button><input id="bone-seek" aria-label="Время" type="range" min="0" max="${w.duration}" step="any"><output id="bone-time"></output></div>
      <div class="bone-flex bone-view-tools"><label class="check"><input type="checkbox" id="bone-sim" checked>Физика</label><label class="check"><input type="checkbox" id="bone-overlay" checked>Схема</label><button id="bone-edit">Опоры</button></div>
      <div id="bone-caption" class="hint"></div>
    </section>
    <section class="bone-controls">
      <div class="bone-flex"><select id="bone-rig" aria-label="Привязка"></select><button id="bone-new">+ Привязка</button></div>
      <div id="bone-create" hidden>
        <label>Слой или сеточный деформер<select id="bone-node">${opts(candidates.map(a=>[a.id,(a.type?'Сетка · ':'Слой · ')+a.name]),selected?.id)}</select></label>
        <div class="bone-cols"><label>Тип<select id="bone-kind">${opts(Object.entries(A.presets).map(([k,a])=>[k,a[0]]),'hair')}</select></label><label>Число звеньев или уровней<input id="bone-count" type="number" min="2" max="24" value="5"></label></div>
        <label>Имя<input type="text" maxlength="80" id="bone-name" placeholder="По названию детали"></label>
        <div class="hint">Для совместного движения света, теней и контура выберите их общий деформер. После создания расставьте опоры на рисунке.</div>
        <div class="bone-flex"><button id="bone-build" class="primary">Создать</button><button id="bone-back">Свернуть</button></div>
      </div>
      <div id="bone-form"></div>
    </section>
    <footer class="bone-footer"><span id="bone-status"></span><button id="bone-cancel">Отмена</button><button class="primary" id="bone-save">Применить</button></footer>
  </div>`);
  const panel=$('.bone-panel'),cv=$('#bone-view'),g=cv.getContext('2d'),host=$('#bone-form');
  let fit=true,lockedCamera=null;
  const live=()=>panel.isConnected&&$('#dialog').open;
  const status=(error='')=>{const el=$('#bone-status');el.textContent=error||(dirtyDraft?'Есть изменения · ':'')+w.physics.length+' / 128 групп · '+w.parameters.length+' / 192 параметров';el.classList.toggle('bone-error',!!error)};
  function selectList(){
    const list=Flex.collect(w);
    $('#bone-rig').innerHTML=opts(list.map(({d})=>[d.id,d.name]),current?.d.id);
    $('#bone-rig').disabled=!list.length;status();
  }
  function calculate(){
    if(!live())return;
    clearTimeout(timer);
    clip=w;
    if(mode!=='clip'&&current){
      const ids=new Set(members().flatMap(g=>(g.inputs||[{id:g.input}]).map(ch=>ch.id)));
      if(dt().mode==='ik')dt().axes.forEach(k=>ids.add(k));
      const tracks={};
      const channels=w.parameters.filter(q=>ids.has(q.id));
      for(const q of channels){
        const scale=q.id===dt().axes[0]?1:q.id===dt().axes[1]?.86:.35;
        const sign=q.id.endsWith('Z')?-1:1;
        const a=mode==='hold'?[[0,0],[.24,0],[.54,1],[2,1],[2.35,0],[3.6,0]]:[[0,0],[.25,0],[.52,1],[.73,-1],[.97,0],[3.6,0]];
        tracks[q.id]=a.map(([time,r])=>{const u=r*sign*scale;return {time,value:q.default+u*(u>=0?q.max-q.default:q.default-q.min),interpolation:'smooth'}});
      }
      clip={...w,tracks,duration:3.6};
    }
    cursor=Math.max(0,Math.min(cursor,clip.duration));
    $('#bone-seek').max=clip.duration;
    sim=new PhysicsPreview(clip);redraw();
  }
  function changed(rebuild=true){
    dirtyDraft=true;status();clearTimeout(timer);
    if(rebuild)timer=setTimeout(calculate,75);
    else redraw();
  }
  function stopDemo(){
    cancelAnimationFrame(raf);playing=false;prev=null;$('#bone-run').textContent='▶ Пуск';
  }
  function playDemo(){
    if(playing){stopDemo();return}
    if(editing)toggleEdit(false);
    playing=true;$('#bone-run').textContent='Ⅱ Пауза';
    const run=now=>{
      if(!live()||!playing)return;
      if(prev!==null&&prev!==undefined)cursor=(cursor+(now-prev)/1000)%clip.duration;
      prev=now;redraw();raf=requestAnimationFrame(run);
    };
    raf=requestAnimationFrame(run);
  }
  function toggleEdit(on){
    editing=on;lockedCamera=null;
    if(on){stopDemo();$('#bone-overlay').checked=true}
    $('#bone-edit').setAttribute('aria-pressed',String(on));
    $('#bone-edit').textContent=on?'Готово':'Опоры';redraw();
  }
  function sceneValues(){
    const v=Object.fromEntries(w.parameters.map(q=>[q.id,editing?q.default:Rig.sample(clip.tracks[q.id],cursor,mode==='clip'?q.value:q.default)]));
    if(!editing&&$('#bone-sim').checked&&sim)sim.apply(v,cursor);
    return v;
  }
  function redraw(){
    if(!live())return;
    const values=sceneValues();
    pose={...w,parameters:w.parameters.map(q=>({...q,value:values[q.id]}))};
    const ev=Rig.evaluator(pose);
    let mid=[w.width/2,w.height/2],scale=Math.min(810/w.width,866/w.height);
    if(current&&fit){
      const {node,d}=current;
      let points=soft()?[[-1,-1],[1,1]].map(([a,b])=>[d.center[0]+a*d.radii[0],d.center[1]+b*d.radii[1]]):Flex.path(node,d);
      const neutral={...pose,parameters:w.parameters.map(q=>({...q,value:q.default}))};
      points=points.map(v=>Rig.toWorld(node,v,neutral));
      let [x,y,a,b]=A.bounds({vertices:points});
      mid=[x+.5*a,y+.5*b];scale=Math.min(535/a,600/b,8);
    }
    if(editing&&fit){
      lockedCamera??={mid,scale};
      ({mid,scale}=lockedCamera);
    }
    const project=([x,y])=>[420+(x-mid[0])*scale,450+(y-mid[1])*scale];
    coords=([x,y])=>[mid[0]+(x-420)/scale,mid[1]+(y-450)/scale];
    const c=renderer.render({...pose,width:840,height:900},S.images,l=>ev(l).map(project),StageLight.frame(pose,S.images));
    g.clearRect(0,0,840,900);g.drawImage(c,0,0);
    $('#bone-time').textContent=cursor.toFixed(2)+' с';$('#bone-seek').value=cursor;
    anchors=[];aimPoint=null;
    if(!current)return;
    const {d,node}=current;
    const local=pt=>project(Rig.toWorld(node,pt,pose));
    const qval=k=>{const q=w.parameters.find(q=>q.id===k),delta=values[k]-q.default;return delta/Math.max(1e-8,delta>=0?q.max-q.default:q.default-q.min)};
    const dot=([x,y],size,fill)=>{g.beginPath();g.arc(x,y,size,0,Math.PI*2);g.fillStyle=fill;g.fill();g.lineWidth=3;g.strokeStyle='#13222f';g.stroke()};
    const line=(a,b,color,width)=>{g.beginPath();g.moveTo(...a);g.lineTo(...b);g.lineCap='round';g.lineWidth=width;g.strokeStyle=color;g.stroke()};
    const txt=$('#bone-caption');
    const active=row();
    txt.textContent=editing?(soft()?'Тяните центр и две крайние точки овала.':'Перетащите любую точку в нейтральной позе.'):(soft()?'Уровень ':'Кость ')+(index+1)+' / '+n()+' · '+values[active.output].toFixed(3)+' · '+node.name;
    if(!$('#bone-overlay').checked)return;
    if(soft()){
      const a=d.rotation*Math.PI/180,u=Math.cos(a),v=Math.sin(a),[rx,ry]=d.radii;
      const pt=(x,y)=>local([d.center[0]+u*rx*x-v*ry*y,d.center[1]+v*rx*x+u*ry*y]);
      anchors=[pt(0,0),pt(1,0),pt(0,1)];
      const ring=(r,col)=>{
        g.beginPath();
        for(let i=0;i<=52;i++)g.lineTo(...pt(r*Math.cos(i*Math.PI/26),r*Math.sin(i*Math.PI/26)));
        g.closePath();g.lineWidth=4;g.strokeStyle=col;g.stroke();
      };
      ring(1,'#bcffde');g.fillStyle='#78dfba2a';g.fill();
      for(let j=0;j<n();j++){
        let y=2*(j+.5)/n()-1,x=Math.sqrt(1-y*y),color=j===index?'#ffcd72':'#b8b2f6d5';
        if(d.radial>.5)ring((j+.5)/n(),color);else line(pt(-x,y),pt(x,y),color,j===index?6:3);
        if(!editing){
          const offset=[values[d.outputs[2*j]],values[d.outputs[2*j+1]]];
          const origin=d.radial>.5?pt((j+.5)/n(),0):pt(0,y);
          const tip=origin.map((v,k)=>v+offset[k]*d.travel*scale);
          line(origin,tip,color,4);dot(tip,8,color);
        }
      }
      if(editing)anchors.forEach((v,j)=>dot(v,14,j?'#8af5d9':'#ffce80'));
    }else{
      const f=Flex.pose(node,d,new Map(Object.entries(values)));
      let points=f.dst.map(local);
      if(editing)points=f.pts.map(local);
      else if(d.kind==='strip'){
        const {columns,start,stride}=node.strand,vs=ev(node);
        points=points.map((_,j)=>project(vs[(start+stride*j)*columns+(columns>>1)]));
      }else if(node.type==='warp'){
        points=f.pts.map(pt=>{const localPoint=Rig.transform(node,pt,pose.parameters);
          let vs=localPoint;for(const a of Rig.chain(node,pose))vs=Rig.transform(a,vs,pose.parameters);return project(vs)});
      }
      anchors=points;
      for(let i=0;i<n();i++){
        const color=i===index?'#ffd27a':'#93f1d8';
        line(points[i],points[i+1],'#201c37d9',i===index?18:12);line(points[i],points[i+1],color,i===index?10:5);
      }
      points.forEach((a,i)=>dot(a,editing?14:i===index||i===index+1?10:7,i===0?'#fff':i===index||i===index+1?'#ffcb71':'#92ecd8'));
      if(d.mode==='ik'&&!editing){
        aimPoint=local(Flex.target(f,d,...d.axes.map(qval)));
        line(points.at(-1),aimPoint,'#ffd27a9b',3);
        dot(aimPoint,18,'#ffb25d');dot(aimPoint,8,'#fff5ce');
      }
    }
  }
  const slider=(key,label,value,lo,hi,step=.01)=>`<label class="bone-slider"><span>${label}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${value}" data-tune="${key}"><output>${Number(value).toFixed(step>=1?0:2)}</output></label>`;
  function form(update=true){
    selectList();
    if(!current){$('#bone-caption').textContent='';host.innerHTML='<p class="hint">Добавьте привязку к сетке. Можно начать с пряди, шнура или упругого участка одежды.</p>';calculate();return}
    const {d,node}=current,modeName=d.mode,r=members(),s=soft(),count=n(),stride=s?2:1,active=row();
    const available=A.inputs(w).map(q=>[q.id,q.name]);
    const modes=Object.entries(A.names).filter(([k])=>s?k==='elastic':k!=='elastic');
    const label=s?'Уровень':'Кость',isIK=d.mode==='ik';
    const settings=(keys,source=d)=>keys.map(([k,title,a,b,step])=>slider(k,title,source[k],a,b,step)).join('');
    const depth=s?'Глубина':'По длине';
    const fkSpan=modeName==='fk'?Math.abs(Flex.frame(node,d).maxima[index])*180/Math.PI:0;
    const blend=(key,title,lo,hi)=>`<div class="bone-range"><span>${title}</span>${[0,count-1].map((j,i)=>`<input type="number" step="any" min="${lo}" max="${hi}" data-end="${key}" data-index="${i}" aria-label="${title} · ${i?'край':'основа'}" value="${+r[j*stride][key].toFixed(3)}">`).join('')}</div>`;
    host.innerHTML=`<div class="bone-title"><span>${esc(node.name)}</span><button id="bone-unbind" class="quiet">Снять привязку</button></div>
      <div class="bone-flex"><select id="bone-solver" aria-label="Способ движения" ${s?'disabled':''}>${opts(modes,d.mode)}</select>
      <label class="check"><input id="bone-enabled" type="checkbox" ${r.some(g=>g.enabled!==false)?'checked':''}>Активна</label></div>
      <div class="hint">${info[d.mode]}</div>
      <div class="bone-box">
        ${settings([['gain','Сила всей системы',0,2]])}
        ${s?settings([['travel','Смещение, px',0,Math.min(512,Math.max(50,Math.round(Math.max(d.travel,Math.min(...d.radii)*.33)))),.5],['pressure','Сжатие и отдача',0,1],['radial','От центра к краю',0,1],['falloff','Спад к границе',1,4],['rotation','Ось глубины, °',-180,180,1]]):''}
        ${d.kind==='chain'?settings([['bend','Угол, °',1,75,.5],['pin','Закрепление',0,.8]]):''}
        ${modeName==='pendulum'?settings([['gravity','Тяжесть',0,5]]):''}
        ${modeName==='wave'?settings([['wave','Размах волны',0,1],['speed','Волна, Гц',0,6,.05],['delay','Задержка, циклы',-3,3],['phase','Сдвиг фазы',-1,1],['inertia','Примесь инерции',0,1]]):''}
        ${isIK?settings([['reach','Радиус',.01,2],['control','Влияние входа',0,1]])+slider('aim0','Цель X',d.aim[0],-1,1)+slider('aim1','Цель Y',d.aim[1],-1,1):''}
      </div>
      <div class="bone-title"><strong>${s?'Уровни от опоры к краю':'Кости от основания к концу'}</strong>
      ${s?`<div class="bone-flex">${['X','Y'].map((a,i)=>`<button data-ax="${i}" aria-pressed="${i===axis}">${a}</button>`).join('')}</div>`:''}</div>
      <div id="bone-segments">${Array.from({length:count},(_,i)=>`<button data-joint="${i}" aria-pressed="${index===i}">${i+1}</button>`).join('')}</div>
      <div class="bone-box">
        <div class="bone-flex"><strong>${label} ${index+1}${s?' · '+'XY'[axis]:''}</strong><label class="check"><input type="checkbox" id="bone-active" ${active.enabled===false?'':'checked'}>Включить</label></div>
        ${modeName==='fk'?slider('fk-bias','Сгиб, °',(d.bias?.[index]??0)*fkSpan,-fkSpan,fkSpan,.1)+
          '<div class="bone-flex"><select aria-label="Вход кости" id="bone-fk-input">'+opts([['','Выберите сигнал'],...available],active.inputs?.length===1?active.input:'')+'</select><button id="bone-link-one">Назначить кости</button></div><div class="hint">Сгиб и сигнал складываются до усиления и ограничения. Кнопка меняет вход только выбранной кости.</div>':''}
        ${!isIK&&modeName!=='fk'?slider('g-frequency','Частота, Гц',active.frequency,.1,10)+slider('g-damping','Затухание',active.damping,.05,2):''}
        ${slider('g-strength',isIK?'Доступный ход':'Сила',active.strength,isIK?0:-2,2)}
        ${slider('g-limit','Предел',active.limit??1,.01,1)}
        ${active.parent_output&&!isIK&&modeName!=='fk'?slider('g-coupling','Связь',active.coupling,0,1):''}
      </div>
      <details class="bone-details" open><summary>${depth} · профиль упругости</summary>
        <div class="bone-range"><span>По всей системе</span><strong>Основа</strong><strong>Край</strong></div>
        ${!isIK&&modeName!=='fk'?blend('frequency','Частота, Гц',.1,10)+blend('damping','Затухание',.05,2):''}
        ${blend('strength','Сила',isIK?0:-2,2)}
        ${slider('curve','Изгиб профиля',d.curve,.2,4,.05)}
        <div class="bone-flex"><button id="bone-flip">Поменять края</button><button id="bone-spread" class="primary">Распределить</button></div>
        <div class="hint">«Распределить» заменит индивидуальные настройки этих полей сразу на всех ${s?'уровнях по X и Y':'звеньях'}.</div>
      </details>
      <details class="bone-details"><summary>${isIK?'Входы цели':'Источники движения'}</summary>
        <div class="bone-cols">${d.axes.map((k,i)=>`<label>${i?'Вертикаль':'Горизонталь'}<select id="bone-in${i}">${opts(available,k)}</select></label>`).join('')}</div>
        <button id="bone-inputs">${isIK?'Задать оси цели':'Заменить входы системы'}</button>
        <div class="hint">${isIK?'Поставьте влияние входа на ноль для ручного управления целью.':'Заменяет смесь входов всех звеньев. Веса отдельных сигналов настраиваются в «Настроить физику».'}</div>
      </details>`;
    if(s){
      const presets=[
        ['Плотный',5.9,4.7,.93,.8,.31,.52,.28],
        ['Мягкий',3.3,1.8,.82,.57,.45,.94,.52],
        ['Пружинистый',4.6,2.1,.49,.25,.58,1.14,.81]
      ];
      const bar=document.createElement('div');bar.className='bone-flex';
      for(const [name,fa,fb,da,db,sa,sb,pressure] of presets){
        const button=document.createElement('button');button.textContent=name;
        button.dataset.material=name;
        button.title='Заменить частоту, затухание, силу и сжатие на всех уровнях по X и Y';
        button.onclick=()=>{
          A.gradient(w,d,{frequency:[fa,fb],damping:[da,db],strength:[sa,sb]});
          d.pressure=pressure;changed();form();
        };
        bar.append(button);
      }
      host.querySelector('.bone-box').prepend(bar);
    }
    const changeJoint=(j,a)=>{index=j;axis=a;form(false);redraw()};
    for(const b of $$('[data-joint]',host))b.onclick=()=>changeJoint(+b.dataset.joint,axis);
    for(const b of $$('[data-ax]',host))b.onclick=()=>changeJoint(index,+b.dataset.ax);
    choose($('#bone-solver'),m=>{d.mode=m;changed();form()});
    if(modeName==='fk')$('#bone-link-one').onclick=()=>{
      const id=$('#bone-fk-input').value;
      if(!id)return status('Выберите вход кости.');
      active.input=id;active.inputs=[{id,weight:1}];changed();form();
    };
    $('#bone-active').onchange=e=>{active.enabled=e.target.checked;changed();form()};
    $('#bone-enabled').onchange=e=>{for(const g of r)g.enabled=e.target.checked;changed();form()};
    for(const el of $$('[data-tune]',host))el.oninput=()=>{
      const k=el.dataset.tune,x=+el.value;
      if(k==='fk-bias'){
        d.bias??=d.outputs.map(()=>0);
        d.bias[index]=Math.max(-1,Math.min(1,x/Math.max(1e-8,fkSpan)));
      }else if(k.startsWith('g-')){
        const key=k.slice(2);active[key]=x;
        if(!axis&&(index===0||index===count-1)){
          const end=$('[data-end="'+key+'"][data-index="'+(index?1:0)+'"]',host);if(end)end.value=x;
        }
      }else if(k.startsWith('aim'))d.aim[+k[3]]=x;
      else d[k]=x;
      el.nextElementSibling.textContent=x.toFixed(+el.step>=1?0:2);
      changed();
    };
    $('#bone-flip').onclick=()=>{
      for(const a of $$('[data-end][data-index="0"]',host)){
        const b=$('[data-end="'+a.dataset.end+'"][data-index="1"]',host);
        [a.value,b.value]=[b.value,a.value];
      }
      status('Нажмите «Распределить», чтобы применить профиль к звеньям.');
    };
    $('#bone-spread').onclick=()=>{
      const config={};
      for(const el of $$('[data-end]',host)){
        if(!el.value||!el.checkValidity()){el.reportValidity();return status('Проверьте границы профиля.')}
        (config[el.dataset.end]??=[])[+el.dataset.index]=+el.value;
      }
      A.gradient(w,d,config);changed();form();
    };
    $('#bone-inputs').onclick=()=>{
      d.axes=[$('#bone-in0').value,$('#bone-in1').value];
      if(!isIK)r.forEach((g,j)=>{
        const id=d.axes[j%stride];g.input=id;
        g.inputs=s?[{id,weight:1}]:[{id,weight:-.82},...(id===d.axes[1]?[]:[{id:d.axes[1],weight:.25}])];
      });
      changed();calculate();
    };
    $('#bone-unbind').onclick=()=>{
      A.detach(w,node,d);current=Flex.collect(w)[0];axis=index=0;
      editing=false;dirtyDraft=true;form();toggleEdit(false);
      if(!current)$('#bone-create').hidden=false;
    };
    $('#bone-edit').disabled=d.kind==='strip';$('#bone-edit').title=d.kind==='strip'?'Ось задана сечениями исходной сетки':'Перетащить точки привязки';
    if(update||timer)calculate();
  }
  const pixel=e=>{
    const b=cv.getBoundingClientRect();
    return [(e.clientX-b.left)*cv.width/b.width,(e.clientY-b.top)*cv.height/b.height];
  };
  cv.onpointerdown=e=>{
    if(!current||!$('#bone-overlay').checked||e.button!==0)return;
    const point=pixel(e),dist=a=>Math.hypot(point[0]-a[0],point[1]-a[1]);
    const at=anchors.findIndex(a=>dist(a)<29);
    const isAim=aimPoint&&dist(aimPoint)<44;
    if(!editing&&!isAim){
      if(!soft()){
        let best=32,j=-1;
        for(let i=1;i<anchors.length;i++){
          const [x,y]=anchors[i-1],vx=anchors[i][0]-x,vy=anchors[i][1]-y;
          const t=Math.max(0,Math.min(1,((point[0]-x)*vx+(point[1]-y)*vy)/Math.max(1,vx*vx+vy*vy)));
          const r=dist([x+t*vx,y+t*vy]);if(r<best){best=r;j=i-1}
        }
        if(j>=0){index=j;form(false);redraw()}
      }
      return;
    }
    if(at<0&&!isAim)return;
    stopDemo();
    drag={at,aim:!!isAim,coords,pose,start:coords(point),origin:dt().aim?.slice()};
    cv.setPointerCapture(e.pointerId);
  };
  cv.onpointermove=e=>{
    if(!drag||!current)return;
    const {d,node}=current,pix=drag.coords(pixel(e));
    const local=Rig.toLocal(node,pix,drag.pose);
    const limit=x=>Math.min(16384,Math.max(-16384,x));
    if(drag.aim){
      const base=Rig.toLocal(node,drag.start,drag.pose),den=Flex.frame(node,d).total*d.reach;
      d.aim=base.map((v,j)=>Math.min(1,Math.max(-1,drag.origin[j]+(local[j]-v)/den)));
      d.aim.forEach((v,j)=>{const el=$('[data-tune="aim'+j+'"]');el.value=v;el.nextElementSibling.textContent=v.toFixed(2)});
    }else if(soft()){
      if(drag.at===0)d.center=local.map(limit);
      else{
        const a=d.rotation*Math.PI/180,dx=local[0]-d.center[0],dy=local[1]-d.center[1];
        const radius=drag.at===1?Math.cos(a)*dx+Math.sin(a)*dy:Math.cos(a)*dy-Math.sin(a)*dx;
        d.radii[drag.at-1]=Math.min(8192,Math.max(2,radius));
      }
    }else{
      const k=drag.at,v=local.map(limit);
      if([k-1,k+1].some(i=>d.points[i]&&Math.hypot(d.points[i][0]-v[0],d.points[i][1]-v[1])<1.01))return;
      d.points[k]=v;
    }
    dirtyDraft=true;status();if(drag.aim)calculate();else redraw();
  };
  cv.onlostpointercapture=()=>{if(drag){drag=null;calculate()}};
  choose($('#bone-rig'),id=>{
    current=Flex.collect(w).find(e=>e.d.id===id);index=axis=0;editing=false;
    $('#bone-create').hidden=true;form();toggleEdit(false);
  });
  const create=$('#bone-create');
  $('#bone-new').onclick=()=>{create.hidden=!create.hidden;$('.bone-controls').scrollTop=0;stopDemo()};
  $('#bone-back').onclick=()=>create.hidden=true;
  const counts=()=>{
    const kind=$('#bone-kind').value,num=$('#bone-count'),strip=candidates.find(a=>a.id===$('#bone-node').value)?.strand;
    num.disabled=!!strip&&kind!=='soft';num.max=num.disabled?64:kind==='soft'?8:24;
    num.value=num.disabled?strip.links.length:kind==='soft'?4:kind==='cord'?7:5;
  };
  $('#bone-kind').onchange=counts;$('#bone-node').onchange=counts;counts();
  $('#bone-build').onclick=()=>{
    const num=$('#bone-count');if(!num.reportValidity())return;
    const node=candidates.find(a=>a.id===$('#bone-node').value);
    if(!node)return status('Сначала выберите слой или сетку.');
    try{
      const d=A.bind(w,node,$('#bone-kind').value,{name:$('#bone-name').value.trim(),count:+num.value});
      current={node,d};index=axis=0;dirtyDraft=true;create.hidden=true;$('#bone-name').value='';
      form();toggleEdit(d.kind!=='strip');
    }catch(error){status(error.message)}
  };
  $('#bone-edit').onclick=()=>{if(current)toggleEdit(!editing)};
  $('#bone-fit').onclick=e=>{fit=!fit;lockedCamera=null;e.currentTarget.setAttribute('aria-pressed',String(fit));redraw()};
  $('#bone-overlay').onchange=redraw;$('#bone-sim').onchange=redraw;
  $('#bone-run').onclick=playDemo;
  $('#bone-seek').oninput=e=>{stopDemo();cursor=+e.target.value;toggleEdit(false)};
  choose($('#bone-source'),m=>{mode=m;cursor=0;stopDemo();calculate();playDemo()});
  $('#bone-cancel').onclick=closeModal;
  $('#bone-save').onclick=safely(()=>{
    if(S.project!==p||S.revision!==revision)return status('Проект изменился. Откройте настройки заново.');
    if(dirtyDraft){
      change(()=>{
        p.layers=w.layers;p.deformers=w.deformers;p.parameters=w.parameters;p.physics=w.physics;
        p.feature_version=7;S.physicsPreview=true;
        if(!p.parameters.some(q=>q.id===S.param))S.param=p.parameters[0]?.id;
      });
      PerformanceRig.clearPhysics();
      setTime(mode==='clip'?cursor:S.time);
    }
    closeModal();
  });
  $('#dialog').addEventListener('close',()=>{cancelAnimationFrame(raf);clearTimeout(timer);LivePreview.request()},{once:true});
  if(!current)create.hidden=false;
  form();
}
