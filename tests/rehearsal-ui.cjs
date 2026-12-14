// Optional Playwright regression, isolated from the user's library and devices.
// PYTHON=.venv/bin/python node tests/rehearsal-ui.cjs
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');

async function run(){
  const cwd=resolve(__dirname,'..'),dir=mkdtempSync(join(tmpdir(),'rehearsal-test-'));
  const opts={cwd,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}};
  const python=process.env.PYTHON||'python3';
  const engine=process.env.ENGINE||'webkit';
  let server,browser;
  try{
    const id=execFileSync(python,['-c',`
import sys
sys.path.insert(0,'vendor')
from PIL import Image
from studio.model import new_project,mesh_layer
from studio.storage import Store
store=Store(sys.argv[1])
store.save(new_project('Без привязки'))
p=new_project('Артикуляция',192,192)
q=mesh_layer('Рот',store.put_image(Image.new('RGBA',(60,40),'red')),(66,76,60,40),2)
q['opacity_keys']={'ParamMouthOpenY':[dict(value=0,opacity=0),dict(value=1,opacity=1)]}
patch=mesh_layer("Квадрат",store.put_image(Image.new("RGBA",(36,36),"red")),(78,78,36,36),1)
p["layers"]=[patch,q]
p['expressions']=[dict(id='closed',key='',mode='toggle',name='Сомнение',values={'ParamMouthOpenY':0})]
store.save(p)
print(p['id'])
`,dir],opts).toString().trim();
    server=spawn(python,['server.py','--no-seed','--port','0','--data',dir,
      '--config',join(dir,'config.json')],{...opts,stdio:['ignore','pipe','inherit']});
    const url=await new Promise((ok,fail)=>{
      server.on('error',fail);server.on('exit',code=>fail(Error('Server exited '+code)));
      server.stdout.on('data',data=>{const m=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m)ok(m[0])});
    });
    browser=await require('playwright')[engine].launch({executablePath:process.env.BROWSER_PATH});
    const pg=await browser.newPage({viewport:{width:1280,height:840}});
    const errors=[];
    pg.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
    pg.setDefaultTimeout(22000);
    await pg.addInitScript(()=>{
      window.fixture={calls:[]};
      Object.defineProperty(navigator,'mediaDevices',{value:{
        async enumerateDevices(){return []},
        async getUserMedia(spec){
          fixture.calls.push(spec);
          if(!spec.audio||spec.video!==false)throw Error('Unexpected camera access');
          const ctx=fixture.ctx=new AudioContext(),out=ctx.createMediaStreamDestination();
          const osc=ctx.createOscillator(),gain=ctx.createGain();
          osc.frequency.value=300;gain.gain.value=.032;
          osc.connect(gain);gain.connect(out);osc.start();await ctx.resume();
          return fixture.stream=out.stream;
        }
      }});
    });
    const click=sel=>pg.locator(sel).click();
    const status=()=>pg.evaluate(()=>({
      error:$('#rehearsal-info').textContent,state:$('#rehearsal-state').textContent,
      recording:Rehearsal.active(),ready:$('#rehearsal-video').readyState
    }));
    const done=()=>pg.waitForFunction(()=>!Rehearsal.active()&&!$('#rehearsal-result').hidden);
    await pg.goto(url+'/?editor=1#project='+id);
    await pg.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
    await click('[data-tab=capture]');
    await click('#rehearsal summary');
    assert.match(await pg.textContent('#rehearsal-record'),/без звука/);
    await click('#ws-mic');
    await pg.waitForFunction(()=>VoiceInput.live());
    assert.match(await pg.textContent('#rehearsal-record'),/со звуком/);
    await click('#rehearsal-record');
    await pg.waitForFunction(()=>$('#rehearsal-time').value>.4||!Rehearsal.active());
    assert((await status()).recording,JSON.stringify(await status()));
    await done();
    await pg.waitForFunction(()=>$('#rehearsal-video').videoWidth>0);
    const take=await pg.evaluate(()=>{
      const video=$('#rehearsal-video');
      return {duration:$('#rehearsal-state').textContent,width:video.videoWidth,height:video.videoHeight,
        source:video.src===document.querySelector('#rehearsal-save').href,
        track:fixture.stream.getAudioTracks()[0].readyState,requests:fixture.calls.length,dirty:S.dirty};
    });
    console.log(engine,'take',take);
    assert.deepEqual(take,{...take,width:192,height:192,source:true,track:'live',requests:1,dirty:false});
    assert.match(take.duration,/^(?:9,\d|10,0) с$/);
    const [download]=await Promise.all([pg.waitForEvent('download'),click('#rehearsal-save')]);
    assert.match(download.suggestedFilename(),/\.(webm|mp4)$/);
    if(process.env.REHEARSAL_OUT)await download.saveAs(process.env.REHEARSAL_OUT);
    await pg.evaluate(()=>{$('#rehearsal-video').muted=true});
    await click('#rehearsal-replay');
    await pg.waitForFunction(()=>$('#rehearsal-video').currentTime>.18);
    const red=await pg.evaluate(()=>{
      const c=document.createElement('canvas'),g=c.getContext('2d');
      g.drawImage($('#rehearsal-video'),0,0,192,192);
      return Array.from(g.getImageData(96,96,1,1).data);
    });
    assert(red[0]>180&&red[1]<80,red.toString());
    await click('[data-tab=model]');
    const position=await pg.evaluate(()=>$('#rehearsal-video').currentTime);
    assert(await pg.evaluate(()=>$('#rehearsal-video').paused));
    await click('[data-tab=capture]');
    assert(await pg.isVisible('#rehearsal-result'));
    assert(await pg.evaluate(()=>$('#rehearsal-video').paused));
    await pg.evaluate(()=>$('#rehearsal-video').play());
    await pg.waitForFunction(t=>$('#rehearsal-video').currentTime>t+.1,position);
    await click('#rehearsal-delete');
    assert(!await pg.isVisible('#rehearsal-result'));
    assert.equal(await pg.evaluate(()=>$('#rehearsal-video').hasAttribute('src')),false);
    await click('#rehearsal-record');
    await pg.waitForFunction(()=>$('#rehearsal-time').value>.8);
    await click('#ws-mic');
    await done();
    assert.match(await pg.textContent('#rehearsal-record'),/без звука/);
    await click('#rehearsal-record');
    await pg.waitForFunction(()=>$('#rehearsal-time').value>1);
    await click('#rehearsal-record');
    await done();
    assert.match(await pg.textContent('#rehearsal-info'),/Без звука/);
    assert.equal(await pg.evaluate(()=>fixture.calls.length),1);
    await click('#rehearsal-record');
    await pg.waitForFunction(()=>$('#rehearsal-time').value>.2);
    await pg.evaluate(()=>Rehearsal.reset());
    await pg.waitForTimeout(300);
    assert.deepEqual(await pg.evaluate(()=>[Rehearsal.active(),$('#rehearsal-result').hidden,S.dirty]),[false,true,false]);
    assert.deepEqual(errors,[]);
    console.log('Rehearsal UI OK',engine);
  }finally{
    await browser?.close();
    if(server?.pid&&server.exitCode===null){const exited=once(server,'exit');server.kill();await exited}
    rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
