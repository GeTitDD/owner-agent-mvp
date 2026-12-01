// 真实 Electron/IPC/SQLite/SDK 验证轮次顺序；仅用本机协议模型与可控的消息保存延迟。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';
import {ChatSessionStore} from '../../src/chat-sessions.mjs';
import {startApp,waitFor,capture,consoleErrors,sleep} from './lib/cdp.mjs';
import {startModelFixture,seedModelFixture} from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-turns-ui-'));
const shots=path.resolve(process.env.SHOTS_DIR||'.verify/chat-turns');fs.mkdirSync(shots,{recursive:true});
const userData=path.join(root,'data'),projectRoot=path.join(root,'project');fs.mkdirSync(userData);fs.mkdirSync(projectRoot);
const ownerDb=path.join(root,'owner.sqlite'),owner=new OwnerStore(ownerDb),chats=new ChatSessionStore({db:owner.db});
owner.registerProject({id:'turns',name:'多行中文与长项目名：对话停止、引导和撤回验收',root:projectRoot});
const session=chats.createSession({projectId:'turns',title:'真实轮次 Interface 与草稿保护'});chats.markOpened(session.id);
const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
let mode='normal',release=null,steerRequest=0;
model.setResponder(async({event,isClosed})=>{
  const current=mode;
  if(current==='hold'){
    event({role:'assistant',content:'已经产生的部分回答，停止后应保留。'});
    for(let i=0;i<500&&!isClosed();i++)await sleep(20);
    return;
  }
  if(current==='steer'){
    steerRequest++;
    if(steerRequest===1){event({role:'assistant',content:'OLD-LIVE：引导前的临时回答。'});await new Promise(r=>{release=r;});}
    else event({role:'assistant',content:'NEW-LIVE：已按补充问题重新回答。'});
  }else event({role:'assistant',content:'NORMAL：普通轮次已经完成。'});
  if(!isClosed())event({},'stop');
});
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1',pstackSkills:path.join(root,'empty'),mattSkills:path.join(root,'empty')}));
const entry=path.join(root,'host.cjs');
fs.writeFileSync(entry,`const{ipcMain}=require('electron');const register=ipcMain.handle.bind(ipcMain);ipcMain.handle=(name,handler)=>register(name,async(event,input)=>{if(name==='companion:card-session-append'&&input?.role==='user'&&input?.text==='PREP-STOP')await new Promise(r=>setTimeout(r,700));return handler(event,input);});require(${JSON.stringify(path.resolve('desktop/main.cjs'))});`);
const checks=[];let app,p,passed=false;
const ev=code=>p.evaluate(code);
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('OK '+name);};
const fill=async text=>{await ev("document.querySelector('#input').focus();document.querySelector('#input').select()");await p.send('Input.insertText',{text});};
const click=selector=>ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
const ready=()=>waitFor(p,"document.querySelector('#send').textContent==='发送'&&!document.querySelector('.is-streaming')",20000);
const transcript=()=>chats.getTranscript(session.id).messages;
const shot=async name=>{await capture(p,path.join(shots,name+'.png'));check(name+' 无横向溢出',await ev('document.documentElement.scrollWidth<=innerWidth+1'));};
try{
  app=await startApp({entry,userData,ownerDb,knowledgeDb:path.join(root,'knowledge.sqlite'),env:{OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}});p=app.panel;
  check('对话输入就绪',await waitFor(p,"!document.querySelector('#input').disabled"));
  const before=model.requests.length;await fill('PREP-STOP');await click('#send');
  check('保存问题时即可停止',await waitFor(p,"document.querySelector('#send').textContent==='停止'"));await click('#send');
  check('准备期停止形成明确回执',await ready()&&await waitFor(p,"document.querySelector('#messages').textContent.includes('已停止')"));
  check('没有在准备完成后偷偷请求模型',model.requests.length===before);check('原问题只保存一次',transcript().filter(m=>m.role==='user'&&m.text==='PREP-STOP').length===1);await shot('01-preparation-cancel');
  mode='hold';await fill('STREAM-STOP：请输出可停止的回答');await click('#send');
  check('真实流式内容可见',await waitFor(p,"document.querySelector('.is-streaming')?.textContent.includes('已经产生的部分回答')",15000));await click('#send');
  check('停止后保留片段与状态',await ready()&&await waitFor(p,"document.querySelector('#messages .msg:last-child').textContent.includes('已停止')&&document.querySelector('#messages .msg:last-child').textContent.includes('已经产生的部分回答')"));await shot('02-stream-cancel');
  mode='steer';await fill('请回答第一版问题');await click('#send');check('引导前的流式回答可见',await waitFor(p,"document.querySelector('.is-streaming')?.textContent.includes('OLD-LIVE')",15000));
  check('插入方式为引导',await ev("document.querySelector('#insertMode').textContent==='引导'"));await fill('补充：请改用第二版解释');await click('#send');
  check('引导先清空旧临时文本',await waitFor(p,"document.querySelector('.is-streaming')&&!document.querySelector('.is-streaming').textContent.includes('OLD-LIVE')"));release?.();
  check('引导完成后保存新回答',await ready()&&await waitFor(p,"document.querySelector('#messages .msg:last-child').textContent.includes('NEW-LIVE')",20000));
  check('引导没有把旧临时回答拼入最终正文',!transcript().at(-1).text.includes('OLD-LIVE'));check('补充问题只保存一次',transcript().filter(m=>m.text==='补充：请改用第二版解释').length===1);await shot('03-steered-answer');
  mode='normal';const count=transcript().length;await fill('撤回这一题');await click('#send');check('普通轮次正常结束',await ready()&&await waitFor(p,"document.querySelector('#messages .msg:last-child').textContent.includes('NORMAL')"));
  await fill('下一条多行草稿\n撤回时不能覆盖');await click('[data-rewind="1"]');
  check('撤回只移除最后一轮',await waitFor(p,`document.querySelectorAll('#messages .msg').length===${count}`)&&transcript().length===count);
  check('撤回保留下一条草稿',await ev("document.querySelector('#input').value==='下一条多行草稿\\n撤回时不能覆盖'"));
  await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.send('Emulation.setDeviceMetricsOverride',{width:380,height:560,deviceScaleFactor:1,mobile:false});await shot('04-rewind-dark-small');
  check('无渲染异常',consoleErrors(p).length===0);passed=true;
}catch(error){
  if(p){await capture(p,path.join(shots,'FAILED.png')).catch(()=>{});fs.writeFileSync(path.join(shots,'failure-dom.txt'),await ev('document.body.innerText').catch(()=>''));}
  if(app)fs.writeFileSync(path.join(shots,'electron.log'),app.log.join(''));
  fs.writeFileSync(path.join(shots,'fixture-requests.json'),JSON.stringify(model.requests,null,2));
  throw error;
}finally{
  release?.();await app?.stop();await model.close();owner.close();
  fs.writeFileSync(path.join(shots,'acceptance.json'),JSON.stringify({passed,checks,root,realProviderCalls:0,localProtocolRequests:model.requests.length},null,2));
  console.log(`${passed?'PASS':'FAIL'} ${checks.length} checks; ${shots}`);
}
