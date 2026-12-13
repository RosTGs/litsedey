'use strict';
// A display folder never changes a PSD relink key or the order of compositing.
const LayerFolders=(()=>{
  let drag=null;
  const path=l=>l.editor_folder??(l.group_path||'').split('/').map(s=>s.trim()).filter(Boolean).join('/');
  const parts=p=>p?p.split('/'):[],label=p=>p.replace(/^\d+\s*·\s*/,'').trim()||p;
  const display=p=>parts(p).map(label).join(' / ');
  const under=(p,a)=>p===a||p.startsWith(a+'/');
  const join=(p,name)=>[p,name].filter(Boolean).join('/');
  function parents(p){
    const a=parts(p);
    return a.map((s,i)=>a.slice(0,i+1).join('/'));
  }
  function all(){
    return [...new Set([...(S.project.folders||[]),...S.project.layers.map(Theatre.groupName)].flatMap(parents))];
  }
  function tree(list,open,query,row,icon){
    const root={items:new Map(),layers:[],count:0};
    function add(p,l){
      let node=root,k='';
      for(const name of parts(p)){
        k=join(k,name);
        if(!node.items.has(name))node.items.set(name,{key:k,items:new Map(),layers:[],count:0});
        node=node.items.get(name);if(l)node.count++;
      }
      if(l)node.layers.push(l);
    }
    for(const l of list)add(Theatre.groupName(l),l);
    for(const k of S.project.folders||[])if(matchesPartSearch(display(k),query))add(k);
    function branch(node,depth){
      return [...node.items].map(([name,n])=>`<details class="layer-folder" data-folder="${esc(n.key)}" ${query||open.has(n.key)?'open':''}>
        <summary draggable="true" title="${esc(display(n.key))}" style="--level:${Math.min(depth,5)}">${icon('ChevronRight')}${icon('Folder')}<span>${esc(label(name))}</span><small>${n.count}</small>
        <button type="button" class="folder-edit" title="Подпапка, переименование или перенос" aria-label="Изменить папку ${esc(name)}">⋯</button></summary>${branch(n,depth+1)}</details>`).join('')+node.layers.map(row).join('');
    }
    return branch(root,0);
  }
  function ensure(p){
    if(p.length>512||parts(p).length>32)throw Error('Слишком глубокий путь папки');
  }
  function update(fn,target){
    change(()=>{
      const p=S.project,folders=new Set(p.folders||[]);
      fn(folders);
      if(folders.size>1024)throw Error('Не более 1024 пользовательских папок');
      p.folders=[...folders];Theatre.reveal(target);
      $('#layer-search').value='';

    });
    const rows=$$('[data-folder]',$('#layers'));
    rows.find(r=>r.dataset.folder===target)?.firstElementChild.scrollIntoView({block:'nearest'});
  }
  function moveLayer(l,dest){
    if(!l||l.type)throw Error('Сначала выберите слой');
    ensure(dest);const old=Theatre.groupName(l);
    update(f=>{if(old)f.add(old);l.editor_folder=dest;},dest);
  }
  function moveFolder(src,dest,ungroup=false){
    if(src===dest)return;
    if(!src||under(dest,src))throw Error('Папка не может оказаться внутри себя');
    const before=all(),known=new Set(before.filter(k=>!under(k,src)));
    const convert=k=>join(dest,k.slice(src.length+1));
    for(const k of before.filter(k=>under(k,src))){
      const n=convert(k);ensure(n);
      if((!ungroup||k!==src)&&known.has(n))throw Error('Папка с таким названием уже есть');
    }
    const affected=S.project.layers.map(l=>[l,Theatre.groupName(l)]).filter(([,k])=>under(k,src));
    const parent=parts(src).slice(0,-1).join('/');
    update(f=>{
      if(parent)f.add(parent);
      for(const k of [...f])if(under(k,src)){f.delete(k);if(convert(k))f.add(convert(k))}
      if(dest)f.add(dest);
      for(const [l,k] of affected)l.editor_folder=convert(k);
    },dest);
  }
  function dialog(kind='new',src=''){
    const l=layer(),rename=kind==='rename',move=kind==='move',edit=rename||move;
    if(move&&(!l||l.type))return;
    const paths=all().filter(k=>!rename||!under(k,src)).sort((a,b)=>a.localeCompare(b,'ru'));
    let parent=rename?parts(src).slice(0,-1).join('/'):move?Theatre.groupName(l):src;
    modal(rename?'Настройки папки':move?'Переместить слой':'Новая папка',`<form id="folder-form">
      ${move?`<h3>${esc(l.name)}</h3>`:`<label class="field">Название<input id="folder-name" required maxlength="120" placeholder="Например, Пряди" value="${rename?esc(parts(src).at(-1)):''}"></label>`}
      <label class="field">${move?'Папка':'Внутри папки'}<select id="folder-parent"><option value="">Верхний уровень</option>${paths.map(k=>`<option value="${esc(k)}" ${k===parent?'selected':''}>${esc(display(k))}</option>`).join('')}</select></label>
      ${!edit&&l&&!l.type?`<label class="check"><input id="folder-take" type="checkbox">Перенести «${esc(l.name)}»</label>`:''}
      <p class="hint">Папки не меняют порядок рисования и привязки. Перетаскивайте слои и папки на нужную папку в списке.</p>
      <div id="folder-error" role="alert"></div><div class="dialog-actions">
      ${rename?'<button type="button" id="folder-child">Подпапка</button><button type="button" class="danger" id="folder-dissolve">Разгруппировать</button>':''}
      <button class="primary" type="submit">${rename?'Применить':move?'Переместить':'Создать'}</button></div></form>`);
    function run(action){try{action();closeModal()}catch(e){$('#folder-error').textContent=e.message}}
    if(rename){
      $('#folder-child').onclick=()=>dialog('new',src);
      $('#folder-dissolve').onclick=()=>run(()=>moveFolder(src,parent,true));
    }
    $('#folder-form').onsubmit=e=>{
      e.preventDefault();run(()=>{
        const dest=$('#folder-parent').value;
        if(move)return moveLayer(l,dest);
        const name=$('#folder-name').value.trim();
        if(!name||name.includes('/'))throw Error('Введите название без косой черты');
        const next=join(dest,name);ensure(next);
        if(rename)return moveFolder(src,next);
        if(all().includes(next))throw Error('Эта папка уже существует');
        const take=$('#folder-take')?.checked;
        update(f=>{f.add(next);if(take)l.editor_folder=next;},next);
      });
    };
  }
  function bind(root){
    for(const b of $$('.folder-edit',root))b.onclick=e=>{
      e.preventDefault();e.stopPropagation();dialog('rename',b.closest('[data-folder]').dataset.folder)
    };
    for(const b of $$('[data-layer]',root))b.draggable=true;
    root.ondragstart=e=>{
      const b=e.target.closest('[data-layer],summary');if(!b)return;
      drag=b.dataset.layer?{id:b.dataset.layer}:{path:b.closest('[data-folder]').dataset.folder};
      e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',drag.path||drag.id);
    };
    const clear=()=>$$('.drop-here',root).forEach(b=>b.classList.remove('drop-here'));
    root.ondragover=e=>{
      const d=e.target.closest('details[data-folder]');if(!d||!drag)return;
      e.preventDefault();clear();d.firstElementChild.classList.add('drop-here');
    };
    root.ondragend=()=>{clear();drag=null};
    root.ondrop=safely(e=>{
      const d=e.target.closest('details[data-folder]');if(!d||!drag)return;
      e.preventDefault();clear();const src=drag;drag=null;
      if(src.id)moveLayer(S.project.layers.find(l=>l.id===src.id),d.dataset.folder);
      else moveFolder(src.path,join(d.dataset.folder,parts(src.path).at(-1)));
    });
  }
  return {tree,path,display,parents,dialog,bind};
})();


// Resolve pivots in the evaluated pose. All badges are drawn on the editing
// surface only. They are never baked into the model, preview or stream.
const StudioLinks=(()=>{
  let targets=[],pixel;
  const enabled=()=>S.tab==='model'&&$('#show-links').checked;
  const chain=l=>[l,...Rig.chain(l,S.project)];
  const name=l=>l.name.replace(/^Цвет · /,'');
  const short=l=>name(l);
  const param=id=>S.project.parameters.find(q=>q.id===id);
  function select(l){
    S.layer=l.id;S.keyMode=S.comboMode=false;S.tool='move';S.vertex=null;S.selectedVertices=[];
    $('#layer-search').value='';
    if(l.mask_only)$('#show-masks').checked=true;
    if(l.type){for(const d of chain(l))S.expandedDeformers.add(d.id)}
    else Theatre.reveal(Theatre.groupName(l));
    Theatre.selectLayer();Theatre.showPane('layer');render();
    $('#inspector').scrollTop=0;
    $('#layers .layer.active, #layers .deformer-row.active')?.scrollIntoView({block:'nearest'});
  }
  function panel(head,l){
    const sequence=chain(l),nodes=allNodes();
    const masks=nodes.filter(n=>l.masks?.includes(n.id)),children=nodes.filter(n=>n.parent===l.id);
    const used=new Set(sequence.flatMap(n=>[...Object.keys(n.keys||{}),...Object.keys(n.opacity_keys||{})]));
    const springs=(S.project.physics||[]).filter(s=>used.has(s.output));
    const list=(text,items)=>items.length?`<details><summary>${text} · ${items.length}</summary>${items.map(n=>`<button data-jump="${esc(n.id)}">${esc(name(n))}</button>`).join('')}</details>`:'';
    const panel=document.createElement('section');panel.className='link-panel';
    panel.innerHTML=`<div class="section-title"><h3>Цепочка привязки</h3><button title="Закрыть связи" aria-label="Закрыть связи" id="hide-links">×</button></div>
      ${sequence.map((n,i)=>`<button data-jump="${esc(n.id)}"${i?'':' disabled'}><i>${i+1}</i><span>${esc(name(n))}</span></button>`).join('')}
      ${sequence.length===1?'<p class="hint">Элемент находится в корне модели.</p>':''}
      ${list('Дочерние элементы',children)}${list('Маски',masks)}
      ${springs.length?`<details><summary>Физика · ${springs.length}</summary>${springs.map(g=>`<p>${esc(g.name)}<br><small>${esc((g.inputs||[{id:g.input}]).map(q=>param(q.id)?.name||q.id).join(', '))} → ${esc(param(g.output)?.name||g.output)}</small></p>`).join('')}</details>`:''}
      <p class="hint">Нажмите на деталь или подпись на холсте. Для перемещения выключите «Связи».</p>`;
    head.after(panel);
    for(const b of $$('[data-jump]',panel))b.onclick=()=>select(nodes.find(n=>n.id===b.dataset.jump));
    $('#hide-links').onclick=()=>$('#show-links').click();
  }
  function draw(world){
    targets=[];const l=layer();if(!enabled()||!l)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,{x,y,scale}=S.view;
    const nodes=chain(l).map((n,i)=>{
      const vs=world(n),[bx,by,bw,bh]=HeadTurn.bounds(vs);
      const [u,v]=n.type==='rotation'?vs[0]:[bx+bw/2,by+bh/2];
      return {x:x+u*scale,y:y+v*scale,n,i,color:i?'#f4c283':'#8dead2'};
    });
    ctx.save();ctx.globalAlpha=1;ctx.lineCap='round';ctx.lineJoin='round';
    function line(a,b,color,arrow=false){
      const angle=Math.atan2(b.y-a.y,b.x-a.x),len=Math.hypot(b.x-a.x,b.y-a.y);
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
      if(arrow&&len>24){
        const x=b.x-9*Math.cos(angle),y=b.y-9*Math.sin(angle);
        for(const offset of [-.48,.48]){ctx.moveTo(x,y);ctx.lineTo(x-7*Math.cos(angle+offset),y-7*Math.sin(angle+offset))}
      }
      ctx.lineWidth=arrow?5:3;ctx.strokeStyle='#1b071dc9';ctx.stroke();
      ctx.lineWidth=arrow?2:1;ctx.strokeStyle=color;ctx.stroke();
    }
    nodes.slice(1).forEach((a,i)=>line(nodes[i],a,'#ffcb83',true));
    const visible=nodes.filter(a=>a.y>=0&&a.y<=h&&a.x>=0&&a.x<=w).slice(0,Math.max(1,Math.floor((h-100)/31))).sort((a,b)=>a.y-b.y);
    const left=nodes[0].x>w*.56,maxWidth=Math.min(218,w*.33);
    ctx.font='550 12px -apple-system, system-ui, sans-serif';ctx.textBaseline='middle';
    let prev=34;
    for(const [j,a] of visible.entries()){
      const {x,y,n,i,color}=a;
      const label=(i+1)+'   '+short(n);
      const width=Math.min(maxWidth,Math.ceil(ctx.measureText(label).width)+22);
      const top=Math.max(prev,Math.min(h-58-(visible.length-j)*31,y-13));
      const bx=left?14:w-14-width;
      prev=top+31;
      ctx.setLineDash([3,3]);line(a,{x:left?bx+width:bx,y:top+13},color);ctx.setLineDash([]);
      ctx.beginPath();ctx.roundRect(bx,top,width,26,7);ctx.fillStyle=i?'#21121efa':'#122825fa';ctx.fill();
      ctx.strokeStyle=color;ctx.stroke();ctx.fillStyle=color;
      let text=label;
      if(ctx.measureText(text).width>width-18){
        while(text.length>2&&ctx.measureText(text+'…').width>width-18)text=text.slice(0,-1);
        text+='…';
      }
      ctx.fillText(text,bx+9,top+13);
      targets.push({x:bx,y:top,w:width,h:26,n});
    }
    for(const a of visible.slice().reverse()){
      ctx.beginPath();ctx.arc(a.x,a.y,a.i?4.5:6,0,Math.PI*2);
      ctx.fillStyle=a.color;ctx.fill();ctx.strokeStyle='#24101e';ctx.lineWidth=2;ctx.stroke();
      targets.push({x:a.x-6,y:a.y-6,w:12,h:12,n:a.n});
    }
    ctx.restore();
  }
  // Map canvas coordinates back through the triangle's UVs so transparent
  // padding in the top layer doesn't steal picks from details underneath.
  function hit(n,[x,y],world){
    if(!n.visible||Rig.opacity(n,S.project.parameters)<.025)return false;
    const img=S.images.get(n.asset);if(!img)return false;
    const vs=world(n);
    for(const [i,j,k] of n.triangles){
      const [ax,ay]=vs[i],[bx,by]=vs[j],[cx,cy]=vs[k];
      const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(det)<1e-8)continue;
      const a=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det,b=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det,c=1-a-b;
      if(a<0||b<0||c<0)continue;
      const coord=d=>a*n.uv[i][d]+b*n.uv[j][d]+c*n.uv[k][d];
      if(!pixel){const q=document.createElement('canvas');q.width=q.height=1;pixel=q.getContext('2d',{willReadFrequently:true})}
      pixel.clearRect(0,0,1,1);
      pixel.drawImage(img,Math.floor(coord(0)*img.naturalWidth),Math.floor(coord(1)*img.naturalHeight),1,1,0,0,1,1);
      if(pixel.getImageData(0,0,1,1).data[3]>15)return true;
    }
    return false;
  }
  function pick(e){
    const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    const badge=targets.find(a=>x>=a.x&&x<=a.x+a.w&&y>=a.y&&y<=a.y+a.h);
    if(badge)return select(badge.n);
    const world=Rig.evaluator(S.project),p=point(e),layers=S.project.layers;
    const n=layers.slice().reverse().find(l=>{
      if(l.mask_only||!hit(l,p,world))return false;
      if(!l.masks?.length)return true;
      return !!l.mask_invert!==l.masks.some(id=>{const mask=layers.find(m=>m.id===id);return mask&&hit(mask,p,world)});
    });
    if(n)select(n);
  }
  return {draw,enabled,panel,pick};
})();
