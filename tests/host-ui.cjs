// Optional Playwright regression, isolated from the user's library and devices.
// PYTHON=.venv/bin/python node tests/host-ui.cjs
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');

async function run(){
  const cwd=resolve(__dirname,'..'),dir=mkdtempSync(join(tmpdir(),'presenter-test-'));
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
      // Silence speaker output without changing or using any system audio devices.
      const connect=AudioNode.prototype.connect;
      AudioNode.prototype.connect=function(node,...args){
        if(node===this.context.destination)return node;
        return connect.call(this,node,...args);
      };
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
    await pg.goto(url+'/?editor=1#project='+id);
    await pg.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
    await click('[data-tab=capture]');
    const state=()=>pg.evaluate(()=>StreamHost.capabilities());
    assert.deepEqual((await state()).automatic,{idle:false,rules:false,tone:false});
    assert.equal((await state()).live_commands,false);
    await click('#ws-mic');
    await pg.waitForFunction(()=>VoiceInput.live());
    await pg.evaluate(()=>StreamHost.event('donation','<b>Anna</b>'));
    assert.equal(await pg.evaluate(()=>$('#host-inbox').hidden||!!$('#host-inbox b')||Reactions.active()),false);
    await click('#host-take');
    assert(await pg.evaluate(()=>Reactions.active()));
    await click('#host-ai');
    assert.deepEqual(await pg.evaluate(()=>[VoiceInput.live(),fixture.stream.getAudioTracks()[0].readyState,!!$('#camera-start'),Reactions.active()]),[false,'ended',false,false]);
    assert.deepEqual((await state()).automatic,{idle:true,rules:true,tone:true});
    await pg.evaluate(async()=>{await startCapture();$('#ws-mic').click()});
    assert.equal(await pg.evaluate(()=>fixture.calls.length),1);
    assert.equal((await state()).audio_enabled,false);
    await click('#host-words summary');
    await pg.fill('#word-text','Привет');
    await pg.selectOption('#word-action','sparkles');
    await click('#word-learn');
    assert.equal(await pg.locator('.word-entry').count(),1);
    await click('#ai-sound');
    await pg.waitForFunction(()=>StreamHost.audioStream()!==null);
    const wav=Buffer.alloc(44+48000);
    wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
    wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
    wav.writeUInt32LE(24000,24);wav.writeUInt32LE(48000,28);wav.writeUInt16LE(2,32);
    wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(48000,40);
    for(let i=0;i<24000;i++)wav.writeInt16LE(1400*Math.sin(i*Math.PI/35),44+i*2);
    const played=await pg.evaluate(async audio=>PresenterVoice.line('Привет, эфир!',audio),wav.toString('base64'));
    assert(played.playing);
    await pg.waitForFunction(()=>LivePreview.current().pose.parameters.find(p=>p.id==='ParamMouthOpenY').value>.3);
    assert(await pg.evaluate(()=>Reactions.status().playing_effects.includes('sparkles')));
    assert.equal(await pg.evaluate(()=>StreamHost.event('donation','Ann').status),'played');
    await pg.keyboard.press('Alt+Shift+KeyP');
    assert((await state()).away);assert(!(await state()).speaking);
    assert.equal(await pg.evaluate(()=>StreamHost.event('donation').status),'inactive');
    assert(!await pg.evaluate(()=>StreamHost.acceptRemote()));
    await click('#host-pause');
    await click('#ws-screen');
    assert(await pg.isVisible('.player-tools #ai-panel'));
    await click('#host-human');
    assert.equal(await pg.locator('.word-entry').count(),0);
    assert.strictEqual(await pg.evaluate(()=>StreamHost.audioStream()),null);
    assert.equal(await pg.evaluate(()=>fixture.calls.length),1);
    await click('#ws-screen');
    assert(await pg.isVisible('#camera-start'));
    await click('#ws-mic');
    await pg.waitForFunction(()=>VoiceInput.live());
    await click('#host-pause');
    assert.deepEqual(await pg.evaluate(()=>[VoiceInput.live(),StreamHost.canCapture(),fixture.stream.getAudioTracks()[0].readyState]),[false,false,'ended']);
    await click('#host-pause');
    assert.deepEqual(await pg.evaluate(()=>[fixture.calls.length,S.dirty,StreamHost.canCapture()]),[2,false,true]);
    assert.deepEqual(errors,[]);
    console.log('Stream host OK',engine);

  }finally{
    await browser?.close();
    if(server?.pid&&server.exitCode===null){const exited=once(server,'exit');server.kill();await exited}
    rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
