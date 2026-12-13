// Optional end-to-end test. from the repository root with Playwright available run
// PYTHON=.venv/bin/python MCP_PYTHON=.venv-mcp/bin/python node tests/mcp-studio.cjs
// Set MCP_CHECK_MOC3=1 to also test the optional local PSD2Live compiler.
// Starts its own empty library and a private stdio client, never the active editor.
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {mkdtemp,rm}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const assert=require('node:assert/strict');

async function run(){
  const root=resolve(__dirname,'..'),dir=await mkdtemp(join(tmpdir(),'litsedey-mcp-check-'));
  const opts={cwd:root,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',HOME:dir}};
  if(opts.env.MCP_CHECK_MOC3==='1')
    opts.env.JAVA_TOOL_OPTIONS='-Djava.awt.headless=true "-Duser.home='+dir+'"';
  const server=spawn(process.env.PYTHON||'python3',[
    'server.py','--no-seed','--port','0','--data',dir,'--config',join(dir,'config.json')
  ],{...opts,stdio:['ignore','pipe','inherit']});
  let browser;
  try{
    const url=await new Promise((ok,fail)=>{
      server.on('error',fail);
      server.on('exit',code=>fail(Error('Server exited '+code)));
      server.stdout.on('data',data=>{
        const m=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
        if(m)ok(m[0]);
      });
    });
    browser=await require('playwright')[process.env.ENGINE||'webkit'].launch({executablePath:process.env.BROWSER_PATH});
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.message,err.stack)});
    page.on('request',req=>{if(/^https?:/.test(req.url())&&!req.url().startsWith(url+'/'))errors.push('Unexpected request outside test server')});
    await page.goto(url+'/?editor=1');
    await page.waitForFunction(()=>typeof S!=='undefined'&&S.editorReady);
    for(let i=0;i<32;i++){
      const state=await (await page.request.get(url+'/api/expression-editors')).json();
      if(state.windows.length===1)break;
      assert.ok(i<31,'The test editor did not register');
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    const client=spawn(process.env.MCP_PYTHON||'.venv-mcp/bin/python',['tests/mcp_client_check.py',new URL(url).port],{...opts,stdio:'inherit'});
    assert.equal((await once(client,'exit'))[0],0);
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    if(server.pid&&server.exitCode===null){const exited=once(server,'exit');server.kill();await exited;}
    await rm(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});

