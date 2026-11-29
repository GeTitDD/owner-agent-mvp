// 在真实 Electron/IPC/SDK 请求中验证修订切换、缓存与重启历史；模型回复仅为本机协议夹具。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { OwnerStore } from '../../src/owner-store.mjs';
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { canonical, sha256 } from '../../src/utils.mjs';
import { startApp, waitFor, capture, consoleErrors } from './lib/cdp.mjs';
import { startModelFixture, seedModelFixture } from './lib/model-fixture.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-memory-context-ui-'));
const shots=path.resolve(process.env.SHOTS_DIR||'.verify/memory-context-desktop');fs.mkdirSync(shots,{recursive:true});
const projectRoot=path.join(root,'project'),userData=path.join(root,'data');fs.mkdirSync(projectRoot);fs.mkdirSync(userData);
const ownerDb=path.join(root,'owner.sqlite'),knowledgeDb=path.join(root,'knowledge.sqlite');
const owner=new OwnerStore(ownerDb),personal=new PersonalKnowledgeStore(knowledgeDb),chats=new ChatSessionStore({db:owner.db});
owner.registerProject({id:'context',root:projectRoot,name:'更正依据验收：多行中文、长项目名与会话历史',primaryDomain:'software-engineering'});
const session=chats.createSession({projectId:'context',title:'更正知识后继续同一研发会话'});chats.markOpened(session.id);
const unit=personal.create({title:'边界核对',content:'OLD-SOURCE-ONLY：旧版没有核对完整前提。',kind:'claim',layer:'project',scope:'project',projectId:'context',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
model.setResponder(({body,event})=>{
 const content=JSON.stringify(body.messages);
 const answer=content.includes('OLD-SOURCE-ONLY')?'OLD-ANSWER-ONLY：我仍看到旧知识，这只能表示旧轮次所依据的内容。':content.includes('NEW-SOURCE-ONLY')?'NEW-ANSWER-ONLY：已依据更正后的记录回答，缺少前提时不能作必然判断。':'NO-SOURCE-ANSWER：本轮没有提供可用的知识，无法据此下结论。';
 event({role:'assistant',content:answer});event({},'stop');
});
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1',pstackSkills:path.join(root,'empty'),mattSkills:path.join(root,'empty')}));
const options={executable:process.env.OWNER_AGENT_PACKAGED_EXECUTABLE||'',userData,ownerDb,knowledgeDb,env:{OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,passed=false;const checks=[],screenshots=[];
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('OK '+name);};
const ev=code=>p.evaluate(code);
const start=async()=>{app=await startApp(options);p=app.panel;check('应用可输入',await waitFor(p,"!document.querySelector('#input').disabled"));};
const fill=async text=>{await ev("document.querySelector('#input').focus();document.querySelector('#input').select()");await p.send('Input.insertText',{text});};
const ask=async text=>{
 const before=model.requests.length,count=chats.getTranscript(session.id).messages.length;
 await fill(text);await ev("document.querySelector('#send').click()");
 check('提问完成并保存',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&!document.querySelector('.is-streaming')",20000)&&await waitFor(p,`document.querySelectorAll('#messages .msg').length>=${count+2}`,20000));
 check('本轮仅一个协议请求',model.requests.length===before+1);
 return {request:JSON.stringify(model.requests.at(-1).body.messages),message:chats.getTranscript(session.id).messages.at(-1)};
};
const shot=async name=>{await ev("document.querySelector('#messages .msg.agent:last-child')?.scrollIntoView({block:'end'})");await capture(p,path.join(shots,name+'.png'));screenshots.push(name+'.png');check(name+' 无横向溢出',await ev('document.documentElement.scrollWidth<=innerWidth+1'));};
try{
 await start();
 const first=await ask('边界核对：按当前保存的知识说明前提。');
 check('首轮实际 SDK 仅收到旧修订',first.request.includes('OLD-SOURCE-ONLY')&&!first.request.includes('NEW-SOURCE-ONLY'));
 check('首轮旧回答可追溯',first.message.text.includes('OLD-ANSWER-ONLY')&&first.message.blocks.some(block=>block.title==='本轮经验引用（只读）'&&JSON.stringify(block).includes(`[knowledge:${unit.id}@1]`)));
 const oldText=first.message.text,oldBlocks=canonical(first.message.blocks),oldRevisions=personal.revisions(unit.id);
 await fill('保留草稿\n多行中文的追问');
 // 使用与完整工作台相同的 CAS 保存入口模拟外部更正，不改原会话或已落库引用。
 personal.update(unit.id,{...unit,content:'NEW-SOURCE-ONLY：更正后的知识必须交代结论所需前提，前提未知就保留未知。'},{expectedRevision:1,actor:'fixture-reviewer',note:'隔离验收：更正来源说明'});
 check('更正知识不消费会话草稿',await ev("document.querySelector('#input').value==='保留草稿\\n多行中文的追问'"));
 const second=await ask('边界核对：依据更正记录继续说明。');
 check('同一活会话的新请求包含 r2 与更正正文',second.request.includes(`[knowledge:${unit.id}@2]`)&&second.request.includes('NEW-SOURCE-ONLY'));
 check('缓存和历史均没有把旧正文与旧回答再发给模型',!second.request.includes('OLD-SOURCE-ONLY')&&!second.request.includes('OLD-ANSWER-ONLY'));
 check('新回答及来源变化说明可见',second.message.text.includes('NEW-ANSWER-ONLY')&&await ev("document.querySelector('#messages .msg.agent:last-child').innerText.includes('依据核对')"));
 await shot('01-revised-context');
 await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});
 await shot('02-revised-dark-narrow');
 const third=await ask('边界核对：同一更正版本还有什么未知？');
 check('相同具体引用可继续，不混回旧修订',third.request.includes('NEW-SOURCE-ONLY')&&!third.request.includes('OLD-SOURCE-ONLY')&&!third.request.includes('OLD-ANSWER-ONLY'));
 check('相同有效依据不重复显示上下文变化提示',!third.message.blocks.some(block=>block.rows?.some(pair=>pair[0]==='依据核对')));
 check('旧回答与引用卡片原样保留',chats.getMessage(session.id,first.message.seq).text===oldText&&canonical(chats.getMessage(session.id,first.message.seq).blocks)===oldBlocks);
 check('原知识历史修订未改写',canonical(personal.revisions(unit.id).find(row=>row.revision===1))===canonical(oldRevisions.find(row=>row.revision===1)));
 check('当前渲染没有异常',consoleErrors(p).length===0);
 await app.stop();app=null;await start();
 const restarted=await ask('边界核对：重启后仍按更正版本说明。');
 check('重启补入历史也不重新发送旧知识结论',restarted.request.includes('NEW-SOURCE-ONLY')&&!restarted.request.includes('OLD-SOURCE-ONLY')&&!restarted.request.includes('OLD-ANSWER-ONLY'));
 check('有效版本下的历史回答仍保留为上下文',restarted.request.includes('缺少前提时不能作必然判断'));
 await shot('03-restarted-context');
 const current=personal.get(unit.id);personal.archiveSyncRecord({kind:'knowledge',id:unit.id,expectedStateHash:sha256(canonical(current))});
 const removed=await ask('边界核对：现在还提供了什么知识？');
 check('来源移出后缓存和历史均不续用，明确没有提供依据',!removed.request.includes('OLD-SOURCE-ONLY')&&!removed.request.includes('NEW-SOURCE-ONLY')&&!removed.request.includes('OLD-ANSWER-ONLY')&&!removed.request.includes('NEW-ANSWER-ONLY')&&removed.message.text.includes('NO-SOURCE-ANSWER'));
 check('移出来源不删除任何旧回答或引用',chats.getMessage(session.id,first.message.seq).text===oldText&&personal.listChatReferences({knowledgeId:unit.id}).some(row=>row.revision===1)&&personal.listChatReferences({knowledgeId:unit.id}).some(row=>row.revision===2));
 await shot('04-source-no-longer-provided');
 check('没有生成任务采用或收益记录',personal.listUsages().length===0&&personal.listFeedback().length===0);
 check('最终渲染没有异常',consoleErrors(p).length===0);passed=true;
}catch(error){if(p){await capture(p,path.join(shots,'failure.png')).catch(()=>{});fs.writeFileSync(path.join(shots,'failure-screen.txt'),await ev('document.body.innerText').catch(()=>''));}throw error;}
finally{
 if(app){fs.writeFileSync(path.join(shots,'electron.txt'),app.log.join(''));await app.stop();}
 fs.writeFileSync(path.join(shots,'result.json'),JSON.stringify({passed,assertions:checks.length,checks,screenshots,packaged:Boolean(options.executable),providerCalls:0,loopbackRequests:model.requests.length,scope:'isolated synthetic knowledge; actual Electron/IPC/SDK/SQLite; not real semantic or human benefit acceptance'},null,2));
 await model.close();owner.close();personal.close();if(passed)fs.rmSync(root,{recursive:true,force:true});
}
