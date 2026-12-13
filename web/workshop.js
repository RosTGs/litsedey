'use strict';
const Workshop=(()=>{
  const modes=[
    ['model','Открыть файл','PSD, картинка или готовый проект'],
    ['ai','Нарисовать с ИИ','Создать иллюстрации для ручной сборки'],
    ['capture','Собрать по описанию','Персонаж в полный рост или по пояс']
  ];
  const modules={eyes:'Глаза и брови',mouth:'Рот и щёки',head:'Повороты',body:'Корпус и конечности',physics:'Физика волос',emotions:'Выражения',clip:'Репетиция'};
  const labels=['Слои','Движения','Проверка','Эфир'];
  let mode=0;
  const view=(title,html,back=true,live=false)=>{
    modal(title,'<div class="workshop">'+html+'<div class="work-foot">'+(back?'<button class="quiet" id="ws-back">← К началу</button>':'')+'<span role="status" aria-live="polite" id="ws-message"></span></div></div>',{keepPlaying:live});
    if(back)$('#ws-back').onclick=()=>start();
  };
  function msg(text,error=false){
    const out=$('#ws-message');
    if(!out||!$('#dialog').open)return toast(text,error);
    out.textContent=text;out.classList.toggle('error-text',error);
  }
  const action=fn=>async e=>{
    const node=e?.currentTarget,panel=$('.workshop');
    if(panel?.inert)return;
    try{if(panel)panel.inert=true;await fn(e);}
    catch(err){msg(err.message,true);}
    finally{if(panel)panel.inert=false;if(node?.isConnected)node.focus();}
  };
  function assertSame(id,revision){
    if(id!==S.project.id||S.revision!==revision||S.conflict)throw Error('Документ изменился. Откройте мастер заново.');
  }
  const recent=()=>S.jobs.filter(j=>j.project_id===S.project.id&&j.assets.length&&j.status==='completed');
  function updatePSD(){start();$('#ws-psd').click();}
  function demoCard(demo){
    if(!demo)return '';
    const rain=demo.endpoint==='rainkeeper';
    const preview=demo.preview?'<img src="'+esc(demo.preview)+'" alt="">':'';
    return '<div class="ws-example'+(rain?' ws-rain':'')+'">'+preview+
      '<div class="ws-caption"><div><b>'+esc(demo.name)+'</b><small>'+(rain?'Ростислав · Демо-модель':'Пример готовой модели')+
      '</small></div><button id="ws-demo">Создать копию</button></div></div>';
  }
  function start(){
    const p=S.project,has=p.layers.length>0,demo=S.settings.demo;
    view('Мастер аватара','<div class="ws-start"><div><div class="ws-kicker">ЛИЦЕДЕЙ &nbsp; / &nbsp; НОВЫЙ ПРОЕКТ</div><h3>С чего начнём?</h3>'+
      '<div class="ws-modes">'+modes.map(([symbol,title,desc],i)=>'<button data-route="'+i+'" aria-pressed="'+(mode===i)+'">'+icon(symbol)+'<span>'+title+'<small>'+desc+'</small></span><i></i></button>').join('')+'</div>'+
      '<div id="ws-next"></div></div>'+
      demoCard(demo)+'</div>'+
      '<details class="other-tools"><summary>Работа с текущим проектом</summary><div class="ws-tools"><b>'+esc(has?p.name:'Проект')+'</b><button id="ws-map">Разметка и сборка</button><button id="ws-update">Обновить PSD</button><input type="file" id="ws-psd" accept=".psd" hidden><button id="ws-cut">Вырезать</button><button id="ws-portrait">Из портрета</button><button id="ws-check">25 ракурсов</button><button id="ws-player">Плеер</button></div></details>',false);
    for(const b of $$('.ws-tools button'))b.disabled=!has;
    if(demo)$('#ws-demo').onclick=action(async e=>{
      const button=e.currentTarget,revision=S.revision;
      if(S.savePromise)await S.savePromise;
      if(S.dirty||S.conflict)throw Error('Сначала сохраните изменения в текущем проекте.');
      if(!$('#dialog').open||button!==$('#ws-demo'))return;
      msg('Создаю отдельную копию…');
      const copy=await api(demo.endpoint,{});
      if(!$('#dialog').open||button!==$('#ws-demo')||p!==S.project||revision!==S.revision||S.dirty||S.conflict){
        await refreshProjects();
        return toast('Копия добавлена в список проектов.');
      }
      closeModal();S.tab='model';await adopt(copy);
      if(trackTimes().length)play();
    });
    $('#ws-map').onclick=action(mapping);
    $('#ws-update').onclick=()=>$('#ws-psd').click();
    $('#ws-psd').onchange=action(async e=>{
      const file=e.target.files[0];if(!file)return;
      if(file.size>64*1024*1024)throw Error('Файл больше 64 МБ.');
      await save();msg('Сопоставляю исходные слои и группы…');
      const id=p.id,revision=S.revision;
      const content=await new Promise((ok,bad)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=bad;r.readAsDataURL(file);});
      const result=await api('relink-psd',{project_id:id,revision:p._revision,content});
      assertSame(id,revision);
      if(!result.matches.length)throw Error('Нет совпадающих незакреплённых слоёв. Проверьте имена и группы.');
      view('Обновление рисунков из PSD','<p>Отметьте нужные замены. Слева исходный слой, справа — новый. Сетка, положение и ключи сохранятся. Если границы изменились, рисунок растянется на прежнюю сетку.</p><div class="ws-list ws-swap">'+
        result.matches.map((m,i)=>'<label><input type="checkbox" data-swap="'+i+'"><img src="/assets/'+esc(p.layers.find(l=>l.id===m.id).asset)+'"><img src="/assets/'+esc(m.asset)+'"><span>'+esc(m.name)+(m.resized?' · другой размер':'')+'</span></label>').join('')+'</div>'+
        '<div class="ws-row"><button id="ws-apply" class="primary">Обновить выбранные слои</button><span>Пропущено — '+result.skipped.length+'</span></div>');
      msg(result.warnings.join(' ').slice(0,210));
      $('#ws-apply').onclick=action(async()=>{
        assertSame(id,revision);
        const updates=$$('[data-swap]:checked').map(node=>result.matches[+node.dataset.swap]);
        if(!updates.length)throw Error('Выберите хотя бы один слой.');
        change(()=>{for(const m of updates)p.layers.find(l=>l.id===m.id).asset=m.asset;});
        await loadImages();await save();draw();closeModal();
      });
    });
    $('#ws-player').onclick=()=>{closeModal();PerformanceRig.player(true);};
    $('#ws-cut').onclick=action(()=>editImage(false));
    $('#ws-portrait').onclick=action(()=>editImage(true));
    $('#ws-check').onclick=action(()=>check());
    for(const b of $$('[data-route]'))b.onclick=()=>{mode=+b.dataset.route;
      for(const m of $$('[data-route]'))m.setAttribute('aria-pressed',String(b===m));next();};
    next();
  }
  function next(){
    const area=$('#ws-next');
    if(!mode){
      area.innerHTML='<input id="ws-files" type="file" accept=".png,.jpg,.jpeg,.webp,.psd,.zip" multiple hidden><button id="ws-import" class="primary">Выбрать файл…</button><button id="ws-new">Чистый холст</button><button class="quiet" id="ws-current">В редактор</button>';
      $('#ws-new').onclick=newProjectDialog;
      $('#ws-current').onclick=closeModal;
      $('#ws-import').onclick=()=>$('#ws-files').click();
      $('#ws-files').onchange=action(async e=>{
        const files=Array.from(e.target.files);if(!files.length)return;
        const doc=files.some(f=>/\.(psd|zip)$/i.test(f.name));
        if(doc&&files.length>1)throw Error('Откройте один PSD или ZIP.');
        msg('Загружаю рисунки…');await save();
        if(!doc){
          const img=await fileImage(files[0]);
          if(img.width>4096||img.height>4096)throw Error('Максимальный размер изображения — 4096 × 4096.');
          await adopt(await api('create',{name:files[0].name.split('.')[0].slice(0,100)||'Персонаж',width:Math.max(16,img.width),height:Math.max(16,img.height)}));
        }
        S.tab='model';await importFiles(files);
        if(!doc&&files.length===1){const img=S.images.get(layer()?.asset);if(img&&Math.min(img.width,img.height)>=96)return editImage(true);return closeModal();}
        if(S.project.layers.some(l=>Avatar.protect(l,S.project)))return closeModal();
        await mapping();
      });
    }else{
      area.innerHTML='<button class="primary" id="ws-go">'+(mode===1?'Создать рисунок':'Описать персонажа')+' →</button><button id="ws-settings">Подключения</button>';
      $('#ws-settings').onclick=settingsDialog;
      $('#ws-go').onclick=()=>{if(mode===2)return promptForm();closeModal();S.tab='ai';render();};
    }
  }
  async function fileImage(file){
    const url=URL.createObjectURL(file);
    try{const img=new Image();img.src=url;await img.decode();return img;}
    finally{URL.revokeObjectURL(url);}
  }
  function promptForm(){
    const jobs=recent(),pending=S.jobs.filter(j=>j.project_id===S.project.id&&['queued','running'].includes(j.status));
    view('Собрать по описанию','<div class="ws-steps">'+['Рисунок',...labels].map((s,i)=>'<span>'+(i+1)+' · '+s+'</span>').join('')+'</div>'+
      '<div class="ws-columns"><section><label for="ws-text">Как выглядит ваш персонаж?</label><textarea id="ws-text" maxlength="3000" rows="4" placeholder="Лисса, длинные розовые волосы, зелёные глаза, сиреневый китель, веснушки"></textarea>'+
      '<div class="ws-row"><button id="ws-vega">Пример · Вега</button><button id="ws-sample">Пример · Лисса</button></div>'+
      '<label for="ws-provider">Источник рисунка</label><select id="ws-provider"><option value="local">Конструктор Веги · без сети</option><option value="comfy">ComfyUI · свой checkpoint</option><option value="fal" '+(S.settings.fal_configured?'':'disabled')+'>fal · платный запрос '+(S.settings.fal_configured?'':'· нет ключа')+'</option></select>'+
      '<select id="ws-format" aria-label="Формат сборки"></select><input id="ws-model" placeholder="Имя модели .safetensors" aria-label="Файл checkpoint" value="'+esc(S.aiDraft.checkpoint)+'">'+
      '<div class="ws-row"><button class="primary" id="ws-run"></button><button id="ws-connect">Подключения</button></div></section>'+
      '<aside><b id="ws-expect"></b><p id="ws-details"></p><details class="ws-help"><summary>Как устроены листы 3 × 3</summary>'+
      '<img src="/vega-atlas.png" width="210" alt="Волосы, голова, одежда и жесты"><p>Первый лист — затылок, чистое лицо, чёлка, прядь, костюм, радужка, ладонь, заколка и жест V.</p>'+
      '<img src="/vega-body.png" width="210" alt="Торс и суставы"><p>Второй — жакет, плечо, предплечье, кисть, юбка, бедро, голень, ботинок, кулак. Сохраните поля и прозрачный или белый фон.</p></details>'+
      '<input type="file" id="ws-atlas" multiple accept="image/png,image/jpeg,image/webp" hidden><button id="ws-import-atlas">Собрать из одного или двух листов…</button>'+
      (pending.length?'<button id="ws-wait">Продолжить текущий заказ</button>':'')+
      '<input type="file" id="ws-existing" accept="image/png,image/jpeg,image/webp" hidden><button id="ws-from-file">Собрать из своего портрета</button>'+
      (jobs.length?'<button id="ws-reuse">Взять последнюю генерацию</button>':'')+'</aside></div>');
    function describe(){
      const provider=$('#ws-provider').value,local=provider==='local',format=$('#ws-format').value;
      $('#ws-run').textContent=provider==='fal'?(format==='full'?'Заказать 2 генерации в fal':'Заказать в fal и собрать'):'Создать и собрать';
      $('#ws-expect').textContent={flat:'Базовая мимика из портрета',full:'В полный рост · 16 клипов',atlas:'Поясной аватар · 15 клипов'}[format];
      $('#ws-details').textContent=(format==='flat'?'Анфас с открытыми глазами. Волосы и голова останутся одним слоем. ':
        'Повороты, речь, взгляд, пряди, жесты обеих рук и 12 эмоций. '+(format==='full'?'Суставы ног и танец. ':''))+
        (local?'Используется рисунок Веги. Меняйте цвет и длину волос, цвет глаз и кителя, добавляйте веснушки или кошачьи ушки. Остальные детали сохранятся.':
        (format==='flat'?'':'Генератор должен уметь рисовать отдельные детали в сетке. Результат зависит от модели. ')+
        (format==='full'?(provider==='fal'?'Два платных запроса. Для второго листа fal получит первый как образец. ':'Два запроса в ComfyUI с общим описанием, без передачи первого листа. '):(provider==='fal'?'Один платный запрос. ':'Один запрос в ComfyUI. '))+'Закрытие окна не отменяет заказ.');
    }
    function onService(){
      const provider=$('#ws-provider').value,local=provider==='local';
      $('#ws-model').hidden=provider!=='comfy';$('#ws-connect').hidden=local;
      const formats=local?[['full','В полный рост'],['atlas','Поясной аватар']]:[['full','Два листа · в полный рост'],['atlas','Лист 3 × 3 · поясной аватар'],['flat','Обычный портрет · базовый риг']];
      $('#ws-format').replaceChildren(...formats.map(([a,b])=>new Option(b,a)));describe();
    }
    $('#ws-vega').onclick=()=>$('#ws-text').value=Atlas.example;
    $('#ws-sample').onclick=()=>$('#ws-text').value='Лисса, длинные розовые волосы, зелёные глаза, сиреневый китель, веснушки и кошачьи ушки';
    $('#ws-provider').onchange=onService;$('#ws-format').onchange=describe;onService();
    $('#ws-import-atlas').onclick=()=>$('#ws-atlas').click();
    $('#ws-atlas').onchange=action(async e=>{
      const list=[...e.target.files];e.target.value='';if(!list.length)return;
      if(list.length>2)throw Error('Выберите лист лица и, по желанию, второй лист тела.');
      const [face,body]=await Promise.all(list.map(fileImage));
      const brief=$('#ws-text').value.trim()||list[0].name.split('.')[0];
      return buildSheet(face,brief,false,null,body);
    });
    $('#ws-connect').onclick=settingsDialog;
    $('#ws-from-file').onclick=()=>$('#ws-existing').click();
    $('#ws-existing').onchange=action(async e=>{if(e.target.files[0])return automatic(await fileImage(e.target.files[0]),e.target.files[0].name.split('.')[0]);});
    if(jobs.length)$('#ws-reuse').onclick=action(()=>jobResult(jobs[0]));
    if(pending.length)$('#ws-wait').onclick=action(()=>poll(pending[0].id));
    $('#ws-run').onclick=action(async()=>{
      const prompt=$('#ws-text').value.trim(),provider=$('#ws-provider').value,checkpoint=$('#ws-model').value.trim();
      if(!prompt)throw Error('Добавьте описание персонажа.');
      if(provider==='comfy'&&!checkpoint)throw Error('Укажите имя локального checkpoint.');
      await save();
      if(provider==='local'){
        const load=async path=>{const img=new Image();img.src=path;await img.decode();return img;};
        return buildSheet(await load('/vega-atlas.png'),prompt,true,null,$('#ws-format').value==='full'?await load('/vega-body.png'):null);
      }
      const request={project_id:S.project.id,provider,checkpoint,endpoint:'fal-ai/flux/schnell',inputs:{image_size:'square_hd',num_images:1},
        prompt:prompt+'. Single centered front facing VTuber portrait, head and shoulders only, symmetrical, open unobstructed eyes at 42% image height, closed mouth, neutral expression, entire hair in frame, plain solid white background, clean line art. No text.'};
      const format=$('#ws-format').value;
      if(format!=='flat')Object.assign(request,{brief:prompt,layout:'bust-3x3',prompt:Atlas.prompt(prompt)});
      if(format==='full')Object.assign(request,{layout:'full-3x3',sheet_count:2,body_prompt:Atlas.bodyPrompt(prompt)});
      const previous=(await api('jobs')).find(j=>j.project_id===request.project_id&&j.spec.provider===provider&&j.spec.checkpoint===checkpoint&&j.spec.prompt===request.prompt&&j.spec.layout===request.layout&&j.spec.body_prompt===request.body_prompt&&!['failed','interrupted'].includes(j.status));
      const job=previous||await api('generate',request);
      await poll(job.id);
    });
  }
  async function buildSheet(img,brief,local=false,job,body){
    const panel=$('#ws-run'),id=S.project.id,revision=S.revision;
    const name=brief.split(/[,.:;!\n]/)[0].trim().slice(0,48)||'Новый аватар';
    msg('Разделяю лист, создаю мимику и жесты…');
    await save();assertSame(id,revision);
    const p=await Atlas.assemble(img,brief,name,local,body);
    if(job)p.assembly.request_id=job;
    if(!panel?.isConnected||!$('#dialog').open)return;
    const r=report(p);assertSame(id,revision);
    const problems=r.parts;
    if(problems.length)throw Error('Проверка деталей · '+problems.slice(0,3).join(', '));
    if(r.missing.length||r.defects.length)throw Error('Модель не прошла проверку привязок или ракурсов.');
    const saved=await api('save-copy',{project:p,keep_name:true});
    assertSame(id,revision);S.tab='model';await adopt(saved);
    summary({...r,notes:[body?'Проверены стыки в 25 ракурсах и 39 кадрах движения.':'Проверены стыки головы и шеи в 25 ракурсах.','Проверены маски лица, шеи, глаз и рта, обе формы кистей и карты нормалей.','Клип «В эфире» покажет повороты, речь и оба жеста. Для захвата с камеры выберите «Покой».']});
  }

  async function poll(id){
    const dialog=$('#ws-run');msg('Генерация портрета…');
    while(dialog?.isConnected&&$('#dialog').open){
      S.jobs=await api('jobs');renderJobs();
      const job=S.jobs.find(j=>j.id===id);
      if(!job||['failed','interrupted'].includes(job.status))throw Error(job?.error||'Генерация прервана.');
      if(job.sheet)msg('Генерация · лист '+job.sheet+' из 2…');
      if(job.status==='completed'&&dialog.isConnected&&$('#dialog').open)return jobResult(job);
      await new Promise(resolve=>setTimeout(resolve,1200));
    }
  }
  async function jobResult(j){
    if(!j.assets.length)throw Error('Сервис не вернул изображение.');
    const prior=S.projects.find(p=>p.request_id===j.id);
    if(prior){await loadProject(prior.id);closeModal();return toast('Открыта существующая сборка.');}
    const i=new Image();i.src='/assets/'+j.assets[0];await i.decode();
    if(j.spec.layout==='full-3x3'){
      if(!j.assets[1])throw Error('Для полного роста нужен второй лист.');
      const body=new Image();body.src='/assets/'+j.assets[1];await body.decode();
      return buildSheet(i,j.spec.brief||'Персонаж',false,j.id,body);
    }
    if(j.spec.layout==='bust-3x3')return buildSheet(i,j.spec.brief||'Персонаж',false,j.id);
    return automatic(i,(j.spec.prompt||'Портрет').slice(0,54),j.id);
  }
  async function automatic(img,name,job){
    const panel=$('.workshop');const c=Portrait.prepare(img);msg('Ищу глаза и рот…');
    const {anchors,detected}=await Portrait.detect(c);
    if(panel?.isConnected&&$('#dialog').open)return fromAnchors(c,anchors,name,true,detected,true,job);
  }
  async function fromAnchors(c,anchors,name,auto,detected,matte,job){
    const id=S.project.id,revision=S.revision,panel=$('.workshop');
    msg('Подготавливаю отдельные части…');
    const p=await Portrait.separate(c,anchors,name,matte);
    if(S.project.attribution&&!auto)p.attribution=S.project.attribution;
    p.portrait={anchors,detected,matte};
    assertSame(id,revision);
    if(!panel.isConnected||!$('#dialog').open)return;
    await save();const saved=await api('save-copy',{project:p,keep_name:true});
    assertSame(id,revision);
    S.tab='model';await adopt(saved);
    if(!auto)return mapping();
    msg('Настраиваю движения и проверяю сетку…');
    const result=await assemble(await analyze(),{degrees:16},true,job);
    if(!detected)result.notes.unshift('Распознавание не нашло лицо. Использованы примерные точки. Для коррекции выберите «Оригинал» и «Из портрета».');
    summary(result);
  }
  async function editImage(isFace){
    const l=layer(),img=S.images.get(l?.asset);
    if(!img)throw Error('Выберите слой с рисунком.');
    const id=S.project.id,revision=S.revision,c=isFace?Portrait.prepare(img):img;
    view(isFace?'Разметка портрета':'Вырезать деталь','<div class="ws-columns"><canvas id="ws-image" width="'+c.width+'" height="'+c.height+'"></canvas><aside><b>'+esc(l.name)+'</b>'+
      (isFace?'<p>Переместите две верхние точки в центры зрачков и нижнюю в центр сомкнутых губ. Используйте портрет анфас.</p><label><input type="checkbox" id="ws-matte" checked> Убрать однотонный фон</label><button id="ws-separate" class="primary">Разделить на слои</button><button id="ws-lasso">Вырезать вручную</button><button id="ws-skip">Оставить как есть</button>':
      '<p>Обведите контур точками или проведите линию. Контур замкнётся автоматически.</p><input id="ws-part" maxlength="90" placeholder="Название детали"><label>Край, px <input id="ws-edge" type="number" min="0" max="24" value="1"></label><label>Инструмент<select id="ws-instrument"><option value="polygon">Лассо</option><option value="brush">Кисть</option><option value="erase">Ластик маски</option></select></label><label>Кисть, px <input id="ws-size" type="number" min="2" max="300" value="32"></label><label><input type="checkbox" id="ws-keep"> Оставить рисунок на основе</label><button id="ws-undo-point">Убрать точку</button><button id="ws-finish-cut" class="primary">Отделить в новый слой</button>')+'</aside></div>');
    const out=$('#ws-image'),g=out.getContext('2d'),pts=[];
    const point=e=>{const b=out.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-b.left)/b.width))*out.width,Math.max(0,Math.min(1,(e.clientY-b.top)/b.height))*out.height];};
    let drag=-1;const strokes=[];
    function paint(){
      g.clearRect(0,0,c.width,c.height);g.drawImage(c,0,0);const r=out.width/out.clientWidth;
      g.lineWidth=2*r;g.strokeStyle='#771c3a';g.fillStyle='#ffc57e';
      if(!isFace){
        const mask=Portrait.mask(c,pts,strokes);
        g.globalAlpha=.45;g.drawImage(mask,0,0);g.globalAlpha=1;
        g.beginPath();for(const p of pts)g.lineTo(...p);g.closePath();g.stroke();
      }
      for(const p of pts){g.beginPath();g.arc(...p,(isFace?7:3)*r,0,Math.PI*2);g.fill();g.stroke();}
    }
    paint();
    out.onpointerdown=e=>{
      out.setPointerCapture(e.pointerId);
      const p=point(e);if(isFace){
        if(!pts.length)return;
        const distances=pts.map(([x,y])=>Math.hypot(x-p[0],y-p[1]));
        drag=distances.indexOf(Math.min(...distances));pts[drag]=p;
      }else{
        const tool=$('#ws-instrument').value;
        if(tool==='polygon'){pts.push(p);drag=0;}
        else{strokes.push({points:[p],size:Math.max(2,Math.min(300,+$('#ws-size').value)),erase:tool==='erase'});drag=1;}
      }
      paint();
    };
    out.onpointermove=e=>{
      if(drag<0)return;
      const p=point(e);
      if(isFace)pts[drag]=p;
      else if(drag===1)strokes.at(-1).points.push(p);
      else if(Math.hypot(p[0]-pts.at(-1)[0],p[1]-pts.at(-1)[1])>out.width/150)pts.push(p);
      paint();
    };
    out.onlostpointercapture=out.onpointerup=()=>drag=-1;
    if(isFace){
      $('#ws-lasso').onclick=action(()=>editImage(false));$('#ws-skip').onclick=closeModal;
      const go=$('#ws-separate');go.disabled=true;msg('Ищу ориентиры лица…');
      const {anchors,detected}=await Portrait.detect(c);
      const saved=l.name==='Оригинал'?S.project.portrait?.anchors:null;
      if(Array.isArray(saved)&&saved.length===3&&saved.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)))anchors.splice(0,3,...clone(saved));
      if(!out.isConnected)return;
      pts.push(...anchors);paint();go.disabled=false;
      msg(detected?'Ориентиры найдены. Проверьте точки.':'Используется шаблон. Уточните положение трёх точек.');
      go.onclick=action(()=>fromAnchors(c,pts,l.name,false,detected,$('#ws-matte').checked));
    }else{
      $('#ws-undo-point').onclick=()=>{if(strokes.length)strokes.pop();else pts.pop();paint();};
      $('#ws-finish-cut').onclick=action(async()=>{
        const {original,part}=await Portrait.cut(l,img,pts,$('#ws-keep').checked,$('#ws-part').value.trim(),strokes,+$('#ws-edge').value);
        assertSame(id,revision);if(!out.isConnected||!$('#dialog').open)return;
        change(()=>{l.asset=original;S.project.layers.splice(S.project.layers.indexOf(l)+1,0,part);S.layer=part.id;});
        closeModal();await loadImages();draw();await save();
      });
    }
  }

  async function analyze(){
    await save();
    return api('assembly/analyze',{project_id:S.project.id});
  }
  async function mapping(){
    const info=await analyze(),p=S.project,id=p.id,revision=S.revision;
    const options=role=>Object.entries(info.labels).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===role?'selected':'')+'>'+esc(v)+'</option>').join('');
    view('Разметка и сборка','<div class="ws-config"><section><div class="ws-row"><input id="ws-search" type="search" placeholder="Поиск по слоям и группам"><span id="ws-count"></span></div><div class="ws-list">'+
      info.layers.map((l,i)=>{
        const item=p.layers[i],protectedPart=Avatar.protect(item,p)||item.mask_only;
        return '<label data-part="'+i+'"><img loading="lazy" alt="" src="/assets/'+esc(item.asset)+'"><span>'+esc(l.name)+'<small>'+esc(protectedPart?'Есть привязки или фиксация':l.group||l.variant)+'</small></span><select aria-label="Роль '+esc(l.name)+'" '+(protectedPart?'disabled':'')+'>'+options(l.role)+'</select></label>';
      }).join('')+'</div></section><aside><b>Создать в копии</b>'+
      (info.variants.length?'<select aria-label="Комплект" id="ws-variant">'+info.variants.map(v=>'<option>'+esc(v)+'</option>').join('')+'</select>':'')+
      Object.entries(modules).map(([k,v])=>'<label><input type="checkbox" data-module="'+k+'" checked> '+v+'</label>').join('')+
      '<label>Поворот <output id="ws-deg">22°</output><input type="range" id="ws-angle" min="5" max="35" value="22"></label><button id="ws-build" class="primary">Собрать копию</button><button id="ws-roles">Сохранить только роли</button><button id="ws-eyes" class="quiet">Мастер глаз</button></aside></div>');
    const rows=$$('[data-part]');
    const read=()=>Object.fromEntries(rows.filter(r=>!$('select',r).disabled).map(r=>[info.layers[+r.dataset.part].id,$('select',r).value]));
    function filter(){
      const query=$('#ws-search').value.toLowerCase(),variant=$('#ws-variant')?.value;
      for(const r of rows){
        const l=info.layers[+r.dataset.part];r.hidden=!!(l.variant&&variant&&variant!==l.variant)||!(l.name+' '+l.group).toLowerCase().includes(query);
      }
      $('#ws-count').textContent=rows.filter(r=>!r.hidden).length+' из '+rows.length;
    }
    $('#ws-search').oninput=filter;if($('#ws-variant'))$('#ws-variant').onchange=filter;filter();
    $('#ws-angle').oninput=e=>$('#ws-deg').textContent=e.target.value+'°';
    $('#ws-roles').onclick=action(async()=>{
      assertSame(id,revision);const roles=read();
      change(()=>p.layers.forEach(l=>{if(Object.hasOwn(roles,l.id))l.role=roles[l.id];}));await save();closeModal();
    });
    $('#ws-eyes').onclick=action(openAssembly);
    $('#ws-build').onclick=action(async()=>{
      assertSame(id,revision);msg('Создаю копию и проверяю движения…');
      const opts={roles:read(),variant:$('#ws-variant')?.value,degrees:+$('#ws-angle').value,modules:$$('[data-module]:checked').map(b=>b.dataset.module)};
      summary(await assemble(info,opts,true));
    });
    function feedback(){
      const chosen=$('#ws-variant')?.value,active=info.layers.filter(l=>!l.variant||l.variant===chosen);
      const values=active.map(l=>readMap[l.id]??l.role);
      const need=info.roles.filter(r=>r.required).map(r=>r.key);
      if(!values.includes('inside'))need.push('inside');
      if(!values.includes('mouth'))need.push('mouth');
      const missing=need.filter(k=>!values.includes(k));
      const duplicates=[...new Set(values.filter((v,i)=>need.includes(v)&&values.indexOf(v)!==i))];
      const names=keys=>keys.map(k=>info.labels[k]).join(', ');
      msg([missing.length?'Не хватает деталей — '+names(missing):'',duplicates.length?'Повторы — '+names(duplicates):''].filter(Boolean).join('. ')||'Уже настроенные и зафиксированные слои сохранят свои привязки.');
    }
    let readMap=read();
    for(const r of rows)$('select',r).onchange=()=>{readMap=read();feedback();};
    if($('#ws-variant'))$('#ws-variant').onchange=()=>{filter();feedback();};
    feedback();
  }
  function poses(p,extra={}){
    const range=(q,t)=>q.default+t*(t>0?q.max-q.default:q.default-q.min);
    const poses=[];
    for(let y=2;y>=-2;y--)for(let x=-2;x<=2;x++){
      const parameters=p.parameters.map(q=>({...q,value:q.id==='ParamAngleX'?range(q,x/2):q.id==='ParamAngleY'?range(q,y/2):extra[q.id]??q.default}));
      const pose={...p,parameters};
      const world=Rig.evaluator(pose);
      const layers=p.layers.filter(l=>l.visible&&Rig.opacity(l,parameters)>.01);
      const issues=EditorOps.diagnostics({...pose,layers},world);
      poses.push({x,y,pose,issues});
    }
    return poses;
  }
  function report(p){
    const bound=EmotionPresets.bound(p);
    const missing=['ParamAngleX','ParamAngleY','ParamAngleZ','ParamEyeLOpen','ParamEyeROpen','ParamEyeBallX','ParamEyeBallY','ParamMouthOpenY','ParamMouthForm','ParamBreath'].filter(id=>!bound.has(id));
    const defects=poses(p).filter(v=>v.issues.length).map(({x,y,issues})=>({x,y,issues}));
    return {missing,defects,...(p.assembly?.template==='atlas-v1'?{parts:StreamRig.inspect(p)}:{}),layers:p.layers.length,channels:bound.size,expressions:p.expressions?.length||0,clips:Object.keys(p.clips||{}).length};
  }
  async function assemble(info,opts,commit,job){
    const id=S.project.id,revision=S.revision;
    if(opts.variant&&!info.variants.includes(opts.variant))throw Error('Неизвестный комплект.');
    if(opts.modules&&(!Array.isArray(opts.modules)||opts.modules.some(k=>!Object.hasOwn(modules,k))))throw Error('Проверьте список модулей.');
    if(Object.keys(opts.roles||{}).some(k=>!info.layers.some(l=>l.id===k)))throw Error('Слой не найден.');
    const {project,notes,completed}=Avatar.build(S.project,info,opts);
    if(job)project.assembly.request_id=job;
    const details={...report(project),notes,completed};
    if(commit){
      await save();assertSame(id,revision);
      const saved=await api('save-copy',{project,keep_name:true});
      assertSame(id,revision);S.tab='model';S.physicsPreview=true;await adopt(saved);
      details.project_id=saved.id;
    }
    return details;
  }
  function summary(r){
    view('Сборка сохранена',(S.project.assembly?.template==='atlas-v1'?'<canvas class="ws-portrait" width="320" height="372"></canvas>':'')+'<h3>'+esc(S.project.name)+'</h3><div class="ws-steps">'+[r.layers+' слоёв',r.channels+' каналов',r.expressions+' эмоций',r.clips+' '+(['клипов','клип','клипа','клипа','клипа'][r.clips]||'клипов')].map(s=>'<span>'+s+'</span>').join('')+'</div>'+
      '<p>'+r.defects.length+' из 25 ракурсов с ошибками сетки. Проверьте края рисунка и перекрытия визуально.</p>'+
      (r.missing.length?'<p>Без привязки · '+esc(r.missing.join(', '))+'</p>':'')+
      r.notes.map(s=>'<p>'+esc(s)+'</p>').join('')+'<div class="ws-row"><button id="ws-play" class="primary">Репетиция</button><button id="ws-review">25 ракурсов</button><button id="ws-stream">В плеер</button><button id="ws-edit">В редактор</button></div>');
    const thumb=$('.ws-portrait');
    if(thumb&&renderer){
      const p=S.project;
      thumb.getContext('2d').drawImage(renderer.render(p,S.images,Rig.evaluator(p),StageLight.frame(p,S.images)),0,0,p.width,p.width*372/320,0,0,320,372);
    }
    $('#ws-play').onclick=()=>{closeModal();play();};
    $('#ws-stream').onclick=()=>{closeModal();PerformanceRig.player(true);};
    $('#ws-review').onclick=action(check);
    $('#ws-edit').onclick=closeModal;
  }
  // Flood exterior transparency. Enclosed regions can be gaps or intentional cutouts.
  function holes(canvas){
    const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    const a=g.getImageData(0,0,w,h).data,queue=new Int32Array(w*h),seen=new Uint8Array(w*h);
    const found=[];
    for(let i=0;i<seen.length;i++){
      if(seen[i]||a[i*4+3]>35)continue;
      let edge=false,n=0,x0=w,x1=0,y0=h,y1=0;
      const add=k=>{if(!seen[k]&&a[k*4+3]<=35){seen[k]=1;queue[n++]=k;}};
      add(i);
      for(let j=0;j<n;j++){
        const k=queue[j],x=k%w,y=Math.floor(k/w);
        if(!x||!y||x===w-1||y===h-1)edge=true;
        x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
        if(x)add(k-1);if(x<w-1)add(k+1);if(y)add(k-w);if(y<h-1)add(k+w);
      }
      if(!edge&&n>=7)found.push([x0,y0,x1-x0+1,y1-y0+1]);
    }
    return found;
  }
  let scanId=0;
  async function check(){
    stopPoseSweep();
    const p=S.project,revision=S.revision,bound=EmotionPresets.bound(p);
    const tests=[['Нейтраль',{}],['Моргание',{ParamEyeLOpen:0,ParamEyeROpen:0}],['Речь',{ParamMouthOpenY:1}],...(p.expressions||[]).map(e=>[e.name,e.values])];
    view('Проверка поворотов','<div class="ws-audit"><div id="ws-grid"></div><aside><label>Выражение<select id="ws-test">'+tests.map(([name],i)=>'<option value="'+i+'">'+esc(name)+'</option>').join('')+'</select></label><div id="ws-result"></div><p>По горизонтали — поворот, по вертикали — подъём головы. Нажмите на ракурс, чтобы открыть его в редакторе.</p><p>Красная рамка — переворот или сжатие треугольников. Янтарный круг — замкнутый просвет. Он может быть частью рисунка. Проверьте внешний контур вручную.</p></aside></div>');
    async function scan(){
      const token=++scanId,root=$('#ws-grid'),v=$('#ws-test').value;let gaps=0;
      root.replaceChildren();
      const test=tests[+v][1],extra={},blend=p.expressions?.[+v-3]?.blends||{};
      for(const q of p.parameters)if(Object.hasOwn(test,q.id)){
        const value=test[q.id];
        extra[q.id]=Math.max(q.min,Math.min(q.max,blend[q.id]==='Add'?q.default+value:blend[q.id]==='Multiply'?q.default*value:value));
      }
      const all=poses(p,extra),bad=all.filter(o=>o.issues.length);
      $('#ws-result').textContent=(!bound.has('ParamAngleX')||!bound.has('ParamAngleY')?'Не обе оси головы настроены. ':'')+'Проблемных ракурсов — '+bad.length+' из 25.';
      const face=p.layers.find(l=>l.visible&&((l.role??'')==='face'||(!l.role&&HeadTurn.classify(l.name)==='face')));
      const rect=face?HeadTurn.bounds(Rig.evaluator(p)(face)):null;
      const size=rect?Math.max(rect[2],rect[3])*1.65:Math.max(p.width,p.height),cx=rect?rect[0]+rect[2]/2:p.width/2,cy=rect?rect[1]+rect[3]*.46:p.height/2;
      for(const {pose,x,y,issues} of all){
        if(token!==scanId||!root.isConnected||!$('#dialog').open||$('#ws-test').value!==v||p!==S.project)return;
        const b=document.createElement('button'),c=document.createElement('canvas');c.width=c.height=200;
        b.title='X '+x*50+'% · Y '+y*50+'% '+issues.map(i=>i.name).join(', ');b.setAttribute('aria-label',b.title);
        b.classList.toggle('fault',!!issues.length);b.append(c);root.append(b);
        const world=Rig.evaluator(pose),img=renderer.render(pose,S.images,world,StageLight.frame(pose,S.images));
        c.getContext('2d').drawImage(img,(cx-size/2)*img.width/p.width,(cy-size/2)*img.height/p.height,size*img.width/p.width,size*img.height/p.height,0,0,200,200);
        const ctx=c.getContext('2d'),open=holes(c);
        if(open.length){gaps++;b.title+=' · возможный просвет';}
        ctx.lineWidth=3;ctx.strokeStyle='#ffb54e';
        for(const [x0,y0,w,h] of open){
          ctx.beginPath();ctx.arc(x0+w/2,y0+h/2,Math.hypot(w,h)/2+4,0,Math.PI*2);ctx.stroke();
        }
        if(root.children.length===25)$('#ws-result').textContent+=' С просветами — '+gaps+'.';
        b.onclick=()=>{assertSame(p.id,revision);closeModal();S.keyMode=S.comboMode=false;S.tab='model';
          change(()=>{p.parameters.forEach((q,i)=>q.value=pose.parameters[i].value);if(issues.length){S.layer=issues[0].id;S.tool='mesh';$('#show-mesh').checked=true;}});
        };
        if(root.children.length%3===0)await new Promise(requestAnimationFrame);
      }
    }
    const run=()=>scan().catch(e=>msg(e.message,true));$('#ws-test').onchange=run;run();
  }
  async function remote(args){
    if(S.drag||S.conflict||S.sweeping)throw Error('Завершите редактирование.');
    if(args.operation==='check')return report(S.project);
    if(args.operation==='portrait'){
      if($('#dialog').open||S.dirty||args.revision!==S.project._revision)throw Error('Закройте диалог и проверьте версию проекта.');
      const source=S.project,revision=S.revision;
      const l=source.layers.find(l=>l.id===args.layer_id);
      if(!l)throw Error('Укажите слой с портретом.');
      const c=Portrait.prepare(S.images.get(l.asset));
      const {anchors,detected}=await Portrait.detect(c);
      const manual=args.anchors;
      if(manual&&(!Array.isArray(manual)||manual.length!==3||manual.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1))))throw Error('Нужны три пары координат от 0 до 1.');
      const positions=manual?manual.map(([x,y])=>[x*c.width,y*c.height]):anchors;
      const result={anchors:positions.map(([x,y])=>[x/c.width,y/c.height]),detected};
      if(!args.commit)return result;
      const flat=await Portrait.separate(c,positions,l.name,true);
      flat.portrait={anchors:positions,detected,matte:true};
      if(source.attribution)flat.attribution=source.attribution;
      const info={layers:flat.layers,labels:Object.fromEntries(flat.layers.map(l=>[l.role,l.name]))};
      const r=Avatar.build(flat,info,{degrees:16});
      assertSame(source.id,revision);
      const saved=await api('save-copy',{project:r.project,keep_name:true});
      assertSame(source.id,revision);await adopt(saved);
      return {...result,project_id:saved.id,...report(S.project)};
    }
    if(args.operation==='preview'){
      const id=args.expression_id,e=id&&S.project.expressions.find(v=>v.id===id);
      if(id&&!e)throw Error('Выражение не найдено.');
      const params=args.values||{},test={...params};
      for(const q of S.project.parameters)if(!Object.hasOwn(test,q.id)&&e&&Object.hasOwn(e.values,q.id)){
        const v=e.values[q.id],mode=e.blends?.[q.id];
        test[q.id]=mode==='Add'?q.default+v:mode==='Multiply'?q.default*v:v;
      }
      const p=S.project;
      if(Object.keys(params).some(k=>!p.parameters.some(q=>q.id===k&&Number.isFinite(params[k])&&params[k]>=q.min&&params[k]<=q.max)))throw Error('Проверьте значения параметров.');
      const pose={...p,parameters:p.parameters.map(q=>({...q,value:Math.max(q.min,Math.min(q.max,test[q.id]??q.default))}))};
      const world=Rig.evaluator(pose);
      const scene=renderer.render(pose,S.images,world,StageLight.frame(pose,S.images));
      const out=document.createElement('canvas'),k=Math.min(1,640/Math.max(scene.width,scene.height));
      out.width=scene.width*k;out.height=scene.height*k;out.getContext('2d').drawImage(scene,0,0,out.width,out.height);
      return {png:out.toDataURL().split(',')[1],issues:EditorOps.diagnostics(pose,world)};
    }
    if(args.operation==='parts')return {...await analyze(),revision:S.project._revision,protected_ids:S.project.layers.filter(l=>Avatar.protect(l,S.project)||l.mask_only).map(l=>l.id)};
    if(args.operation==='correct'){
      const p=S.project;
      if($('#dialog').open||S.dirty||args.revision!==p._revision)throw Error('Проверьте версию проекта и закройте диалог.');
      const l=p.layers.find(l=>l.id===args.layer_id);
      if(!l||l.mask_only||[l,...Rig.chain(l,p)].some(n=>n.locked))throw Error('Слой не найден или зафиксирован.');
      const pair=['ParamAngleX','ParamAngleY'],values=[args.x,args.y];
      const params=p.parameters.map(q=>({...q,value:pair.includes(q.id)?values[pair.indexOf(q.id)]:q.default}));
      if(!pair.every(id=>params.some(q=>q.id===id&&Number.isFinite(q.value)&&q.value>=q.min&&q.value<=q.max)))throw Error('Выберите допустимый поворот X и Y.');
      if(!Array.isArray(args.offsets)||!args.offsets.length||args.offsets.length>l.vertices.length)throw Error('Укажите поправки вершин.');
      const seen=new Set();
      for(const item of args.offsets){
        if(!Array.isArray(item)||item.length!==3||!Number.isInteger(item[0])||!l.vertices[item[0]]||seen.has(item[0])||!item.slice(1).every(n=>Number.isFinite(n)&&Math.abs(n)<=Math.max(p.width,p.height)/4))throw Error('Проверьте номера вершин и смещения.');
        seen.add(item[0]);
      }
      const local=clone(l);local.combinations??=[];
      let c=local.combinations.find(k=>k.parameters.every(id=>pair.includes(id)));
      if(!c){
        if(local.combinations.length>=10)throw Error('Заполнены сочетания параметров.');
        c={parameters:pair,keys:[]};local.combinations.push(c);
      }
      const at=c.parameters.map(k=>values[pair.indexOf(k)]);
      let key=c.keys.find(k=>k.values.every((v,i)=>v===at[i]));
      if(!key){
        if(c.keys.length>=100)throw Error('Заполнены ключи сочетания.');
        key={values:at,delta:Rig.combinationDelta(local,params,c)};c.keys.push(key);
      }
      const posed={...p,parameters:params,layers:[local]},before=Rig.evaluator(posed)(local);
      for(const [i,dx,dy] of args.offsets){
        const [x,y]=before[i],a=Rig.toLocal(local,[x,y],posed),b=Rig.toLocal(local,[x+dx,y+dy],posed);
        key.delta[i][0]+=b[0]-a[0];key.delta[i][1]+=b[1]-a[1];
      }
      const issues=EditorOps.diagnostics(posed);
      if(args.commit===true){
        if(issues.length)throw Error('Поправка оставляет сжатые или перевёрнутые треугольники.');
        change(()=>l.combinations=local.combinations);await save();
      }
      return {revision:p._revision,layer_id:l.id,changed_vertices:seen.size,issues,committed:args.commit===true};
    }
    if(args.operation==='mesh'){
      const p=S.project,l=p.layers.find(n=>n.id===args.layer_id);
      if(!l)throw Error('Слой не найден.');
      const pose={...p,parameters:p.parameters.map(q=>({...q,value:q.id==='ParamAngleX'?args.x:q.id==='ParamAngleY'?args.y:q.default}))};
      if(pose.parameters.some(q=>!Number.isFinite(q.value)||q.value<q.min||q.value>q.max))throw Error('Проверьте X и Y.');
      return {id:l.id,revision:p._revision,vertices:Rig.evaluator(pose)(l),triangles:l.triangles,width:p.width,height:p.height};
    }
    if(args.operation==='build'){
      if(args.commit&&($('#dialog').open||S.dirty||args.revision!==S.project._revision))throw Error('Закройте диалог и проверьте версию через avatar_parts.');
      return assemble(await analyze(),args,args.commit===true);
    }
    throw Error('Неизвестное действие.');
  }
  function init(){
    PerformanceRig.init();
    const params=new URLSearchParams(location.search);
    if(params.has('player')){PerformanceRig.player(true);return;}
    if(!params.has('wizard')&&!params.has('editor')&&!localStorage.getItem('workshop.seen')&&S.settings.demo?.initial_id===S.project.id){
      localStorage.setItem('workshop.seen','1');
      toast('Открыт «Посох дождя». Для просмотра выберите «Анимация» и нажмите ▶.');
      return;
    }
    if(params.has('wizard')||(!localStorage.getItem('workshop.seen')&&!params.has('editor'))){
      start();localStorage.setItem('workshop.seen','1');
    }
  }
  return {start,init,remote,check,report,poses,editImage,mapping,updatePSD};
})();
