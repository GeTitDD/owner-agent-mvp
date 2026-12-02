// 跨项目引用的实际界面验收：来源摘要、可点击修订、折叠证据与历史路径分类。
// 仅模型输出为本机协议夹具；项目关联、SDK、IPC、SQLite 与知识窗口均走真实实现。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';
import {PersonalKnowledgeStore} from '../../src/personal-store.mjs';
import {ChatSessionStore} from '../../src/chat-sessions.mjs';
import {startApp,waitFor,capture,connectCdp,consoleErrors,sleep} from './lib/cdp.mjs';
import {startModelFixture,seedModelFixture} from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-memory-references-'));
const shots=path.resolve(process.env.SHOTS_DIR||'.verify/memory-references');fs.mkdirSync(shots,{recursive:true});
const userData=path.join(root,'data');fs.mkdirSync(userData);
const ownerDb=path.join(root,'owner.sqlite'),knowledgeDb=path.join(root,'knowledge.sqlite');
const owner=new OwnerStore(ownerDb),personal=new PersonalKnowledgeStore(knowledgeDb),chats=new ChatSessionStore({db:owner.db});
const sourceName='来源工程：多线程协作与异步结果核对的长中文项目名 <只读>';
for(const id of ['home','source','unselected']){const dir=path.join(root,id);fs.mkdirSync(dir);owner.registerProject({id,root:dir,name:id==='source'?sourceName:'主项目与隔离项目 '+id,primaryDomain:id});}
const lesson=personal.recordLesson({projectId:'source',sourceRecordId:'source-record',phenomenon:'请求守卫',mechanism:'旧请求晚到',countermeasure:'比较身份再显示',scope:{layer:'project',projectId:'source',domainIds:[]},verificationStatus:'inferred'});
const seed=(projectId,content,extra={})=>personal.create({title:'请求守卫与结果保留的多行中文知识标题',content,kind:'claim',layer:'project',scope:'project',projectId,domains:[],tags:[],evidenceRefs:['fixture:evidence'],verificationStatus:'unverified',...extra});
const source=seed('source','来源原文：result.id !== expected.id 时不覆盖当前视图。\n证据历史路径：tests/source-only.py\n\n适用条件：切换后异步响应可能晚到\n例外 / 边界：需要保留结果时不能丢弃后台结果',{sourceRef:`knowledge-loop:lesson:${lesson.id}`});
seed('home','主项目的请求守卫需要核对当前实现。');seed('unselected','UNSELECTED-PRIVATE-MATERIAL');
const session=chats.createSession({projectId:'home',title:'跨项目引用体验验收'});chats.markOpened(session.id);
const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
const marker=`[knowledge:${source.id}@1]`,unknown=`[knowledge:${source.id}@99]`;
model.setResponder(async({event})=>{event({role:'assistant',content:`结论：需先核对来源条件。${marker}\n\n原文比较式：\`result.id !== expected.id\`。来源记忆记载 \`tests/source-only.py\`，本轮未重新读取。\n\n未提供的版本 ${unknown} 不能作为依据。\n\n\`记号示例 ${marker}\`\n\n尚未核实的另一条路径是 \`docs/unknown.md\`。`});await sleep(120);event({},'stop');});
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1',pstackSkills:path.join(root,'empty'),mattSkills:path.join(root,'empty')}));
const options={executable:process.env.OWNER_AGENT_PACKAGED_EXECUTABLE||'',userData,ownerDb,knowledgeDb,env:{OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,workbench,passed=false;const checks=[],screenshots=[];
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('OK '+name)};
const click=async(page,selector)=>{const point=await page.evaluate(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.getClientRects().length&&!e.disabled).at(-1);if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);assert.ok(point,selector);for(const type of ['mousePressed','mouseReleased'])await page.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})};
const fill=async text=>{await click(p,'#input');await p.evaluate("document.querySelector('#input').select()");await p.send('Input.insertText',{text})};
const shot=async(name,page=p)=>{if(page===p)check(name+' 临时提示已收起',await waitFor(p,"document.querySelector('#toast').hidden",6000));await capture(page,path.join(shots,name+'.png'));screenshots.push(name+'.png');check(name+' 页面无横向溢出',await page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))};
try{
 app=await startApp(options);p=app.panel;check('会话可输入',await waitFor(p,"!document.querySelector('#input').disabled"));
 await fill('@@');check('方法入口可打开',await waitFor(p,"!document.querySelector('#atPanel').hidden"));await click(p,'.at-method[data-at-method="project"]');check('来源项目可选择',await waitFor(p,"!!document.querySelector('.at-project-row[data-project=source]')"));
 await click(p,'.at-project-row[data-project=source] .at-project-head');check('来源经验计数就绪',await waitFor(p,"!!document.querySelector('.at-project-row[data-project=source] [data-project-material=experience]:not(:disabled)')"));await shot('01-material-selection');
 await click(p,'.at-project-row[data-project=source] [data-project-material=experience]');await click(p,'.at-project-link');check('关联胶囊保留来源名称',await waitFor(p,"!!document.querySelector('.link-capsule[data-project=source]')"));check('关联不调用模型',model.requests.length===0);
 await fill('请求守卫如何复用？请核对边界。');await click(p,'#send');check('回答完成并给出可点击具体修订',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!!document.querySelector('.memory-reference-link')"));
 check('只发送一次环回 SDK 请求',model.requests.length===1);const wire=JSON.stringify(model.requests[0].body.messages);
 check('模型收到已登记项目名称与比较式',wire.includes(sourceName)&&wire.includes('result.id !== expected.id'));
 check('未选项目不进入模型',!wire.includes('UNSELECTED-PRIVATE-MATERIAL'));
 check('只链接本轮已提供具体修订，代码与猜测版本保持原文',await p.evaluate(`document.querySelectorAll('.memory-reference-link').length===1&&document.querySelector('.memory-reference-link').innerText.includes(${JSON.stringify(sourceName)})&&document.querySelector('.bubble code').innerText.includes('!==')&&document.querySelector('.msg.agent .bubble').innerText.includes(${JSON.stringify(unknown)})`));
 check('证据默认折叠且完整保留',await p.evaluate(`(()=>{const d=document.querySelector('.msg.agent .block-kv-details');return d&&!d.open&&d.textContent.includes('result.id !== expected.id')&&d.textContent.includes(${JSON.stringify(source.id)})})()`));
 const message=chats.getTranscript(session.id).messages.find(m=>m.role==='assistant');const receipt=message.blocks.find(b=>b.referenceTurnId);
 check('引用快照保存来源名与完整摘要',receipt.referenceItems.some(i=>i.id===source.id&&i.projectName===sourceName&&i.referenceHash.length===64));
 check('来源路径不误报缺失，新增未知路径仍警告',message.text.includes('没有找到')&&message.text.includes('docs/unknown.md')&&!/没有找到[^）]*source-only/u.test(message.text));
 check('文件来源行说明未重新核对',message.blocks.some(b=>b.title==='文件引用'&&JSON.stringify(b.rows).includes('记忆路径（未重新核对）')&&JSON.stringify(b.rows).includes(sourceName)));
 await p.evaluate("document.querySelector('.memory-reference-link').scrollIntoView({block:'start'})");await shot('02-inline-source-light');
 await p.evaluate("document.querySelector('[data-receipt-action=open-knowledge-workbench]').scrollIntoView({block:'center'})");await shot('03-summary-and-collapsed-evidence');
 await click(p,'.reply-details > summary');await click(p,'.block-kv-details > summary');check('点击可展开完整依据',await p.evaluate("document.querySelector('.block-kv-details').open"));await shot('04-expanded-evidence');await click(p,'.block-kv-details > summary');
 await fill('保留这段尚未发送的草稿\n多行中文');await click(p,'.memory-reference-link');
 let target;for(let n=0;n<70;n++){target=(await fetch(`http://127.0.0.1:${app.port}/json/list`).then(r=>r.json())).find(t=>t.title==='Owner Knowledge Workbench');if(target)break;await sleep(100)}check('正文引用直接打开来源工作台',!!target);
 workbench=await connectCdp(target.webSocketDebuggerUrl);await workbench.send('Runtime.enable');await workbench.send('Page.enable');
 check('打开具体来源项目与引用版本',await waitFor(workbench,"document.querySelector('#editProject')?.value==='source'&&document.querySelector('#referenceNotice')?.innerText.includes('r1')"));await shot('05-source-workbench',workbench);
 check('打开引用不消费草稿',await p.evaluate("document.querySelector('#input').value==='保留这段尚未发送的草稿\\n多行中文'"));
 const ref=personal.listChatReferences({knowledgeId:source.id})[0];
 const rejected=await p.evaluate(`window.companion.knowledge.open({sessionId:${JSON.stringify(session.id)},projectId:'home',identity:${JSON.stringify({...ref,referenceHash:'f'.repeat(64)})}})`);
 check('主进程拒绝伪造具体引用摘要',rejected.ok===false);
 await p.send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.evaluate("document.querySelector('.memory-reference-link').scrollIntoView({block:'start'})");await shot('06-dark-narrow-inline');
 await p.evaluate("document.querySelector('[data-receipt-action=open-knowledge-workbench]').scrollIntoView({block:'center'})");await shot('07-dark-narrow-summary');
 await workbench.send('Page.navigate',{url:new URL('/observer',target.url).href});check('知识窗口可暂时离开详情页',await waitFor(workbench,"location.pathname==='/observer'"));
 check('正文来源按钮键盘可聚焦',await p.evaluate("document.querySelector('.memory-reference-link').focus();document.activeElement.classList.contains('memory-reference-link')"));await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
 check('Enter 重新定位来源知识窗口',await waitFor(workbench,"location.pathname==='/'&&document.querySelector('#editProject')?.value==='source'&&document.querySelector('#referenceNotice')?.innerText.includes('r1')"));
 check('核对来源不写知识或产生采用收益',personal.get(source.id).revision===1&&personal.get(source.id).verificationStatus==='unverified'&&personal.listFeedback().length===0&&personal.listUsages().length===0);
 check('界面无异常',consoleErrors(p).length===0);workbench.close();workbench=null;await app.stop();app=null;
 app=await startApp(options);p=app.panel;check('重启后引用与折叠状态默认可恢复',await waitFor(p,"!!document.querySelector('.memory-reference-link')&&!!document.querySelector('.block-kv-details:not([open])')"));check('重启和核对未新增模型调用',model.requests.length===1);await shot('08-restored-source-reference');passed=true;
}catch(error){if(p)await capture(p,path.join(shots,'failure.png')).catch(()=>{});throw error}
finally{if(workbench)workbench.close();if(app){fs.writeFileSync(path.join(shots,'electron.txt'),app.log.join(''));await app.stop()}await model.close();owner.close();personal.close();fs.writeFileSync(path.join(shots,'result.json'),JSON.stringify({passed,assertions:checks.length,checks,screenshots,packaged:Boolean(options.executable),providerCalls:0,loopbackRequests:model.requests.length,scope:'synthetic isolated projects and responses; real SDK/IPC/SQLite/native UI; not semantic human acceptance'},null,2));if(passed)fs.rmSync(root,{recursive:true,force:true});else console.log('KEPT '+root)}
