'use strict';

const HeadTurn = (() => {
  const R = typeof module !== 'undefined' ? require('./rig.js') : Rig;
  const axes = ['ParamAngleX', 'ParamAngleY'];
  const roles = {face:'Контур лица', eye:'Глаза и брови', nose:'Нос', mouth:'Рот и челюсть', ear:'Уши', fringe:'Передние пряди', back:'Задние волосы'};
  function classify(name) {
    const n = name.toLowerCase();
    if (/шея|шейн|ошейник|neck|collar|корпус|одежд|body|torso/.test(n)) return '';
    if (/глаз|бров|век[оиа]|радуж|ресниц|зрач|eye|brow|lash|iris|pupil/.test(n)) return 'eye';
    if (/нос|nose/.test(n)) return 'nose';
    if (/рот|губ|зуб|язык|челюст|mouth|lip|teeth|tongue|jaw/.test(n)) return 'mouth';
    if (/ухо|уши|ушк|\bear\b/.test(n)) return 'ear';
    if (/волос|пряд|ч[её]лк|hair|fringe|bang/.test(n)) return /задн|back|rear/.test(n) ? 'back' : 'fringe';
    return /лицо|лица|голов|лицев|face|head/.test(n) ? 'face' : '';
  }
  function bounds(points) {
    const x = points.map(v=>v[0]), y = points.map(v=>v[1]);
    const left=Math.min(...x), top=Math.min(...y);
    return [left, top, Math.max(1,Math.max(...x)-left), Math.max(1,Math.max(...y)-top)];
  }
  function extent(boxes) {return bounds(boxes.flatMap(([x,y,w,h])=>[[x,y],[x+w,y+h]]));}
  function protectedLayer(l,p) {
    return [l,...R.chain(l,p)].some(n=>n.locked || axes.some(id=>n.keys[id]?.length) ||
      n.combinations?.some(c=>c.keys.length && c.parameters.some(id=>axes.includes(id))));
  }
  function projectPoint([x,y], box, role, yaw, pitch) {
    const [left,top,w,h]=box, rx=w/2, cx=left+rx, cy=top+h*.53;
    const u=(x-cx)/rx, v=(y-cy)/(h*.5);
    const surface=Math.exp(-.8*u*u-.56*v*v);
    const offset={face:0,eye:.06,nose:.26,mouth:.07,ear:-.22,fringe:.15,back:-.30}[role];
    const z=rx*(.07+.68*surface+offset), dx=x-cx, dy=y-cy;
    const depth=z*Math.cos(yaw)-dx*Math.sin(yaw);
    return [cx+dx*Math.cos(yaw)+z*Math.sin(yaw), cy+dy*Math.cos(pitch)-depth*Math.sin(pitch)];
  }
  function create(p, selection, degrees) {
    if(!Number.isFinite(degrees)||degrees<5||degrees>35)throw Error('Выберите угол от 5° до 35°.');
    const neutral={...p,parameters:p.parameters.map(q=>({...q,value:q.default}))};
    const layers=p.layers.filter(l=>Object.hasOwn(roles,selection[l.id]));
    if(!layers.length)throw Error('Выберите слои головы.');
    for(const l of layers)if(protectedLayer(l,p))throw Error('У детали уже есть поворот или включена фиксация: '+l.name);
    for(const l of p.layers)for(const mask of l.masks||[])
      if((selection[l.id]||'')!==(selection[mask]||''))throw Error('Для детали и её маски выберите одну группу: '+l.name);
    const additions=axes.filter(id=>!p.parameters.some(q=>q.id===id)).map(id=>({
      id,name:'Поворот головы '+id.slice(-1),min:-30,max:30,default:0,value:0
    }));
    if(p.parameters.length+additions.length>192)throw Error('Достигнут предел параметров.');
    const params=axes.map(id=>[...p.parameters,...additions].find(q=>q.id===id));
    if(params.some(q=>q.min>=q.default||q.max<=q.default))throw Error('Нейтраль каждой оси должна быть внутри её диапазона.');
    const world=R.evaluator(neutral),faces=layers.filter(l=>selection[l.id]==='face');
    const box=extent((faces.length?faces:layers).map(l=>bounds(world(l))));
    const groups=new Map();
    for(const l of layers){
      const role=selection[l.id],key=JSON.stringify([l.parent||null,role]);
      if(!groups.has(key))groups.set(key,{role,parent:l.parent||null,layers:[]});
      groups.get(key).layers.push(l);
    }
    if(p.deformers.length+groups.size>100)throw Error('Недостаточно свободных деформеров.');
    const angle=degrees*Math.PI/180;
    const result=[];
    for(const group of groups.values()){
      const b=extent(group.layers.map(l=>bounds(R.local(l,neutral.parameters).map(v=>R.bindPoint(l,v)))));
      const d=R.deformer('warp','XY · '+roles[group.role],b,group.parent,4,4);
      d.head_role=group.role;
      d.head_degrees=degrees;
      const points=d.vertices.map(v=>R.toWorld(d,v,neutral));
      function deltas(x,y){
        return points.map((point,i)=>{
          const dest=R.toLocal(d,projectPoint(point,box,group.role,x*angle,y*angle),neutral);
          return dest.map((value,j)=>value-d.vertices[i][j]);
        });
      }
      const extremes=q=>[q.min,q.max];
      params.forEach((q,i)=>{d.keys[q.id]=extremes(q).map((value,k)=>({value,delta:deltas(i?0:2*k-1,i?2*k-1:0)}));});
      const keys=[];
      for(let i=0;i<2;i++)for(let j=0;j<2;j++){
        const joint=deltas(2*i-1,2*j-1);
        keys.push({values:[extremes(params[0])[i],extremes(params[1])[j]],
          delta:joint.map((v,k)=>v.map((c,a)=>c-d.keys[axes[0]][i].delta[k][a]-d.keys[axes[1]][j].delta[k][a]))});
      }
      d.combinations=[{parameters:[...axes],keys}];
      result.push({deformer:d,layers:group.layers});
    }
    for(const q of additions){p.parameters.push(q);p.tracks[q.id]=[];}
    for(const g of result){p.deformers.push(g.deformer);for(const l of g.layers)l.parent=g.deformer.id;}
    return result.length;
  }
  return {axes,roles,classify,protectedLayer,create,bounds,extent};
})();
if(typeof module!=='undefined')module.exports=HeadTurn;

function headTurnDialog() {
  const p=S.project;
  const options=Object.entries(HeadTurn.roles);
  modal('Быстрый поворот головы',`<form id="head-form"><p>Назначьте каждой детали её место на голове. Мастер создаст деформеры с ключами по двум осям и четырьмя диагоналями.</p>
    <label class="field">Размах поворота <output id="head-angle-label">25°</output><input id="head-angle" type="range" min="5" max="35" value="25"></label>
    <div class="head-parts">${p.layers.map((l,i)=>{const blocked=HeadTurn.protectedLayer(l,p),role=(l.role!==undefined?Avatar.head(l):HeadTurn.classify(l.name));
      return `<label><span>${esc(l.name)}</span><select data-head-part="${i}" ${blocked?'disabled':''}><option value="">${blocked?'Уже настроен / закреплён':'Пропустить'}</option>${options.map(([k,name])=>`<option value="${k}" ${!blocked&&k===role?'selected':''}>${name}</option>`).join('')}</select></label>`;}).join('')}</div>
    <p id="head-message" role="status"></p><div class="dialog-actions"><button class="primary">Создать формы X/Y</button></div></form>`);
  $('#head-angle').oninput=e=>$('#head-angle-label').value=e.target.value+'°';
  $('#head-form').onsubmit=e=>{
    e.preventDefault();
    const selection=Object.fromEntries($$('[data-head-part]').map(s=>[p.layers[+s.dataset.headPart].id,s.value]));
    try {
      let count;
      change(()=>{count=HeadTurn.create(S.project,selection,+$('#head-angle').value);[S.poseX,S.poseY]=HeadTurn.axes;S.param=S.poseX;S.keyMode=false;S.comboMode=false;S.tab='model';});
      closeModal();toast('Создано деформеров: '+count+'. Выберите ракурс в мастерской форм.');
    }catch(error){$('#head-message').textContent=error.message;}
  };
}
