// 真实应用中从引用进入知识工作台、通过界面保存修订再追问；模型和 Gateway 均为本机协议夹具。
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';import {PersonalKnowledgeStore} from '../../src/personal-store.mjs';import {ChatSessionStore} from '../../src/chat-sessions.mjs';
import {startApp,waitFor,capture,consoleErrors,connectCdp} from './lib/cdp.mjs';import {startModelFixture,seedModelFixture} from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-knowledge-edit-ui-')),shots=path.resolve(process.env.SHOTS_DIR||'.verify/knowledge-edit-desktop');fs.mkdirSync(shots,{recursive:true});
const userData=path.join(root,'data');fs.mkdirSync(userData);const ownerDb=path.join(root,'owner.sqlite'),knowledgeDb=path.join(root,'knowledge.sqlite');
const owner=new OwnerStore(ownerDb),personal=new PersonalKnowledgeStore(knowledgeDb),chats=new ChatSessionStore({db:owner.db});
for(const id of ['a','b']){const dir=path.join(root,id);fs.mkdirSync(dir);owner.registerProject({id,root:dir,name:'知识编辑归属与长中文项目名 '+id,primaryDomain:'software-engineering'});}
const session=chats.createSession({projectId:'a',title:'从本轮引用更正知识'});chats.markOpened(session.id);
const seed=(projectId,content)=>personal.create({title:'并发边界核对',content,kind:'claim',layer:'project',scope:'project',projectId,domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
const original=seed('a','OLD-KNOWLEDGE-BODY：并发边界需要核对完整前提。'),foreign=seed('b','FOREIGN-PROJECT-ONLY：同名知识不应被编辑。');
const decision=personal.create({title:'决策状态保留',content:'决策状态保留：继续使用当前路径。',kind:'decision',layer:'project',scope:'project',projectId:'a',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified',decisionStatus:'active',decision:{reason:'测试决策的类型与生效状态不因正文更正变化',history:[]}});
const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
model.setResponder(({body,event})=>{const content=JSON.stringify(body.messages);event({role:'assistant',content:content.includes('OLD-KNOWLEDGE-BODY')?'OLD-REPLY：依据旧记录回答。':'NEW-REPLY：依据修订后的本轮知识回答，未确认的前提仍未知。'});event({},'stop');});
const gateway=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>Isolated Gateway Fixture</title><h1>Gateway fixture</h1>');});await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));const gatewayUrl='http://127.0.0.1:'+gateway.address().port;
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl,pstackSkills:path.join(root,'empty'),mattSkills:path.join(root,'empty')}));
const options={executable:process.env.OWNER_AGENT_PACKAGED_EXECUTABLE||'',userData,ownerDb,knowledgeDb,env:{OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,workbench,passed=false;const checks=[],screenshots=[];const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('OK '+name);};
const click=async(page,selector,last=false)=>{const point=await page.evaluate(`(()=>{const all=[...document.querySelectorAll(${JSON.stringify(selector)})];const e=${last?'all.at(-1)':'all[0]'};if(!e||e.disabled)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);assert.ok(point,'可操作 '+selector);for(const type of ['mousePressed','mouseReleased'])await page.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});};
const fill=async(page,selector,value)=>{await click(page,selector);await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);await page.send('Input.insertText',{text:value});};
const shot=async(page,name)=>{if(name==='05-decision-type-preserved')await page.evaluate("document.querySelector('#detailPanel').scrollIntoView({block:'start'})");await capture(page,path.join(shots,name+'.png'));screenshots.push(name+'.png');check(name+' 无横向溢出',await page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'));};
const targets=()=>fetch('http://127.0.0.1:'+app.port+'/json/list').then(r=>r.json());
const waitKnowledge=async()=>{for(let n=0;n<50;n++){const target=(await targets()).find(t=>t.title==='Owner Knowledge Workbench'&&!t.url.startsWith(gatewayUrl));if(target)return target;await new Promise(resolve=>setTimeout(resolve,100));}return null;};
try{
 app=await startApp(options);p=app.panel;check('会话可输入',await waitFor(p,"!document.querySelector('#input').disabled"));
 await fill(p,'#input','并发边界核对');await click(p,'#send');check('首轮回答保存真实引用',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!!document.querySelector('[data-receipt-action=reference-feedback]')")&&model.requests.length===1);
 check('本轮引用提供可见的知识工作台入口',await p.evaluate("!!document.querySelector('[data-receipt-action=open-knowledge-workbench]')"));
 // 先打开独立 Gateway，知识操作不能误复用它；测试不访问个人 Gateway。
 await p.evaluate('window.companion.openFull()');check('隔离 Gateway 已打开',(await targets()).some(t=>t.url.startsWith(gatewayUrl)));
 await fill(p,'#input','保持在原会话的未发送草稿\n多行中文');await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 const target=await waitKnowledge();check('引用入口打开本机知识窗口',Boolean(target));workbench=await connectCdp(target.webSocketDebuggerUrl);await workbench.send('Runtime.enable');await workbench.send('Page.enable');
 check('自动定位本轮项目与具体知识',await waitFor(workbench,`document.querySelector('#editTitle')?.value==='并发边界核对'&&document.querySelector('#editProject')?.value==='a'&&document.querySelector('#editContent')?.value.includes('OLD-KNOWLEDGE-BODY')`));
 check('保留原 Gateway 窗口',(await targets()).some(t=>t.url.startsWith(gatewayUrl)));
 check('打开工作台未调用模型或保存知识',model.requests.length===1&&personal.get(original.id).revision===1&&personal.get(foreign.id).revision===1);
 check('引用版本与当前编辑版本清楚展示',await workbench.evaluate("document.querySelector('#referenceNotice')?.innerText.includes('r1')"));await shot(workbench,'01-current-knowledge');
 await workbench.evaluate(`window.__referenceFetch=window.fetch;window.__referenceHeld=false;window.fetch=(url,options)=>{if(url===${JSON.stringify('/api/knowledge/'+original.id)}&&!window.__referenceHeld){window.__referenceHeld=true;return new Promise(resolve=>{window.__releaseReference=()=>resolve(window.__referenceFetch.call(window,url,options));});}return window.__referenceFetch.call(window,url,options);};`);
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);check('定位读取可异步等待',await waitFor(workbench,'window.__referenceHeld'));
 await click(workbench,'#newBtn');await workbench.evaluate('window.__releaseReference();window.fetch=window.__referenceFetch');
 check('较早定位响应不能覆盖较新的新建意图',await waitFor(p,"![...document.querySelectorAll('[data-receipt-action=open-knowledge-workbench]')].at(-1)?.disabled")&&await workbench.evaluate("document.querySelector('#editTitle')?.value===''&&document.querySelector('#knowledgeForm button[type=submit]').textContent==='创建知识'"));
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);check('空新建表单可重新定位原知识',await waitFor(workbench,"document.querySelector('#editContent')?.value.includes('OLD-KNOWLEDGE-BODY')"));

 await fill(workbench,'#editContent','DRAFT-TO-KEEP：并发边界草稿\n前提仍待核对。');
 await click(workbench,'#newBtn');check('新建操作不丢当前未保存草稿',await workbench.evaluate("document.querySelector('#editContent').value.includes('DRAFT-TO-KEEP')&&document.querySelector('#editTitle').value==='并发边界核对'"));
 await click(workbench,`#knowledgeList button[data-id="${foreign.id}"]`);check('点选同名其它条目也保留当前草稿与归属',await waitFor(workbench,"document.querySelector('#toast')?.textContent.includes('未保存')")&&await workbench.evaluate("document.querySelector('#editContent').value.includes('DRAFT-TO-KEEP')&&document.querySelector('#editProject').value==='a'"));
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 check('重复打开不丢未保存内容',await waitFor(workbench,"document.querySelector('#editContent')?.value.includes('DRAFT-TO-KEEP')&&document.querySelector('#toast')?.textContent.includes('未保存')"));
 await workbench.evaluate("window.__originalReferenceOpen=window.openReferencedKnowledge;window.openReferencedKnowledge=()=>{throw Error('fixture workbench navigation failure');}");
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 await workbench.evaluate('window.openReferencedKnowledge=window.__originalReferenceOpen');
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 check('定位失败后的重试也不刷新或丢弃工作台草稿',await waitFor(workbench,"document.querySelector('#editContent')?.value.includes('DRAFT-TO-KEEP')&&document.querySelector('#toast')?.textContent.includes('未保存')"));
 await fill(workbench,'#editRelations','{invalid');await click(workbench,'#knowledgeForm button[type=submit]');
 check('无效字段拒绝保存并保留全部输入',await waitFor(workbench,"document.querySelector('#toast')?.textContent.includes('有效 JSON')")&&personal.get(original.id).revision===1&&await workbench.evaluate("document.querySelector('#editRelations').value==='{invalid'&&document.querySelector('#editContent').value.includes('DRAFT-TO-KEEP')"));
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);check('无效字段也不会因定位被清空',await waitFor(workbench,"document.querySelector('#toast')?.textContent.includes('未保存')")&&await workbench.evaluate("document.querySelector('#editRelations').value==='{invalid'"));await fill(workbench,'#editRelations','{}');


 // 另一连接模拟并行保存；本页仍持有 r1，真正表单提交必须显示冲突并保留草稿。
 personal.update(original.id,{...original,content:'EXTERNAL-R2：另一处先保存了并发边界。'},{expectedRevision:1,actor:'fixture-peer',note:'隔离并发验收'});
 await click(workbench,'#knowledgeForm button[type=submit]');check('并行旧表单拒绝且原输入保留',await waitFor(workbench,"document.querySelector('#toast')?.textContent.includes('Revision conflict')")&&await workbench.evaluate("document.querySelector('#editContent').value.includes('DRAFT-TO-KEEP')")&&personal.get(original.id).revision===2);await shot(workbench,'02-stale-save-preserves-draft');
 // 用户明确撤销本页编辑后再打开旧引用；无需靠刷新页面摆脱冲突，也不偷偷恢复旧知识。
 await click(workbench,'#discardEditBtn');check('撤销本次编辑不写知识或改变对方修订',await workbench.evaluate("document.querySelector('#editContent').value.includes('OLD-KNOWLEDGE-BODY')")&&personal.get(original.id).revision===2);
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 check('旧引用打开时标明 r1 与当前 r2',await waitFor(workbench,"document.querySelector('#referenceNotice')?.innerText.includes('r1')&&document.querySelector('#referenceNotice')?.innerText.includes('r2')&&document.querySelector('#editContent')?.value.includes('EXTERNAL-R2')"));await shot(workbench,'03-old-reference-current-revision');
 await fill(workbench,'#editContent','NEW-KNOWLEDGE-BODY：并发边界修订已注明必要前提；缺少前提不能作必然结论。');await click(workbench,'#knowledgeForm button[type=submit]');
 check('通过工作台真实表单保存 r3',await waitFor(workbench,"document.querySelector('#toast')?.textContent.includes('已保存新修订')")&&personal.get(original.id).revision===3&&personal.get(original.id).content.includes('NEW-KNOWLEDGE-BODY'));
 check('同名其它项目知识完全保留',personal.get(foreign.id).content===foreign.content&&personal.get(foreign.id).revision===1);
 check('当前知识仍为未验证',personal.get(original.id).verificationStatus==='unverified');
 await workbench.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await workbench.send('Emulation.setDeviceMetricsOverride',{width:800,height:800,deviceScaleFactor:1,mobile:false});await shot(workbench,'04-saved-dark-minimum-width');
 check('原会话草稿未消费',await p.evaluate("document.querySelector('#input').value==='保持在原会话的未发送草稿\\n多行中文'"));
 await fill(p,'#input','并发边界核对：按修订后的记录继续。');await click(p,'#send');check('回原会话再问完成',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!document.querySelector('.is-streaming')")&&model.requests.length===2);
 const wire=JSON.stringify(model.requests.at(-1).body.messages);check('后续真实 SDK 请求仅含 r3 正文',wire.includes('NEW-KNOWLEDGE-BODY')&&wire.includes(`[knowledge:${original.id}@3]`)&&!wire.includes('OLD-KNOWLEDGE-BODY')&&!wire.includes('OLD-REPLY'));
 check('工作台浏览其它项目不会将其知识送入会话模型',!wire.includes('FOREIGN-PROJECT-ONLY'));
 check('旧 r1/r2 历史完整保留',personal.revisions(original.id).some(row=>row.revision===1&&row.payload.content.includes('OLD-KNOWLEDGE-BODY'))&&personal.revisions(original.id).some(row=>row.revision===2&&row.payload.content.includes('EXTERNAL-R2')));
 const sibling=personal.create({...personal.get(original.id),id:undefined,title:'并发边界核对补充',content:'SIBLING-KNOWLEDGE：另一条可核对的前提。'});
 await fill(p,'#input','并发边界核对：同时核对两条记录。');await click(p,'#send');check('多引用问答完成',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!document.querySelector('.is-streaming')")&&model.requests.length===3);
 await fill(p,'#input','多引用选择时仍需保留的草稿');await click(p,'[data-receipt-action=open-knowledge-workbench]',true);check('多引用先选择，不擅自打开第一条',await waitFor(p,"document.querySelector('#messages .msg.agent:last-child').innerText.includes('选择要在本机工作台核对的知识')")&&model.requests.length===3);
 const choice=chats.getTranscript(session.id).messages.at(-1).blocks.findIndex(block=>block.feedbackIdentity?.id===sibling.id);
 check('选择卡绑定所提供的具体知识',choice>=0);
 check('多引用选择卡不消费会话草稿',await p.evaluate("document.querySelector('#input').value==='多引用选择时仍需保留的草稿'"));
 await click(p,`#messages .msg.agent:last-child [data-block-index="${choice}"] [data-receipt-action=open-knowledge-workbench]`);
 check('选择后打开相应知识而非同名其它项目',await waitFor(workbench,"document.querySelector('#editTitle')?.value==='并发边界核对补充'&&document.querySelector('#editProject')?.value==='a'"));
 check('从选择卡定位后会话草稿仍保留',await p.evaluate("document.querySelector('#input').value==='多引用选择时仍需保留的草稿'"));
 await fill(p,'#input','决策状态保留');await click(p,'#send');check('决策引用问答完成',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!document.querySelector('.is-streaming')")&&model.requests.length===4);
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);check('既有决策保留类型和状态说明',await waitFor(workbench,"document.querySelector('#editKind')?.value==='decision'&&document.querySelector('#editKind').disabled&&document.querySelector('#editVerification').disabled&&document.querySelector('#detailPanel .detail-heading').innerText.includes('决策 · 生效中')"));
 await fill(workbench,'#editContent','决策状态保留：更正正文描述，保留原有选择与理由。');await click(workbench,'#knowledgeForm button[type=submit]');
 check('决策正文保存不转换为普通笔记或改变生效状态',await waitFor(workbench,"document.querySelector('#detailPanel .eyebrow')?.textContent.includes('REV 2')&&document.querySelector('#editContent')?.value==='决策状态保留：更正正文描述，保留原有选择与理由。'")&&personal.get(decision.id).revision===2&&personal.get(decision.id).kind==='decision'&&personal.get(decision.id).decisionStatus==='active'&&JSON.stringify(personal.get(decision.id).decision)===JSON.stringify(decision.decision));await shot(workbench,'05-decision-type-preserved');
 await workbench.send('Page.navigate',{url:new URL('/observer',target.url).href});check('工作台窗口可离开知识页面',await waitFor(workbench,"location.pathname==='/observer'"));
 await click(p,'[data-receipt-action=open-knowledge-workbench]',true);
 check('重新打开会回本机知识页面而不向其它页面传递条目身份',await waitFor(workbench,"location.pathname==='/'&&document.querySelector('#editKind')?.value==='decision'&&document.querySelector('#referenceNotice')?.innerText.includes('r2')"));

 const firstReference=personal.listChatReferences({knowledgeId:original.id}).find(row=>row.revision===1),otherSession=chats.createSession({projectId:'b'});
 const rejected=await p.evaluate(`window.companion.knowledge.open({sessionId:${JSON.stringify(otherSession.id)},projectId:'b',identity:${JSON.stringify(firstReference)}})`);
 check('其它会话不能借旧引用定位知识',rejected.ok===false&&personal.get(foreign.id).revision===1);
 await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});await p.evaluate("document.querySelector('#messages .msg.agent:last-child')?.scrollIntoView({block:'end'})");await shot(p,'06-chat-entry-dark-narrow');


 check('没有制造采用或收益记录',personal.listUsages().length===0&&personal.listFeedback().length===0);check('两处界面无未预期渲染异常',consoleErrors(p).length===0&&consoleErrors({...workbench,events:workbench.events.filter(event=>!JSON.stringify(event).includes('fixture workbench navigation failure'))}).length===0);passed=true;
}catch(error){if(p)await capture(p,path.join(shots,'failure-chat.png')).catch(()=>{});if(workbench){await capture(workbench,path.join(shots,'failure-workbench.png')).catch(()=>{});fs.writeFileSync(path.join(shots,'failure-screen.txt'),await workbench.evaluate('document.body.innerText').catch(()=>''));}throw error;}
finally{if(workbench)workbench.close();if(app){fs.writeFileSync(path.join(shots,'electron.txt'),app.log.join(''));await app.stop();}await model.close();gateway.closeAllConnections();await new Promise(resolve=>gateway.close(resolve));owner.close();personal.close();fs.writeFileSync(path.join(shots,'result.json'),JSON.stringify({passed,assertions:checks.length,checks,screenshots,packaged:Boolean(options.executable),providerCalls:0,loopbackRequests:model.requests.length,scope:'synthetic isolated knowledge, real app/workbench UI/HTTP/SDK/SQLite; Gateway fixture, delayed read and explicit navigation failure injection; native tray menu dispatch not automated; not human semantic acceptance'},null,2));if(passed)fs.rmSync(root,{recursive:true,force:true});}
