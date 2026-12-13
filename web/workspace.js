'use strict';
const Workspace=(()=>{
  function sync(){
    const tab=S.tab,main=({ai:'drawing',mimic:'animation'})[tab]||tab;
    for(const b of $$('.workspace-tabs button')){
      b.classList.toggle('active',b.dataset.tab===main);
      b.setAttribute('aria-pressed',String(b.dataset.tab===main));
    }
    for(const [selector,key] of [['#go-art','drawing'],['#go-clips','animation'],['[data-tab=ai]','ai'],['[data-tab=mimic]','mimic']])
      $(selector).setAttribute('aria-pressed',String(key===tab));
    if(['mesh','insert'].includes(S.tool)||S.keyMode)$('#show-links').checked=false;
    const links=StudioLinks.enabled();
    $('.app').classList.toggle('showing-links',links);
    if(tab!=='model')$('#movement-tools').open=false;
  }
  async function guide(){
    const data=await api('mcp-setup');
    modal('Управление через MCP',`<section class="mcp-setup">
      <h3>Подключить ИИ к этому редактору</h3>
      <ol><li>Оставьте «Лицедей» открытым. ${data.installed?'Сервер MCP установлен.':'Подготовьте Python по инструкции ниже.'}</li>
      <li>Выберите формат и скопируйте конфигурацию в клиент. Если имя <code>litsedey</code> занято другим редактором, используйте отдельное имя. Перезапустите подключение.</li>
      <li>Попросите ИИ вызвать <code>list_editors</code> и <code>editor_capabilities</code>, затем выбрать нужное окно и проект.</li></ol>
      <label class="mcp-options">Формат настроек<select id="mcp-type"><option value="json">JSON · mcpServers</option><option value="codex">Codex · config.toml</option></select></label>
      <textarea id="mcp-config" rows="8" readonly aria-label="Конфигурация MCP">${esc(JSON.stringify(data.config,null,2))}</textarea>
      <button class="primary" id="copy-mcp">Скопировать конфигурацию</button>
      <p class="hint">Подключайте только доверенный клиент. Он сможет менять модель, сохранять проект и управлять персонажем в эфире.</p>
      <details><summary>Примеры запросов к ИИ</summary>
        <p>«Собери новую Вегу в полный рост. Сначала покажи план. Сохрани в отдельном проекте, проверь движения и предложи клип для приветствия».</p>
        <p>«Покажи доступные клипы и эмоции. На пять секунд включи улыбку и короткий кивок. Затем верни управление камере».</p>
        <p>«Если голова опущена и оба глаза закрыты, покажи над головой облако с буквами Z. Проверь правило перед сохранением».</p></details>
      <details><summary>Установка, эфир и список команд</summary><pre>${esc(data.instructions)}</pre></details>
    </section>`,{keepPlaying:true});
    $('#mcp-type').onchange=e=>{
      const item=data.config.mcpServers.litsedey;
      $('#mcp-config').value=e.target.value==='json'?JSON.stringify(data.config,null,2):
        '[mcp_servers.litsedey]\ncommand = '+JSON.stringify(item.command)+'\nargs = '+JSON.stringify(item.args);
      $('#copy-mcp').textContent='Скопировать конфигурацию';
    };
    $('#copy-mcp').onclick=async e=>{
      const b=e.currentTarget,field=$('#mcp-config');field.focus();field.select();
      try{await navigator.clipboard.writeText(field.value)}catch{
        if(!document.execCommand('copy')){b.textContent='Нажмите ⌘C, чтобы скопировать';return}
      }
      b.textContent='Скопировано';
    };
  }
  function exportOptions(){
    const group=items=>`<div class="export-grid">${items.map(([kind,title,sub,ext])=>`<button class="export-option" data-export="${kind}"><span><strong>${title}</strong><small>${sub}</small></span><span class="export-ext">${ext} ↗</span></button>`).join('')}</div>`;
    const clips=Object.keys(S.project.clips||{});
    return group([
      ['bundle','Продолжить в «Лицедее»','Проект со всеми ресурсами, настройками и клипами','.l2dstudio.zip'],
      ['png','Текущая поза','Персонаж на прозрачном фоне','.png'],
      ['psd','Слои для Cubism','Исходная форма и прозрачные слои','.psd']])+
      `<section class="runtime-export"><h3>Live2D и VTube Studio</h3>${S.settings.psd2live?
      '<p class="hint">PSD2Live заново строит риг по слоям. Сетки, привязки, ключи и триггеры «Лицедея» не переносятся. Проверьте движения после распаковки.</p>'+group([
        ['vtube-studio','Для VTube Studio','Папка модели с файлом .model3.json','ZIP'],
        ['moc3','Модель для приложений','Файл .moc3, описание модели и текстуры','ZIP'],
        ['cmo3','Редактировать в Cubism','Экспериментальная сборка','.cmo3 в ZIP']]):
      '<p>Для сборки модели установите PSD2Live и перезапустите сервис. Слои можно перенести через PSD.</p>'}</section>
      <details class="other-tools"><summary>Отдельные анимации и выражения</summary>
      <p class="hint">В целевой модели должны совпадать идентификаторы и диапазоны параметров.</p>
      ${clips.length?`<label class="mcp-options">Какой клип экспортировать<select id="clip-export"><option value="">Текущая шкала времени</option>${clips.filter(n=>n!==S.project.active_clip).map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></label>`:''}${group([
        ['motion','Анимация','Значения на шкале времени','.motion3.json'],
        ['baked-motion','Анимация с физикой','Пружины записываются в ключи','.motion3.json'],
        ['expression','Выражение','Текущие значения параметров','.exp3.json']])}</details>
      <div id="export-result" aria-live="polite"></div>`;
  }
  function init(){
    $('#folder-new').onclick=()=>LayerFolders.dialog();
    $('#show-links').onchange=e=>{
      if(e.target.checked){
        stop();S.tool='move';S.keyMode=S.comboMode=false;$('#show-mesh').checked=false;
        Theatre.showPane('layer');Theatre.resetZoom();fit();
      }
      $('#inspector').scrollTop=0;render();
    };
    $('#go-clips').onclick=()=>$('[data-tab=animation]').click();
    $('#go-art').onclick=()=>$('[data-tab=drawing]').click();
    $('#react-settings').onclick=()=>Reactions.open();
    $('#mcp-guide').onclick=safely(guide);
    const menu=$('#movement-tools');
    $('#model-bones').onclick=safely(()=>{menu.open=false;bonesDialog()});
    $('#model-physics').onclick=safely(()=>{menu.open=false;physicsDialog()});
    document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))menu.open=false});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')menu.open=false});
  }
  return {sync,init,exportOptions};
})();
