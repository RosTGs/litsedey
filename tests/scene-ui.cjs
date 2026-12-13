// Optional WebKit/Chromium regression. Use PYTHON=.venv/bin/python node tests/scene-ui.cjs
// with Playwright available. This process only touches a new, temporary library.
const assert=require('node:assert/strict');
const {execFileSync,spawn}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const {join,resolve}=require('node:path');

async function run(){
  const engine=process.env.ENGINE||'webkit',client=require('playwright')[engine];
  const cwd=resolve(__dirname,'..'),dir=mkdtempSync(join(tmpdir(),'litsedey-scene-'));
  const opts={cwd,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}};
  const python=process.env.PYTHON||'python3';
  let server,browser;
  try{
    execFileSync(python,['-c',`
from pathlib import Path
import sys
sys.path.insert(0,'vendor')
from PIL import Image
from studio.model import new_project,mesh_layer
from studio.storage import Store
d=Path(sys.argv[1])
store=Store(d)
def texture(name,col):
    img=Image.new('RGBA',(128,128),tuple(col)+(255,))
    img.save(d/(name+'.png'))
    return store.put_image(img)
art=texture('art',(180,180,180))
normal=texture('up',(128,255,128))
texture('left',(0,128,128))
p=new_project('Тест сцены',256,256)
p['layers']=[dict(mesh_layer('Тестовый слой',art,(64,64,128,128),2),normal_asset=normal)]
store.save(p)
(d/'id').write_text(p['id'])
`,dir],opts);
    server=spawn(python,['server.py','--no-seed','--port','0','--data',dir,
      '--config',join(dir,'config.json')],{...opts,stdio:['ignore','pipe','inherit']});
    const url=await new Promise((ok,fail)=>{
      server.on('error',fail);
      server.on('exit',code=>fail(Error('Server exited: '+code)));
      server.stdout.on('data',data=>{
        const m=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
        if(m)ok(m[0]);
      });
    });
    browser=await client.launch({executablePath:process.env.BROWSER_PATH,
      args:engine==='chromium'?['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']:[]});
    await exercise(browser,url,dir);
  }finally{
    await browser?.close();
    if(server?.pid&&server.exitCode===null){
      const ended=once(server,'exit');
      server.kill();await ended;
    }
    rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});

async function exercise(browser,url,dir){
  const page=await browser.newPage({viewport:{width:1366,height:850}});
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{}}}));
  const failures=[];
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>{console.warn(e);failures.push(e.message)});
  page.on('response',r=>{if(r.status()>=400&&!r.url().includes('favicon'))failures.push([r.status(),r.url()])});
  const click=selector=>page.locator(selector).click();
  const id=readFileSync(join(dir,'id'),'utf8');
  await page.goto(url+'/?editor=1#project='+id);
  await page.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
  console.log('Engine',await page.evaluate(()=>renderer.mesh.constructor.name));
  await click('[data-tab="capture"]');
  if(!await page.locator('#lighting-controls').evaluate(el=>el.open))await click('#lighting-controls > summary');
  await click('#scene-duet');
  assert.equal(await page.locator('#scene-sources button').count(),2);
  assert.equal(await page.evaluate(()=>S.project.scene.lights[0].azimuth),-64);
  await click('#scene-sources [data-source="1"]');
  await page.locator('#scene-directions').click({position:{x:50,y:45}});
  assert.equal(await page.evaluate(()=>S.project.lighting.azimuth),0);
  assert.notEqual(await page.evaluate(()=>S.project.scene.lights[0].azimuth),-64);
  await click('#scene-add');await click('#scene-add');
  assert.equal(await page.locator('#scene-add').isDisabled(),true);
  await click('#scene-remove');
  assert.equal(await page.evaluate(()=>S.project.scene.lights.length),2);
  await click('#scene-character-normals');
  assert.equal(await page.evaluate(()=>StageLight.frame(S.project,S.images)===null),true);
  await click('#scene-character-normals');
  await click('[data-scene-tab="background"]');
  await page.selectOption('#scene-bg-mode','color');
  await click('#scene-obs');
  assert.deepEqual(await page.evaluate(()=>{
    const p=S.project,scene=renderer.render(p,S.images,Rig.evaluator(p),null);
    const out=StageLight.compose(scene,p,S.images);
    return [...out.getContext('2d').getImageData(10,10,1,1).data];
  }),[58,25,48,255]);
  await page.setInputFiles('#scene-image',join(dir,'art.png'));
  await page.waitForFunction(()=>S.project.scene.asset);
  await page.setInputFiles('#scene-normal',join(dir,'left.png'));
  await page.waitForFunction(()=>S.project.scene.normal_asset);
  const samples=await page.evaluate(()=>{
    const p=S.project,source=S.images,layer=p.layers[0],pose=Rig.evaluator(p);
    const original=JSON.stringify(p);
    const red={azimuth:0,elevation:90,intensity:1,softness:1,color:'#ff0000',enabled:true};
    const blue={...red,azimuth:-90,elevation:0,color:'#0000ff'};
    StageLight.audition({lighting:{...red,ambient:0},scene:{lights:[blue]}});
    const frame=StageLight.frame(p,source);
    const canvas=renderer.render(p,source,pose,frame);
    const material=frame.material(layer,pose(layer));
    const sw=StageLight.software(layer,source.get(layer.asset),material,frame);
    const read=(c,x=10,y=10)=>{
      const sample=document.createElement('canvas'),g=sample.getContext('2d');
      g.drawImage(c,x,y,1,1,0,0,1,1);
      return [...g.getImageData(0,0,1,1).data];
    };
    const obs=StageLight.compose(canvas,p,source);
    const result={art:read(obs,145,133),normal:read(obs),software:read(sw)};
    StageLight.audition({scene:{backgroundNormals:false}});
    result.flat=read(StageLight.compose(canvas,p,source));
    StageLight.audition({scene:{obsBackground:false}});
    result.transparent=read(StageLight.compose(canvas,p,source));
    StageLight.audition(null);
    result.untouched=JSON.stringify(p)===original;
    return result;
  });
  console.log(samples);
  for(const name of ['art','software']){
    assert.ok(samples[name][0]>=175&&samples[name][1]<5&&samples[name][2]<5);
  }
  assert.ok(samples.normal[0]<5&&samples.normal[1]<5&&samples.normal[2]>=175);
  assert.deepEqual(samples.flat,[180,180,180,255]);
  assert.equal(samples.transparent[3],0);
  assert.equal(samples.untouched,true);
  // Neighbouring UV islands use one continuous surface. A separate oval for
  // each piece causes a visible, straight lighting boundary across the art.
  const seams=await page.evaluate(()=>{
    const p=S.project,layer=p.layers[0];
    return [['Белые корни','Чёлка'],['Горловина','Ткань'],['Рукав','Предплечье']].map(names=>{
      const layers=names.map((name,i)=>({...layer,name,id:'part'+i,normal_asset:undefined,
        vertices:layer.vertices.map(([x,y])=>[x,y+128*i-64])}));
      const test={...p,layers},lighting=StageLight.frame(test,S.images);
      const greens=layers.map((l,i)=>{
        const c=lighting.material(l,l.vertices).map;
        return c.getContext('2d').getImageData(c.width/2,i?0:c.height-1,1,1).data[1];
      });
      return Math.abs(greens[0]-greens[1]);
    });
  });
  assert.ok(seams.every(n=>n<5),seams.join(','));
  await click('[data-scene-tab="layout"]');
  await page.selectOption('#scene-format','wide');
  await click('#scene-full');
  assert.deepEqual(await page.evaluate(()=>{
    const p=S.project,scene=renderer.render(p,S.images,Rig.evaluator(p),null);
    const out=StageLight.compose(scene,p,S.images);
    return [out.width,out.height];
  }),[1920,1080]);
  // Exercise both program outputs. The browser source must keep its alpha
  // even when a backdrop is visible in the editor and the output window keys green.
  await click('#ws-screen');
  await page.waitForSelector('body.player');
  await click('#ws-obs');
  await click('.obs-setup details > summary');
  const opened=page.waitForEvent('popup');
  await click('#native-output');
  const window=await opened;
  await window.waitForFunction(()=>document.querySelector('canvas')?.width===1920);
  assert.equal(await window.evaluate(()=>document.querySelector('canvas').getContext('2d').getImageData(1,1,1,1).data[3]),255);
  await click('#ws-obs');
  if(await page.isVisible('#ws-share'))await click('#ws-share');
  const obs=await browser.newPage();
  await obs.goto(await page.inputValue('#ws-link'));
  await click('#close-dialog');
  await obs.waitForFunction(()=>{
    const c=document.querySelector('canvas');
    return c.width===1080&&c.getContext('2d').getImageData(1,1,1,1).data[3]===255;
  });
  await click('[data-scene-tab="background"]');
  await click('#scene-obs');
  await obs.waitForFunction(()=>{
    const c=document.querySelector('canvas'),g=c.getContext('2d');
    return g.getImageData(1,1,1,1).data[3]===0&&g.getImageData(540,303,1,1).data[3]===255;
  });
  await window.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==='rgb(0, 255, 0)');
  await click('#ws-obs');
  const stopped=page.waitForResponse(r=>r.url().endsWith('/api/stage')&&!r.request().postDataJSON().frame);
  await click('#ws-end');await stopped;await click('#close-dialog');
  await obs.close();await window.close();
  await click('#ws-screen');

  await page.evaluate(()=>save());
  await page.reload();
  await page.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
  assert.equal(await page.evaluate(()=>S.project.scene.format==='wide'&&S.images.has(S.project.scene.normal_asset)&&S.images.has(S.project.scene.asset)),true);
  assert.deepEqual(failures,[]);
  console.log('Scene OK');
}
