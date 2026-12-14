// Optional Playwright regression, isolated from the user's library and devices.
// PYTHON=.venv/bin/python node tests/voice-ui.cjs
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');

async function run(){
  const cwd=resolve(__dirname,'..'),dir=mkdtempSync(join(tmpdir(),'voice-test-'));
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
p['layers']=[q]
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
    pg.setDefaultTimeout(13000);
    await pg.addInitScript(()=>{
      const fixture=window.micFixture={calls:[],tracks:[],rms:0};
      Object.defineProperty(navigator,'mediaDevices',{value:{
        async enumerateDevices(){return [{kind:'audioinput',label:'USB',deviceId:'usb'}]},
        async getUserMedia(spec){
          fixture.calls.push(spec);
          if(!spec.audio||spec.video!==false)throw Error('Unexpected camera access');
          if(fixture.deny)throw new DOMException('Denied','NotAllowedError');
          if(fixture.wait)await new Promise(ok=>fixture.resume=ok);
          const track={readyState:'live',muted:false,stop(){this.readyState='ended'}};
          fixture.tracks.push(track);
          return {getTracks:()=>[track],getAudioTracks:()=>[track]};
        }
      }});
      window.AudioContext=class{
        constructor(){this.sampleRate=48000;this.state='running'}
        async resume(){}
        async close(){this.state='closed'}
        createMediaStreamSource(){return {connect(){}}}
        createBiquadFilter(){return {frequency:{},Q:{},connect(){}}}
        createAnalyser(){return {
          frequencyBinCount:1024,
          getFloatTimeDomainData(a){for(let i=0;i<a.length;i++)a[i]=(i%2?1:-1)*fixture.rms},
          getFloatFrequencyData(a){a.fill(-95);a[19]=-40}
        }}
      };
    });
    const click=sel=>pg.locator(sel).click();
    await pg.goto(url+'/?editor=1#project='+id);
    await pg.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
    await click('[data-tab=capture]');
    await click('#voice-test');
    await pg.waitForFunction(()=>parseInt($('#voice-value').textContent)>35);
    assert.deepEqual(await pg.evaluate(()=>[micFixture.calls.length,S.dirty,LivePreview.current().pose.parameters.find(q=>q.id==='ParamMouthOpenY').value]),[0,false,0]);
    await click('#voice-test');
    await pg.evaluate(()=>micFixture.deny=true);
    await click('#ws-mic');
    await pg.waitForFunction(()=>$('#voice-note').textContent.includes('Нет доступа'));
    assert.equal(await pg.evaluate(()=>VoiceInput.live()),false);
    await pg.evaluate(()=>{micFixture.deny=false;micFixture.rms=.006});
    await click('#ws-mic');
    await pg.waitForFunction(()=>parseInt($('#voice-value').textContent)>25);
    await pg.evaluate(()=>{LivePreview.setRemote('closed',true);S.captureValues={ParamMouthOpenY:.88}});
    await pg.waitForFunction(()=>parseInt($('#voice-value').textContent)===88);
    await click('#voice-options summary');
    await pg.selectOption('#voice-mode','voice');
    await pg.waitForFunction(()=>parseInt($('#voice-value').textContent)<58);
    await pg.evaluate(()=>{micFixture.rms=.028});
    await pg.waitForFunction(()=>parseInt($('#voice-value').textContent)>60);
    assert.equal(await pg.evaluate(()=>S.project.parameters.find(q=>q.id==='ParamMouthOpenY').value),0);
    const value=await pg.evaluate(()=>{
      const tick=Reactions.update;
      try{
        Reactions.update=base=>{
          base.sources.set('ParamMouthOpenY','Триггер · Приветствие');
          base.pose.parameters=base.pose.parameters.map(q=>q.id==='ParamMouthOpenY'?{...q,value:0}:q);
          return {expressions:[]};
        };
        return LivePreview.current().pose.parameters.find(q=>q.id==='ParamMouthOpenY').value;
      }finally{Reactions.update=tick}
    });
    assert(value>.6,'Trigger clip overrode speech');
    await pg.evaluate(()=>{micFixture.rms=0;S.captureValues=null;LivePreview.setRemote('closed',false)});
    await pg.waitForFunction(()=>$('#voice-value').textContent==='0%');
    await pg.selectOption('#voice-device','usb');
    await pg.waitForFunction(()=>micFixture.tracks.length===2&&VoiceInput.live());
    assert.equal(await pg.evaluate(()=>micFixture.tracks[0].readyState),'ended');
    assert.equal(await pg.evaluate(()=>micFixture.calls.at(-1).audio.deviceId.exact),'usb');
    await click('#ws-screen');
    assert(await pg.isVisible('.player-tools #ws-mic'));
    await pg.evaluate(()=>micFixture.rms=.002);
    await click('#voice-tune');
    await pg.waitForFunction(()=>$('#voice-instruction').textContent.includes('2 из 2'));
    await pg.evaluate(()=>micFixture.rms=.022);
    await pg.waitForFunction(()=>$('#voice-note').textContent.includes('Готово'));
    const threshold=await pg.inputValue('#voice-threshold');
    assert.equal(threshold,'-47');
    await pg.evaluate(()=>{micFixture.tracks.at(-1).muted=true;micFixture.tracks.at(-1).onmute()});
    await pg.waitForFunction(()=>$('#voice-value').textContent==='0%'&&$('#voice-status').textContent==='Пауза');
    await pg.evaluate(()=>{const t=micFixture.tracks.at(-1);t.readyState='ended';t.onended()});
    await pg.waitForFunction(()=>!VoiceInput.live());
    await click('#ws-screen');
    assert.equal(await pg.evaluate(()=>S.dirty),false);
    await pg.reload();
    await pg.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
    assert.equal(await pg.inputValue('#voice-threshold'),threshold);
    assert.equal(await pg.evaluate(()=>micFixture.calls.length),0);
    await click('[data-tab=capture]');
    await pg.evaluate(()=>micFixture.wait=true);
    await click('#ws-mic');
    await pg.waitForFunction(()=>!!micFixture.resume);
    await click('#ws-mic');
    await pg.evaluate(()=>micFixture.resume());
    await pg.waitForFunction(()=>micFixture.tracks[0]?.readyState==='ended');
    assert(!await pg.evaluate(()=>VoiceInput.live()));
    await pg.evaluate(()=>micFixture.wait=false);
    await click('#ws-mic');
    await pg.waitForFunction(()=>VoiceInput.live());
    await pg.evaluate(()=>loadProject(S.projects.find(p=>p.id!==S.project.id).id));
    assert.deepEqual(await pg.evaluate(()=>[VoiceInput.live(),micFixture.tracks.at(-1).readyState,$('#ws-mic').disabled]),[false,'ended',true]);
    assert.deepEqual(errors,[]);
    console.log('Voice UI OK',engine);
  }finally{
    await browser?.close();
    if(server?.pid&&server.exitCode===null){const exited=once(server,'exit');server.kill();await exited}
    rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
