// Optional desktop UI regression test. Run from the repository root with Playwright and
// the project's Python environment: PYTHON=.venv/bin/python node tests/theatre-ui.cjs
// Each run owns a new server, port, settings and library. No camera or network service.
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {mkdtemp,rm,readdir}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const assert=require('node:assert/strict');
const engine=require('playwright')[process.env.ENGINE||'webkit'];

async function check(){
  const root=resolve(__dirname,'..'),dir=await mkdtemp(join(tmpdir(),'litsedey-ui-'));
  const server=spawn(process.env.PYTHON||'python3',[
    'server.py','--no-seed','--port','0','--data',dir,'--config',join(dir,'config.json')
  ],{cwd:root,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','inherit']});
  let browser;
  try{
    const url=await new Promise((ok,fail)=>{
      server.on('error',fail);
      server.on('exit',code=>fail(Error('Server stopped before startup: '+code)));
      server.stdout.on('data',data=>{
        const m=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
        if(m)ok(m[0]);
      });
    });
    browser=await engine.launch({executablePath:process.env.BROWSER_PATH});
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400)errors.push([r.status(),r.url()])});
    const click=selector=>page.locator(selector).click();
    const tab=async id=>{
      if(id==='mimic')await click('[data-tab="animation"]');
      if(id==='ai')await click('[data-tab="drawing"]');
      await click('[data-tab="'+id+'"]');
    };
    const pane=id=>click('[data-pane="'+id+'"]');
    const close=()=>click('#close-dialog');
    const visible=async s=>{await page.locator(s).waitFor({state:'visible'})};
    await page.goto(url+'/?editor=1');
    await visible('#empty-import');
    await tab('animation');
    await click('#project-tools summary');
    await click('#new-project');
    await page.fill('#new-name','Театр');
    await click('#project-form button.primary');
    await page.waitForFunction(()=>S.editorReady&&S.project.name==='Театр');
    await visible('#empty-import');
    assert.equal(await page.isVisible('#expand-preview'),false);
    await page.setInputFiles('#file-input',join(root,'web/brand/icon-256.png'));
    await page.waitForFunction(()=>S.editorReady&&S.project.layers.length===1);
    assert.equal(await page.isVisible('#add-pupil'),false);
    assert.equal(await page.isVisible('#turn-strip'),false);
    await click('#expand-preview');
    await visible('.player-tools #ws-screen');
    await click('#ws-screen');
    await tab('drawing');
    for(const [button,target] of [['draw-map','#ws-search'],['draw-eyes','#assembly-name'],['draw-cut','#ws-finish-cut'],['draw-wizard','#ws-demo']]){
      await click('#'+button);
      await visible(target);
      await close();
    }
    await tab('model');
    await pane('forms');
    await click('#key-mode');
    await pane('mesh');
    await visible('#subdivide-mesh');
    await pane('layer');
    await visible('#layer-name');
    assert.equal(await page.locator('.workspace-tabs button').count(),4);
    await click('#folder-new');
    await page.fill('#folder-name','Аксессуары');
    await click('#folder-take');await click('#folder-form .primary');
    await click('[data-folder="Аксессуары"] .folder-edit');
    await click('#folder-child');
    await page.fill('#folder-name','Чокер');
    await click('#folder-take');await click('#folder-form .primary');
    assert.equal(await page.evaluate(()=>layer().editor_folder),'Аксессуары/Чокер');
    await click('#show-links');await visible('#hide-links');await click('#hide-links');
    await click('#layer-copy');
    assert.equal(await page.locator('[data-layer]').count(),2);
    await click('#undo');
    await page.waitForFunction(()=>S.project.layers.length===1);
    await click('#redo');
    await page.waitForFunction(()=>S.project.layers.length===2);
    for(const width of [1440,1024,760]){
      await page.setViewportSize({width,height:width===760?680:900});
      for(const name of ['drawing','model','mimic','animation','capture','ai']){
        await tab(name);
        assert.equal(await page.locator('.app').getAttribute('data-mode'),name);
        assert.deepEqual(await page.locator('svg use').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('href')).filter(id=>!document.querySelector(id))),[]);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' at '+width);
      }
    }
    await tab('capture');
    await click('#ws-obs');
    await click('.obs-setup summary');
    const [stage]=await Promise.all([page.waitForEvent('popup'),click('#native-output')]);
    await stage.waitForFunction(()=>document.querySelector('canvas')?.width>300);
    assert.equal(await stage.title(),'Лицедей · Сцена');
    assert.equal(await stage.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(0, 255, 0)');
    await stage.close();
    await tab('animation');
    for(const id of ['bone-settings','physics-settings','settings-button']){
      if(id==='settings-button')await click('#project-tools summary');
      await click('#'+id);
      await visible('#dialog[open]');
      await close();
    }
    await click('#react-settings');
    await click('[data-preset="0"]');await click('#tr-apply');
    assert.equal(await page.evaluate(()=>S.project.triggers.length),1);
    await click('#project-tools summary');await click('#mcp-guide');
    assert(await page.locator('#mcp-config').inputValue().then(s=>JSON.parse(s).mcpServers.litsedey.command.endsWith('/python')));
    await close();
    await click('#export-button');
    for(const kind of ['png','bundle']){
      await click('[data-export="'+kind+'"]');
      await visible('#export-result a[download]');
    }
    const files=await readdir(join(dir,'exports'));
    assert(files.some(f=>f.endsWith('.png'))&&files.some(f=>f.endsWith('.zip')));
    assert.deepEqual(errors,[]);
    console.log('Theatre UI OK ('+engine.name()+')');
  }finally{
    try{await browser?.close()}finally{
      if(server.pid&&server.exitCode===null){
        const exited=once(server,'exit');
        server.kill();await exited;
      }
      await rm(dir,{recursive:true,force:true});
    }
  }
}
check().catch(e=>{console.error(e);process.exitCode=1});
