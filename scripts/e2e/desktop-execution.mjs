// 技能执行授权真实旅程；仅模型输出由localhost代替，文件、命令、IPC与存储为真实实现。
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';import {ChatSessionStore} from '../../src/chat-sessions.mjs';
import {startApp,waitFor,capture,consoleErrors} from './lib/cdp.mjs';import {seedModelFixture,startModelFixture} from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-execution-ui-')),shots=path.resolve(process.env.SHOTS_DIR||'.verify/execution/desktop');fs.mkdirSync(shots,{recursive:true});
const project=path.join(root,'project');fs.mkdirSync(project);fs.writeFileSync(path.join(project,'app.mjs'),'export const answer = 1;\n');
const owner=new OwnerStore(path.join(root,'owner.sqlite'));owner.registerProject({id:'alpha',name:'技能完整执行授权验收项目',root:project});const chats=new ChatSessionStore({db:owner.db}),a=chats.createSession({projectId:'alpha'}).id,b=chats.createSession({projectId:'alpha'}).id;chats.markOpened(a);
const userData=path.join(root,'data');fs.mkdirSync(userData);const server=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),server.baseUrl);fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1'}));
let mode='write',fixtureError;const command='printf COMMAND-AUTHORIZED';
server.setResponder(({body,event})=>{try{
 const user=body.messages.filter(m=>m.role==='user').at(-1);const after=body.messages.slice(body.messages.indexOf(user)+1).filter(m=>m.role==='tool');
 const tools=mode==='edit'?[{name:'edit',args:{path:'app.mjs',oldText:'answer = 2',newText:'answer = 3'}}]:mode==='write'?[{name:'write',args:{path:'app.mjs',content:'export const answer = 2;\n'}}]:mode==='cancel'?[{name:'bash',args:{command:'sleep 30'}}]:[{name:'bash',args:{command}}];
 const next=tools[after.length];
 if(next){event({role:'assistant',tool_calls:[{index:0,id:'exec-'+Math.random().toString(36).slice(2),type:'function',function:{name:next.name,arguments:JSON.stringify(next.args)}}]});event({},'tool_calls');}
 else{const received=JSON.stringify(after);event({role:'assistant',content:received.includes('未授权')?'操作未授权，未执行。':'实际工具执行已完成，请核对结果。'});event({},'stop');}
}catch(error){fixtureError=error;event({role:'assistant',content:'夹具失败'});event({},'stop');}});
const options={userData,ownerDb:path.join(root,'owner.sqlite'),knowledgeDb:path.join(root,'knowledge.sqlite'),env:{OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p;const checks=[];const check=(label,value)=>{assert.ok(value,label);checks.push(label);console.log('OK '+label);};const ev=code=>p.evaluate(code);
const click=async selector=>{const point=await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||!e.getClientRects().length)throw Error('不可点击 '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});};
const fill=async text=>{await click('#input');await ev("document.querySelector('#input').select()");await p.send('Input.insertText',{text});};
const send=async text=>{await fill(text);await click('#send');};const done=async()=>check('本轮结束',await waitFor(p,"document.querySelector('#send').textContent==='发送'",15000));
const pending=async()=>check('实际工具等待授权',await waitFor(p,"!!document.querySelector('.execution-permission [data-permission-action=once]:not(:disabled)')"));
const choose=async action=>{await click(`.execution-permission [data-permission-action=${action}]`);await done();};
const shot=async name=>{await ev("[...document.querySelectorAll('.execution-permission')].at(-1)?.scrollIntoView({block:'center'})");await capture(p,path.join(shots,name+'.png'));check(name+' 无横向溢出',await ev("document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.execution-permission')].every(e=>e.scrollWidth<=e.clientWidth+1)"));};
const select=async id=>{if(await ev("document.querySelector('#sessionPopover').hidden"))await click('#sessionToggle');await click(`.session-row[data-id="${id}"] [data-act=switch]`);await waitFor(p,`document.querySelector('.session-row[data-id="${id}"]')?.dataset.current==='true'&&!document.querySelector('#input').disabled`);if(!await ev("document.querySelector('#sessionPopover').hidden"))await click('#sessionToggle');};
try{
 app=await startApp(options);p=app.panel;check('应用就绪',await waitFor(p,"!document.querySelector('#input').disabled"));
 await send('修改文本，先等待我的授权。');await pending();check('确认前文件未修改',fs.readFileSync(path.join(project,'app.mjs'),'utf8').includes('answer = 1'));await shot('01-write-permission');await select(b);check('另一会话不显示授权请求',await ev("!document.querySelector('.execution-permission')"));await select(a);await pending();check('切回原会话恢复待授权请求',true);await choose('deny');check('拒绝后原文保留',fs.readFileSync(path.join(project,'app.mjs'),'utf8').includes('answer = 1'));
 await send('允许本会话修改项目文本。');await pending();await choose('session');check('授权后实际写入',fs.readFileSync(path.join(project,'app.mjs'),'utf8').includes('answer = 2'));
 mode='edit';await send('使用唯一替换编辑。');await done();check('同会话项目授权复用',fs.readFileSync(path.join(project,'app.mjs'),'utf8').includes('answer = 3'));
 mode='command';await send('执行验证命令。');await pending();check('命令提示明确本机权限与非沙箱',await ev("document.querySelector('.execution-permission').textContent.includes('工作目录不是沙箱')"));await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await shot('02-command-dark');await p.send('Emulation.setDeviceMetricsOverride',{width:380,height:620,deviceScaleFactor:1,mobile:false});await shot('03-command-narrow');await p.send('Emulation.clearDeviceMetricsOverride');await choose('session');
 await send('再次执行同一命令。');await done();check('确切命令复用本会话授权',chats.getSession(a).messages.at(-1).blocks.some(block=>block.title==='执行记录'));
 await select(b);await send('另一个会话执行同一命令。');await pending();check('授权不跨会话',true);await choose('deny');
 await select(a);await click('#configToggle');check('设置可打开',await waitFor(p,"!document.querySelector('#configBox').hidden&&!document.querySelector('#configSave').disabled"));await click('#revokeChatPermissions');await click('#configClose');await send('撤销授权后重新验证。');await pending();await choose('deny');
 mode='cancel';await send('执行较慢命令，之后停止。');await pending();await click('.execution-permission [data-permission-action=once]');check('命令开始执行',await waitFor(p,"document.querySelector('.execution-permission-status')?.textContent.includes('已允许')"));await click('#send');await done();check('停止后操作状态取消',chats.getSession(a).messages.at(-1).text.includes('已停止'));await shot('04-cancelled');
 check('拒绝后没有伪报成功',chats.getSession(b).messages.at(-1).text.includes('未授权'));check('模型夹具协议通过',!fixtureError);check('无渲染异常',consoleErrors(p).length===0);
 fs.writeFileSync(path.join(shots,'acceptance.json'),JSON.stringify({checks,platform:process.platform,root},null,2));console.log('PASS '+checks.length);
}catch(error){if(p){await capture(p,path.join(shots,'FAILED.png')).catch(()=>{});console.error(await ev('document.body.innerText').catch(()=>''));console.error(consoleErrors(p));}console.error(app?.log.join('').slice(-1800));throw error;}finally{await app?.stop();await server.close();owner.close();}
