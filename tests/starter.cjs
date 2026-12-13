// Exercise the real workshop handlers without opening a browser, camera or real library.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function check() {
  const demo = {endpoint:'rainkeeper', initial_id:'new', name:'Посох дождя', preview:'/rainkeeper.png'};
  const S = {project:{id:'new', layers:[{}]}, revision:1, settings:{demo}};
  const nodes = {}, calls = [], storage = new Map(), location = {search:''};
  const $ = id => nodes[id] ??= {classList:{toggle(){}}};
  let html = '';
  const context = {
    S, $, $$:()=>[], icon:()=>'', esc:String, location, URLSearchParams,
    localStorage:{getItem:key=>storage.get(key), setItem:(key,value)=>storage.set(key,value)},
    PerformanceRig:{init(){}, player(){calls.push('player');}},
    toast(){}, newProjectDialog(){},
    modal(title, content){html=content; $('#dialog').open=true;},
    closeModal(){$('#dialog').open=false;},
    refreshProjects(){calls.push('refresh');},
    api(path){calls.push(path);return {id:'copy'};},
    adopt(p){calls.push('adopt:'+p.id);},
    play(){calls.push('play');},
    trackTimes:()=>[0,1]
  };
  const workshop = vm.runInNewContext(fs.readFileSync('web/workshop.js','utf8')+'\nWorkshop;',context);
  workshop.init();
  assert.equal(html,'');
  assert.equal(storage.get('workshop.seen'),'1');
  location.search='?player';
  workshop.init();
  assert.equal(calls.pop(),'player');
  location.search='?wizard';
  workshop.init();
  assert.match(html,/Посох дождя/);
  assert.match(html,/rainkeeper\.png/);
  assert.doesNotMatch(html,/mira\.png/);
  assert.match(html,/Создать копию/);
  const click = () => $('#ws-demo').onclick({currentTarget:$('#ws-demo')});
  S.dirty=true;
  await click();
  assert.match($('#ws-message').textContent,/сохраните/);
  assert.deepEqual(calls,[]);
  S.dirty=false;
  const pending=click();
  context.closeModal();
  await pending;
  assert.deepEqual(calls.splice(0),['rainkeeper','refresh']);
  workshop.start();
  await Promise.all([click(), click()]);
  assert.deepEqual(calls,['rainkeeper','adopt:copy','play']);
  S.settings.demo=null;
  workshop.start();
  assert.doesNotMatch(html,/ws-demo|<img/);
  assert.match(html,/Открыть файл/);
}
check().catch(error=>{console.error(error);process.exitCode=1;});
