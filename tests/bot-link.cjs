// Streamer.bot protocol fixture, no real socket or chat service.
const {strict:assert}=require('node:assert');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const engine=process.env.ENGINE||'webkit';
const read=file=>readFileSync(resolve(__dirname,'..','web',file),'utf8');

async function run(){
  const source=read('stream-output.js');
  const panel=read('index.html').match(/<div id="bot-link">[\s\S]*?<\/div>/)?.[0];
  assert(panel&&source.includes('const BotLink='));
  const browser=await require('playwright')[engine].launch({executablePath:process.env.BROWSER_PATH});
  try{
    const pg=await browser.newPage({viewport:{width:256,height:650}});
    const errors=[];
    pg.setDefaultTimeout(5000);
    pg.on('pageerror',e=>errors.push(e.message));
    await pg.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+panel}));
    await pg.addInitScript(()=>{
      window.$=id=>document.querySelector(id);
      window.m={clients:[],out:[],events:[],auth:true};
      window.WebSocket=class{
        constructor(url){this.url=url;m.clients.push(this);this.readyState=1;
          setTimeout(()=>this.reply({request:'Hello',authentication:m.auth?{salt:'s',challenge:'c'}:undefined}),0)}
        close(){this.readyState=3}
        reply(data){this.onmessage?.({data:JSON.stringify(data)})}
        send(payload){
          const message=JSON.parse(payload),{request,id}=message;
          m.out.push(message);
          if(request==='Authenticate')this.reply({id,status:m.reject?'error':'ok'});
          else if(request==='Subscribe'){
            this.reply({event:{source:'Twitch',type:'Cheer'},data:{name:'premature'}});
            this.reply({id,status:'ok',events:message.events});
          }else throw Error('Unexpected request');
        }
      };
    });
    await pg.goto('http://127.0.0.1:19876/mock');
    await pg.addScriptTag({content:source+'\nif(typeof StreamHost==="undefined")window.StreamHost={};StreamHost.event=(...args)=>m.events.push(args);BotLink.init();'});
    const click=()=>pg.click('#bot-link-toggle');
    const connected=()=>pg.waitForFunction(()=>$('#bot-link-state').textContent.startsWith('Подключено'));
    const send=(source,type,data)=>pg.evaluate(([source,type,data])=>{
      m.clients.at(-1).reply({event:{source,type},data});
    },[source,type,data]);
    assert.equal(await pg.evaluate(()=>m.clients.length),0);
    await click();
    await pg.waitForFunction(()=>$('#bot-link-login').open);
    assert.deepEqual(await pg.evaluate(()=>m.out),[]);
    await pg.fill('#bot-link-pass','тест42');await click();await connected();
    const hash=t=>createHash('sha256').update(t).digest('base64');
    assert.equal(await pg.evaluate(()=>m.clients[1].url),'ws://127.0.0.1:8080/');
    assert.equal(await pg.evaluate(()=>m.out[0].authentication),hash(hash('тест42s')+'c'));
    assert.equal(await pg.inputValue('#bot-link-pass'),'');
    assert.deepEqual(await pg.evaluate(()=>m.out[1].events),{
      Twitch:['ChatMessage','Cheer'],YouTube:['Message','SuperChat','SuperSticker'],
      Streamlabs:['Donation'],StreamElements:['Tip']});
    await send('Twitch','ChatMessage',{message:{displayName:'Раз',message:'private'}});
    await send('Twitch','Cheer',{anonymous:true,user:{name:'private'}});
    await send('youTube','Message',{user:{name:'Два'},message:'private'});
    await send('YouTube','SuperChat',{user:{name:'Три'}});
    await send('YouTube','SuperSticker',{user:{name:'Четыре'}});
    await send('streamlabs','Donation',{name:'Пять'});
    await send('StreamElements','Tip',{username:'Шесть'});
    await send('Other','Message',{name:'Ignored'});
    await send('Twitch','Follow',{name:'Ignored'});
    assert.deepEqual(await pg.evaluate(()=>m.events),[
      ['chat','Раз'],['donation',''],['chat','Два'],['donation','Три'],
      ['donation','Четыре'],['donation','Пять'],['donation','Шесть']]);
    assert.equal(await pg.evaluate(()=>m.out.length),2);
    assert.equal(await pg.evaluate(()=>/тест42|private/.test(JSON.stringify([m.out,localStorage,sessionStorage]))),false);
    await click();await send('Twitch','Cheer',{name:'After disconnect'});
    assert.equal(await pg.evaluate(()=>m.events.length),7);
    await pg.evaluate(()=>{m.reject=true});
    await pg.fill('#bot-link-pass','wrong');await click();
    await pg.waitForFunction(()=>$('#bot-link-state').textContent.includes('не принял'));
    await pg.evaluate(()=>{m.auth=false});
    await click();await connected();
    assert.equal(await pg.evaluate(()=>m.out.at(-1).request),'Subscribe');
    await pg.evaluate(()=>BotLink.reset());
    assert(await pg.evaluate(()=>m.clients.every(c=>c.readyState===3)));
    assert.deepEqual(errors,[]);
    console.log('Streamer.bot mock OK',engine);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
