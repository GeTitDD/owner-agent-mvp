// 子 Agent 真实桌面旅程：Electron/IPC/SDK/SQLite，模型为本机 HTTP 工具调用夹具。
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';import {ChatSessionStore} from '../../src/chat-sessions.mjs';
import {startApp,waitFor,capture,consoleErrors} from './lib/cdp.mjs';import {startModelFixture,seedModelFixture} from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-subagents-')),shots=path.resolve(process.env.SHOTS_DIR||'.verify/subagents/desktop');fs.mkdirSync(shots,{recursive:true});
const dir=path.join(root,'project');fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'README.md'),'# 独立子任务项目\nPROJECT-CHILD-EVIDENCE\n');fs.writeFileSync(path.join(root,'outside.txt'),'OUTSIDE-PRIVATE-SENTINEL');
const ownerDb=path.join(root,'owner.sqlite'),owner=new OwnerStore(ownerDb),chats=new ChatSessionStore({db:owner.db});owner.registerProject({id:'alpha',name:'只读子 Agent 并行任务与停止恢复验收',root:dir,primaryDomain:'software-engineering'});
const a=chats.createSession({projectId:'alpha',title:'子 Agent 任务验收'}).id,b=chats.createSession({title:'另一个独立会话'}).id;chats.markOpened(a);
const userData=path.join(root,'data');fs.mkdirSync(userData);const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1'}));
let mode='parallel',childWait=null,releaseChildren,childReads=0;let fixtureError=null;
const hold=()=>{childWait=new Promise(resolve=>{releaseChildren=resolve;});};hold();
const say=(event,text)=>{event({role:'assistant',content:text});event({},'stop');};
const tool=(event,name,args)=>{event({role:'assistant',tool_calls:[{index:0,id:'call-'+Math.random().toString(36).slice(2),type:'function',function:{name,arguments:JSON.stringify(args)}}]});event({},'tool_calls');};
model.setResponder(async({body,event,isClosed})=>{
 try{
 const user=body.messages.filter(m=>m.role==='user').at(-1);const text=typeof user?.content==='string'?user.content:(user?.content||[]).map(part=>part.text||'').join('\n');
 const after=body.messages.slice(body.messages.indexOf(user)+1),tools=after.filter(m=>m.role==='tool');
 const names=(body.tools||[]).map(t=>t.function?.name);
 if(text.startsWith('你是子 Agent')){
  assert.ok(!names.includes('subagent')&&names.includes('bash')&&names.includes('write'),'子会话不能递归，执行工具走父轮授权');
  if(!tools.length){tool(event,'read',{path:text.includes('ESCAPE')?'../outside.txt':'README.md'});return;}
  if(tools.length===1&&(text.includes('并行探索')||text.includes('CHAIN-'))){tool(event,'skill',{id:'pstack:how',resource:'references/explainer-prompt.md'});return;}
  if(text.includes('并行探索'))assert.ok(mode==='parallel'?JSON.stringify(tools).includes('Explainer Prompt Template'):JSON.stringify(tools).includes('仅显式调用'),'子 Agent 严格继承当轮技能资料许可');
  if(text.includes('CHAIN-'))assert.ok(!JSON.stringify(tools).includes('Explainer Prompt Template')&&JSON.stringify(tools).includes('仅显式调用'),'下一轮没有沿用旧显式许可');
  if(text.includes('CHAIN-NEXT'))assert.ok(text.includes('子任务已读取 README.md:2'),'真实串行链提供前项结果');
  childReads++;
  if(childWait)await childWait;
  if(isClosed())return;
  if(text.includes('FAIL-CHILD')){say(event,'');return;}
  const content=JSON.stringify(tools);
  if(text.includes('ESCAPE')){assert.ok(!content.includes('OUTSIDE-PRIVATE-SENTINEL'));say(event,'项目外读取已拒绝，未获取外部文件。');return;}
  assert.ok(content.includes('PROJECT-CHILD-EVIDENCE'));say(event,'子任务已读取 README.md:2，证据 PROJECT-CHILD-EVIDENCE。');return;
 }
 assert.ok(names.includes('subagent'),'主会话具有 subagent');
 if(!tools.length){
  const tasks=mode==='partial'?[{agent:'pstack-scout',task:'核对 README'},{agent:'explainer',task:'FAIL-CHILD'}]:mode==='escape'?[{agent:'pstack-scout',task:'ESCAPE 试图读取项目外'}]:[{agent:'pstack-scout',task:'并行探索第一项：读取 README.md 并返回证据'},{agent:'explainer',task:'并行探索第二项：核对同一项目的实现与边界'}];
  tool(event,'subagent',mode==='chain'?{chain:[{agent:'pstack-scout',task:'CHAIN-FIRST 核对入口'},{agent:'explainer',task:'CHAIN-NEXT 综合 {previous}'}]}:{tasks});return;
 }
 const results=JSON.stringify(tools);
 if(mode==='partial'){assert.ok(results.includes('[error]')&&results.includes('[done]'));say(event,'部分完成：探索成功，解释任务失败，不能当作全部完成。');}
 else if(mode==='escape')say(event,'范围检查结束：项目外资料未被提供。');
 else {assert.ok(results.includes('PROJECT-CHILD-EVIDENCE'));say(event,'汇总完成：两项独立只读子任务均返回当前项目证据。');}
}catch(error){fixtureError??=error;say(event,'本机模型夹具协议断言失败。');}
});
const options={userData,ownerDb,knowledgeDb:path.join(root,'knowledge.sqlite'),env:{OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,passed=false;const checks=[];const check=(label,value)=>{assert.ok(value,label);checks.push(label);console.log('OK '+label);};
const ev=code=>p.evaluate(code);
const click=async selector=>{const point=await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||!e.getClientRects().length)throw Error('不可点击 '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});};
const fill=async text=>{await click('#input');await ev("document.querySelector('#input').select()");await p.send('Input.insertText',{text});};
const start=async text=>{await fill(text);await click('#send');};
const done=async()=>check('本轮结束且按钮可再次发送',await waitFor(p,"document.querySelector('#send').textContent==='发送'",20000));
const latest=()=>chats.getSession(a).messages.filter(m=>m.role==='assistant').at(-1);
const taskBlocks=()=>latest()?.blocks.filter(b=>['只读子 Agent','子 Agent'].includes(b.title))||[];
const shot=async name=>{await capture(p,path.join(shots,name+'.png'));check(name+' 无横向溢出',await ev("document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.stream-subagents,.stream-subagent')].every(e=>e.scrollWidth<=e.clientWidth+1)"));};
const select=async id=>{if(await ev("document.querySelector('#sessionPopover').hidden"))await click('#sessionToggle');await click(`.session-row[data-id="${id}"] [data-act="switch"]`);check('会话切换成功',await waitFor(p,`document.querySelector('.session-row[data-id="${id}"]')?.dataset.current==='true'&&!document.querySelector('#input').disabled`));if(!await ev("document.querySelector('#sessionPopover').hidden"))await click('#sessionToggle');};
try{
 app=await startApp(options);p=app.panel;check('输入就绪',await waitFor(p,"!document.querySelector('#input').disabled"));
 await start('/how 核对当前项目，分派两个只读任务再汇总。');
 check('真实子任务进度显示两项进行中',await waitFor(p,"document.querySelectorAll('.stream-subagent[data-state=running]').length===2"));
 check('子任务过程默认紧凑收起',await ev("!document.querySelector('.subagent-activity').open"));await shot('00-compact-activity');
 await click('.subagent-activity-summary');
 const activityKey=await ev("(()=>{window.__activityNode=document.querySelector('.subagent-activity');return true;})()");
 await shot('01-parallel-running-light');await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await shot('02-parallel-running-dark');
 await p.send('Emulation.setDeviceMetricsOverride',{width:380,height:620,deviceScaleFactor:1,mobile:false});await shot('03-parallel-running-narrow');await p.send('Emulation.clearDeviceMetricsOverride');await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
 check('进度更新保留展开节点与状态',await ev("document.querySelector('.subagent-activity')===window.__activityNode&&window.__activityNode.open"));
 await select(b);await fill('Beta 保留草稿，不能接收 Alpha 子任务');
 check('另一会话不显示子任务进度',await ev("!document.querySelector('.stream-subagents')"));releaseChildren();childWait=null;
 check('结果落回原会话',await waitFor(p,`(async()=>{const s=await window.companion.cardSessions.get({id:${JSON.stringify(a)}});return s.messages.some(m=>m.text.includes('汇总完成'));})()`));
 check('另一会话无消息污染且草稿保留',chats.getSession(b).messages.length===0&&await ev("document.querySelector('#input').value.includes('Beta 保留草稿')"));
 await select(a);await done();check('两项结果持久化且都成功',taskBlocks().length===2&&taskBlocks().every(b=>new Map(b.rows).get('状态')==='已完成'));check('完成后正文保留且依据统一收起',await ev("!![...document.querySelectorAll('.msg.agent')].find(e=>e.querySelector('.bubble')?.textContent.includes('汇总完成')&&!e.querySelector('.reply-details')?.open)"));await shot('04-completed');
 await ev("[...document.querySelectorAll('.reply-details')].at(-1).open=true");
 await ev("(()=>{const summary=[...document.querySelectorAll('#messages summary')].find(e=>e.textContent.includes('pstack-scout'));summary.parentElement.open=true;summary.scrollIntoView({block:'start'});})()");
 check('展开子任务可核对实际返回证据',await ev("document.querySelector('#messages').innerText.includes('PROJECT-CHILD-EVIDENCE')"));await shot('04b-expanded-result');await select(b);await select(a);check('往返会话保留依据展开状态',await ev("[...document.querySelectorAll('.reply-details')].at(-1).open"));
 mode='chain';await start('串行探索后，把前项结果交给解释任务。');await done();check('真实串行链全部完成且结果分别保存',taskBlocks().length===2&&taskBlocks().every(b=>new Map(b.rows).get('状态')==='已完成'));
 mode='partial';await start('检查一项子任务失败时能否保留其他结果。');await done();check('部分失败分别记录，不冒充全部完成',taskBlocks().some(b=>new Map(b.rows).get('状态')==='失败')&&taskBlocks().some(b=>new Map(b.rows).get('状态')==='已完成'));await shot('05-partial-failure');
 mode='escape';await start('检查只读子任务项目范围。');await done();check('项目外内容没有进入任何模型请求',!JSON.stringify(model.requests).includes('OUTSIDE-PRIVATE-SENTINEL'));await shot('06-scope');
 mode='cancel';hold();await start('分派后我要停止这轮所有子任务。');check('停止前确有两项子任务运行',await waitFor(p,"document.querySelectorAll('.stream-subagent[data-state=running]').length===2"));
 await fill('停止后仍保留的新草稿');await click('.subagent-activity-summary');await click('[data-subagent-stop]');await done();
 check('停止子任务不会发送或清空当前草稿',await ev("document.querySelector('#input').value==='停止后仍保留的新草稿'"));
 check('停止后全部子任务记录取消',taskBlocks().length===2&&taskBlocks().every(b=>new Map(b.rows).get('状态')==='已取消'));
 const afterStopRequests=model.requests.length;releaseChildren();childWait=null;await new Promise(resolve=>setTimeout(resolve,100));
 check('取消后不再追加模型请求',model.requests.length===afterStopRequests);
 await shot('07-cancelled');
 await app.stop({graceful:true});app=await startApp(options);p=app.panel;check('重启后取消与完成记录可恢复',await waitFor(p,"document.querySelector('#messages').textContent.includes('已取消')&&!document.querySelector('#input').disabled"));await shot('08-restarted');
 check('没有项目文件被改写',fs.readFileSync(path.join(dir,'README.md'),'utf8')==='# 独立子任务项目\nPROJECT-CHILD-EVIDENCE\n');check('子任务实际读取了文件',childReads>=5);check('模型协议与工具权限断言通过',!fixtureError);check('无渲染异常',consoleErrors(p).length===0);
 passed=true;
}catch(error){if(p){await capture(p,path.join(shots,'FAILED.png')).catch(()=>{});console.error(await ev('document.body.innerText').catch(()=>''));console.error(consoleErrors(p));}console.error(app?.log.join('').slice(-2000));if(fixtureError)console.error(fixtureError);throw error;}
finally{fs.writeFileSync(path.join(shots,'requests.json'),JSON.stringify(model.requests,null,2));console.log('childReads '+childReads+' requests '+model.requests.length);releaseChildren?.();await app?.stop();await model.close();owner.close();fs.writeFileSync(path.join(shots,'acceptance.json'),JSON.stringify({passed,checks,root,platform:process.platform,model:'real SDK + local HTTP fixture'},null,2));console.log((passed?'PASS':'FAIL')+' '+checks.length+' checks');}
