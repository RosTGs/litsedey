// Playwright smoke test. All requests are intercepted before opening the page.
// Only the fake WebSocket below is used, even if OBS happens to be running.
const {strict:assert}=require('node:assert');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine=process.env.ENGINE||'webkit';
const read=file=>readFileSync(resolve(__dirname,'..','web',file),'utf8');

async function run(){
  const source=read('stream-output.js');
  const panel=read('index.html').match(/<details id="away-obs">[\s\S]*?<\/details>/)?.[0];
  assert(panel&&source.includes('const AwayOBS='));
  const browser=await require('playwright')[engine].launch({executablePath:process.env.BROWSER_PATH});
  try{
    const pg=await browser.newPage({viewport:{width:256,height:650}});
    const errors=[];
    pg.setDefaultTimeout(5000);
    pg.on('pageerror',e=>errors.push(e.message));
    await pg.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+panel}));
    await pg.addInitScript(()=>{
      window.$=id=>document.querySelector(id);
      window.m={clients:[],log:[],scenes:['Эфир','Пауза','Игра','<img src=x>'],scene:'Эфир'};
      window.WebSocket=class{
        constructor(url){this.url=url;m.clients.push(this);this.readyState=1;
          setTimeout(()=>this.reply(0,{rpcVersion:1,authentication:{salt:'s',challenge:'c'}}),0)}
        close(){this.readyState=3}
        reply(op,d){this.onmessage?.({data:JSON.stringify({op,d})})}
        send(payload){
          const message=JSON.parse(payload),{op,d}=message;
          m.log.push(message);
          if(op===1){
            if(m.reject){this.onclose?.({code:4009});return}
            return this.reply(2,{negotiatedRpcVersion:1});
          }
          if(op!==6)throw Error('Unexpected message');
          const {requestId,requestType,requestData}=d;
          let responseData={};
          if(requestType==='GetSceneList'){
            responseData={currentProgramSceneName:m.scene,scenes:m.scenes.map(sceneName=>({sceneName,sceneUuid:'id-'+sceneName}))};
          }else if(requestType==='SetCurrentProgramScene'){
            if(!m.fail)m.scene=requestData.sceneName;
          }else throw Error('Unexpected request');
          const ack=()=>this.reply(7,{requestType,requestId,responseData,requestStatus:{result:!m.fail}});
          if(m.hold&&requestType==='SetCurrentProgramScene')m.ack=ack;
          else ack();
        }
      };
    });
    await pg.goto('http://127.0.0.1:19876/mock');
    await pg.addStyleTag({content:'body{margin:0}*{box-sizing:border-box}'+read('workspace.css')});
    await pg.addScriptTag({content:source+'\nAwayOBS.init();'});
    const state=()=>pg.evaluate(()=>({scene:m.scene,clients:m.clients.length,
      writes:m.log.filter(q=>q.d.requestType==='SetCurrentProgramScene').length}));
    const away=flag=>pg.evaluate(f=>AwayOBS.setAway(f),flag);
    const click=name=>pg.click('#away-obs-'+name);
    const connect=async()=>{
      await pg.fill('#away-obs-password','тест42');
      await click('connect');
      await pg.waitForSelector('#away-obs[data-ready]');
    };
    const pick=()=>pg.selectOption('#away-obs-scene','Пауза');
    await pg.click('#away-obs summary');
    await away(true);await away(false);
    assert.deepEqual(await state(),{clients:0,scene:'Эфир',writes:0});
    await connect();
    const hash=t=>createHash('sha256').update(t).digest('base64');
    assert.equal(await pg.evaluate(()=>m.clients[0].url),'ws://127.0.0.1:4455');
    assert.equal(await pg.evaluate(()=>m.log[0].d.authentication),hash(hash('тест42s')+'c'));
    assert.equal(await pg.inputValue('#away-obs-password'),'');
    assert.equal(await pg.evaluate(()=>JSON.stringify([m.log,localStorage,sessionStorage]).includes('тест42')),false);
    assert.equal(await pg.locator('#away-obs img').count(),0);
    assert(await pg.evaluate(()=>document.documentElement.scrollWidth<=256));
    await away(true);await away(false);assert.equal((await state()).writes,0);
    await pick();await away(true);assert.equal((await state()).scene,'Пауза');
    await away(false);assert.equal((await state()).scene,'Эфир');
    // A real operator took the program elsewhere while the presenter was away.
    await away(true);await pg.evaluate(()=>{m.scene='Игра'});await away(false);
    assert.deepEqual(await state(),{clients:1,scene:'Игра',writes:3});
    await away(true);
    await pg.evaluate(()=>{m.clients.at(-1).onclose({code:1006});m.scene='Эфир'});
    await connect();await away(false);
    assert.deepEqual(await state(),{clients:2,scene:'Эфир',writes:4});
    // Reconnect only reads. An explicit new pause saves the new program scene.
    assert.equal(await pg.inputValue('#away-obs-scene'),'');
    await pick();
    await pg.evaluate(()=>{m.scene='Игра';m.hold=true;AwayOBS.setAway(true)});
    await pg.waitForFunction(()=>!!m.ack);
    await pg.evaluate(()=>{m.hold=false;const task=AwayOBS.setAway(false);m.ack();return task});
    assert.deepEqual(await state(),{clients:2,scene:'Игра',writes:6});
    await pg.evaluate(()=>{m.scenes=m.scenes.filter(n=>n!=='Пауза')});
    await away(true);await away(false);
    assert.equal((await state()).writes,6);
    await click('refresh');
    assert.equal(await pg.inputValue('#away-obs-scene'),'');
    await click('connect');
    await pg.evaluate(()=>{m.reject=true});
    await pg.fill('#away-obs-password','wrong');await click('connect');
    await pg.waitForFunction(()=>$('#away-obs-notice').textContent.includes('пароль'));
    await pg.evaluate(()=>AwayOBS.reset());
    assert(await pg.evaluate(()=>m.clients.every(c=>c.readyState===3)));
    assert.deepEqual(errors,[]);
    console.log('OBS mock OK',engine);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
