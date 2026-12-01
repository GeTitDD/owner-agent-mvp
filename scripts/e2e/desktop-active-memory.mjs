// T03 接入验收：实际 Electron/SDK/SQLite；启用/回退由宿主底座执行，尚不代替 T04 的界面旅程。
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {OwnerStore} from '../../src/owner-store.mjs';import {PersonalKnowledgeStore} from '../../src/personal-store.mjs';
import {ChatSessionStore} from '../../src/chat-sessions.mjs';import {DreamingStore} from '../../src/knowledge/dreaming-store.mjs';
import {MemoryVersions} from '../../src/knowledge/memory-versions.mjs';import {dreamingMaterial} from '../../src/knowledge/dreaming-contract.mjs';
import {dreamingReply} from '../../tests/helpers/dreaming-fixture.mjs';
import {startApp,waitFor,capture,consoleErrors} from './lib/cdp.mjs';import {startModelFixture,seedModelFixture} from './lib/model-fixture.mjs';
const flow=process.argv.includes('--flow');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-active-memory-ui-')),shots=path.resolve(process.env.SHOTS_DIR||(flow?'.verify/memory-activation':'.verify/active-memory-projection'));fs.mkdirSync(shots,{recursive:true});
const userData=path.join(root,'data');fs.mkdirSync(userData);const ownerDb=path.join(root,'owner.sqlite'),knowledgeDb=path.join(root,'knowledge.sqlite');
const owner=new OwnerStore(ownerDb),personal=new PersonalKnowledgeStore(knowledgeDb),chats=new ChatSessionStore({db:owner.db});
for(const id of ['a','b']){const dir=path.join(root,id);fs.mkdirSync(dir);owner.registerProject({id,root:dir,name:`活跃版本 ${id}：多行中文与历史引用核对`,primaryDomain:'software-engineering'});}
const session=chats.createSession({projectId:'a',title:'切换依据后继续提问'});chats.markOpened(session.id);
const add=changes=>personal.create({title:'读取重试',content:'读取前核对幂等性，写入需另行确认。',kind:'claim',scope:'project',layer:'project',projectId:'a',domains:['software-engineering'],...changes});
const anchor=add({title:'独立人工依据',content:'人工依据锚点，不代表独立实验。'}),evidenceRef=`knowledge:${anchor.id}@1`;
const originals=['甲','乙'].map(suffix=>add({title:`读取重试旧依据${suffix}`,content:`旧依据唯一标记${suffix}：读取失败先核对幂等性，非幂等写入不得直接重试。`,evidenceRefs:[evidenceRef]}));
const dreaming=new DreamingStore({personalStore:personal}),material=dreamingMaterial({personalStore:personal,projectIds:['a'],sourceIds:originals.map(row=>row.id)});
const run=dreaming.enqueue({material,model:'fixture-local/check',contextKey:`a:${session.id}`}),claim=dreaming.claim(run.id);dreaming.beginPrompt(run.id,claim.token);
const done=dreaming.complete(run.id,claim.token,dreamingReply(material,{title:'读取重试整理后依据',proposal:'整理后唯一标记：只对核对幂等性的读取重试，保留非幂等写入例外。',evidenceRefs:[evidenceRef]}));
let card=dreaming.candidate(done.candidateIds[0]);card=dreaming.decide({id:card.id,decision:'accepted',expectedHash:card.expectedHash,expectedRevision:0});
const versions=new MemoryVersions({personalStore:personal,dreamingStore:dreaming,projectExists:id=>Boolean(owner.getProject(id))});
const model=await startModelFixture(),piHome=path.join(root,'pi');seedModelFixture(path.join(piHome,'agent'),model.baseUrl);
model.setResponder(async({event})=>{event({role:'assistant',content:`本机接入验收回答 ${model.requests.length}，请核对本轮提供的具体依据。`});event({},'stop');});
const configuration={model:'fixture-local/check',gatewayUrl:'http://127.0.0.1:1',pstackSkills:path.join(root,'empty'),mattSkills:path.join(root,'empty')};
fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify(configuration));
const options={executable:process.env.OWNER_AGENT_PACKAGED_EXECUTABLE||'',userData,ownerDb,knowledgeDb,env:{OWNER_AGENT_CHAT_FAKE:'0',OWNER_AGENT_PI_HOME:piHome,OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,passed=false;const checks=[],screenshots=[];const ev=code=>p.evaluate(code);const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log('OK '+name);};
const start=async()=>{app=await startApp(options);p=app.panel;check('应用可输入',await waitFor(p,"!document.querySelector('#input').disabled"));};
const click=async(selector,last=false)=>{const probe=`(()=>{const all=[...document.querySelectorAll(${JSON.stringify(selector)})],e=${last?'all.at(-1)':'all[0]'};if(!e||e.disabled)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,ready:e.contains(document.elementFromPoint(x,y))};})()`;assert.ok(await waitFor(p,`${probe}?.ready`,7000),'控件可点击 '+selector);const point=await ev(probe);for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',clickCount:1});};
const ask=async()=>{const count=model.requests.length;await click('#input');await p.send('Input.insertText',{text:'读取重试之前怎样核对幂等性？'});await click('#send');check(`第 ${count+1} 次真实 SDK 回环完成`,await waitFor(p,`document.querySelector('#send').textContent==='发送'&&document.querySelector('#messages .msg:last-child').innerText.includes('本机接入验收回答 ${count+1}')`,20000)&&model.requests.length===count+1);return model.requests.at(-1).body;};
const users=body=>body.messages.filter(row=>row.role==='user');
const prompt=body=>{const content=users(body).at(-1).content;return typeof content==='string'?content:content.map(row=>row.text||'').join('\n');};
const shot=async name=>{await ev("document.querySelector('#messages .msg:last-child')?.scrollIntoView({block:'end'})");await capture(p,path.join(shots,name+'.png'));screenshots.push(name+'.png');check(name+' 无横向溢出',await ev('document.documentElement.scrollWidth<=innerWidth+1'));};
const references=()=>personal.listChatReferences({limit:1000});
const field=name=>`[data-experience-field=${name}]`;
const fill=async(selector,value)=>{await click(selector,true);await ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].at(-1);e.focus();e.select();})()`);await p.send('Input.insertText',{text:value});};
const local=async text=>{await fill('#input',text);await click('#send');check('本机整理命令完成',await waitFor(p,"document.querySelector('#send').textContent==='发送'"));};
const previewForm=async()=>{const expected=versions.prepare({projectId:'a',candidateId:card.id}).previewHash;await click('[data-receipt-action=dreaming-memory-preview]',true);check('启用前人工核对表单出现',await waitFor(p,`document.querySelector('#messages .msg:last-child [data-experience-draft-key]')?.dataset.experienceDraftKey.endsWith(${JSON.stringify(':'+expected)})&&!!document.querySelector('#messages .msg:last-child [data-review-action=dreaming-memory-activate]')`));};
const reviewValues=async(reason)=>{for(const name of ['reviewedContent','conditions','scope'])await ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(field(name))})].at(-1);e.value='yes';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await fill(field('reason'),reason);};
const formValue=async name=>ev(`[...document.querySelectorAll(${JSON.stringify(field(name))})].at(-1)?.value`);
const activationReason='逐项核对合成原文、适用条件、非幂等写入例外和主项目范围；这不是独立质量验证。';
let activatedRevision=1,restoredRevision=2;

try{
 await start();const first=await ask();check('接受候选尚未改变实际模型依据',prompt(first).includes('旧依据唯一标记甲')&&prompt(first).includes('旧依据唯一标记乙')&&!prompt(first).includes('整理后唯一标记'));
 const oldReferences=references(),oldMessages=chats.getSession(session.id,{includeMessages:true}).messages;
 check('完成对话保留两条具体原始引用',oldReferences.length===2&&oldReferences.every(row=>row.revision===1));await shot('01-original-references');
 const stable=await ask();check('同一活跃版本保留 SDK 会话',users(stable).length>1);
 if(flow){
  await local('/整理记忆 历史');await previewForm();
  await click('[data-review-action=dreaming-memory-activate]',true);check('未核对时明确拒绝启用且不写版本',await waitFor(p,"!!document.querySelector('[data-experience-error]:not([hidden])')")&&versions.head('a').revision===0);await shot('00a-required-review');
  await reviewValues(activationReason);await click('[data-review-action=dreaming-memory-later]',true);check('稍后处理不切换版本',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('没有启用或回退')")&&versions.head('a').revision===0);
  await previewForm();check('重新打开恢复人工说明及逐项核对',await waitFor(p,`[...document.querySelectorAll(${JSON.stringify(field('reason'))})].at(-1)?.value===${JSON.stringify(activationReason)}`)&&await formValue('scope')==='yes');
  await app.stop();await start();check('重启仍保留核对草稿且没有生成调用',await waitFor(p,`[...document.querySelectorAll(${JSON.stringify(field('reason'))})].at(-1)?.value===${JSON.stringify(activationReason)}`)&&model.requests.length===2);
  const stale=versions.prepare({projectId:'a',candidateId:card.id});versions.activate({projectId:'a',candidateId:card.id,expectedHash:stale.previewHash,attestation:{reviewedContent:true,conditions:true,scope:true,reason:'隔离并行窗口先完成'}});const peerHead=versions.head('a');versions.rollback({projectId:'a',expectedVersionId:peerHead.versionId,expectedHeadRevision:peerHead.revision,expectedHash:versions.prepareRollback({projectId:'a',expectedVersionId:peerHead.versionId,expectedHeadRevision:peerHead.revision}).expectedHash,reason:'隔离并行窗口随后回退'});
  await click('[data-review-action=dreaming-memory-activate]',true);check('并行旧启用表单拒绝覆盖且保留说明',await waitFor(p,"[...document.querySelectorAll('[data-experience-error]:not([hidden])')].some(e=>e.textContent.includes('检查已变化'))")&&await formValue('reason')===activationReason&&versions.head('a').revision===2);await shot('00b-stale-review');
  await previewForm();check('新版本核对项不会沿用旧许可',await formValue('scope')==='');await reviewValues(activationReason);
  const countBeforeFailure=personal.list().length;personal.db.exec("CREATE TRIGGER fail_memory_flow BEFORE INSERT ON knowledge_memory_events BEGIN SELECT RAISE(ABORT,'fixture memory save failure'); END");
  await click('[data-review-action=dreaming-memory-activate]',true);check('启用写入故障原子回滚并保留全部说明',await waitFor(p,"[...document.querySelectorAll('[data-experience-error]:not([hidden])')].some(e=>e.textContent.includes('fixture memory save failure'))")&&await formValue('reason')===activationReason&&versions.head('a').revision===2&&personal.list().length===countBeforeFailure);await shot('00c-activation-save-failure');
  personal.db.exec('DROP TRIGGER fail_memory_flow');await click('[data-review-action=dreaming-memory-activate]',true);check('实际流内明确启用成功且知识保持待验证',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('已明确启用整理结果')")&&versions.head('a').revision===3);activatedRevision=3;restoredRevision=4;await shot('00d-activation-receipt');
 }else{const plan=versions.prepare({projectId:'a',candidateId:card.id});versions.activate({projectId:'a',candidateId:card.id,expectedHash:plan.previewHash,attestation:{reviewedContent:true,conditions:true,scope:true,reason:'本机合成接入验收，不能当作真实语义质量结论。'}});}
 const derived=versions.projectRecords('a').records.find(row=>row.sourceRef?.startsWith('dreaming:'));const activated=await ask();
 check('新提问实际只发送整理后的当前依据',prompt(activated).includes('整理后唯一标记')&&!prompt(activated).includes('旧依据唯一标记'));
 check('活跃版本改变重建实际 SDK 会话',users(activated).length===1&&prompt(activated).includes(`a 集合 r${activatedRevision}`));
 check('整理依据没有把已保存的适用条件误报为缺失',!prompt(activated).includes('未记录，使用前需核对')&&!prompt(activated).includes('未记录，不能推断无例外'));
 check('实际完成引用使用新知识具体修订',references().some(row=>row.id===derived.id&&row.revision===1));await shot('02-activated-reference');
 for(const original of originals)personal.update(original.id,{...original,content:'工作台后来新正文，不得冒充回退依据。'},{expectedRevision:1});
 if(flow){
  await click('[data-receipt-action=dreaming-memory-current]',true);check('流内当前版本显示实际启用版本',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('当前活跃记忆 · r3')"));
  await click('[data-receipt-action=dreaming-memory-rollback-preview]',true);check('回退预览展示固定原文且尚未执行',await waitFor(p,"!!document.querySelector('[data-review-action=dreaming-memory-rollback]')")&&await ev("document.querySelector('#messages .msg:last-child').innerText.includes('读取重试旧依据')")&&versions.head('a').revision===3);
  await fill(field('reason'),'恢复切换前具体依据，不使用工作台后来编辑的正文。');await click('[data-review-action=dreaming-memory-later]',true);check('稍后回退已确认保留本机草稿',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('人工说明已保留为本机草稿')"));await click('[data-receipt-action=dreaming-memory-rollback-preview]',true);
  check('回退理由草稿可恢复',await waitFor(p,`[...document.querySelectorAll(${JSON.stringify(field('reason'))})].at(-1)?.value.includes('不使用工作台')`));
  await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});await shot('00e-rollback-narrow-dark');await p.send('Emulation.setDeviceMetricsOverride',{width:880,height:1280,deviceScaleFactor:1,mobile:false});
  await click('[data-review-action=dreaming-memory-rollback]',true);check('实际流内明确回退成功',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('已回退到切换前的具体依据')")&&versions.head('a').revision===4);await shot('00f-rollback-receipt');
 }else{const head=versions.head('a');versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:versions.prepareRollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision}).expectedHash,reason:'恢复启用前真实修订的接入验收'});}
 const reverted=await ask();check('回退后实际 SDK 恢复确切原文，未发送后来编辑正文',prompt(reverted).includes('旧依据唯一标记甲')&&prompt(reverted).includes('旧依据唯一标记乙')&&!prompt(reverted).includes('整理后唯一标记')&&!prompt(reverted).includes('工作台后来新正文'));
 check('回退同样重建 SDK 上下文并记录单调版本',users(reverted).length===1&&prompt(reverted).includes(`a 集合 r${restoredRevision}`));await shot('03-rolled-back-references');
 check('旧完成引用与原会话消息逐条保持原样',oldReferences.every(row=>JSON.stringify(references().find(item=>item.turnId===row.turnId&&item.id===row.id))===JSON.stringify(row))&&oldMessages.every(row=>JSON.stringify(chats.getSession(session.id,{includeMessages:true}).messages.find(item=>item.seq===row.seq))===JSON.stringify(row)));
 await app.stop();await start();const restarted=await ask();check('重启后仍使用回退版本，没有重新启用派生记忆',users(restarted).length===1&&prompt(restarted).includes(`a 集合 r${restoredRevision}`)&&prompt(restarted).includes('旧依据唯一标记甲')&&!prompt(restarted).includes('整理后唯一标记'));
 await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await p.send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});await shot('04-restarted-narrow-dark');
 await app.stop();if(flow)await model.close();fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({...configuration,model:''}));await start();
 const sources=await ev(`window.companion.knowledge.dreaming({action:'sources',sessionId:${JSON.stringify(session.id)},projectId:'a',projectIds:['a']})`);
 check('无模型仍通过实际 IPC 读取固定活跃来源',sources.ok!==false&&sources.page?.items?.some(row=>row.id===originals[0].id&&row.revision===1)&&!sources.page.items.some(row=>row.id===derived.id));
 check('读取与重启没有额外生成，原文新修订仍留在工作台',model.requests.length===5&&originals.every(row=>personal.get(row.id).revision===2)&&personal.get(derived.id).revision===1&&versions.head('a').revision===restoredRevision);
 if(flow){await local('/整理记忆 历史');await click('[data-receipt-action=dreaming-memory-history]',true);check('无模型版本历史完整可读且不切换指针',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('共 4 次活跃版本操作')")&&versions.head('a').revision===4&&model.requests.length===5);await shot('00g-local-version-history');
  personal.db.prepare('UPDATE personal_units SET sync_archived_at=? WHERE id=?').run(new Date().toISOString(),originals[0].id);
  await fill('#input','当前读取重试依据为何不可用？');await click('#send');
  check('本地记忆不可用时明确阻断发送，给出记忆恢复而非模型配置提示',await waitFor(p,"document.querySelector('#send').textContent==='发送'&&document.querySelector('#messages .msg:last-child').innerText.includes('当前活跃记忆不可用')")&&model.requests.length===5&&await ev("!document.querySelector('#messages .msg:last-child [data-chat-recovery=configure]')"));await shot('00h-local-memory-unavailable');
  await click('[data-chat-recovery=restore]',true);check('读取故障后原问题可以取回',await waitFor(p,"document.querySelector('#input').value==='当前读取重试依据为何不可用？'"));
  personal.db.prepare('UPDATE personal_units SET sync_archived_at=NULL WHERE id=?').run(originals[0].id);
  await fill('#input','');await local('/整理记忆 历史');await click('[data-receipt-action=dreaming-memory-current]',true);await click('[data-receipt-action=dreaming-memory-rollback-preview]',true);
  check('模型服务已关闭且未配置模型时，仍可准备本地回退',await waitFor(p,"!!document.querySelector('#messages .msg:last-child [data-review-action=dreaming-memory-rollback]')")&&versions.head('a').revision===4);
  await fill(field('reason'),'模型服务不可用时明确恢复切换前整理依据；不发送模型请求。');await click('[data-review-action=dreaming-memory-rollback]',true);
  check('模型服务不可用时真实界面仍可完成回退，历史保留且零额外调用',await waitFor(p,"document.querySelector('#messages .msg:last-child').innerText.includes('当前活跃版本 r5')")&&versions.head('a').revision===5&&model.requests.length===5);await shot('00i-offline-rollback');
 }
 check('渲染控制台无异常',consoleErrors(p).length===0);passed=true;
}catch(error){fs.writeFileSync(path.join(shots,'failure-requests.json'),JSON.stringify(model.requests.map(row=>row.body),null,2));if(p){fs.writeFileSync(path.join(shots,'failure-forms.json'),JSON.stringify(await ev("[...document.querySelectorAll('[data-experience-draft-key]')].map(e=>({key:e.dataset.experienceDraftKey,values:[...e.querySelectorAll('[data-experience-field]')].map(f=>({name:f.dataset.experienceField,value:f.value}))}))"),null,2));await capture(p,path.join(shots,'failure.png')).catch(()=>{});console.error((await ev('document.body.innerText').catch(()=>'' )).slice(-5000));}throw error;}
finally{if(app){fs.writeFileSync(path.join(shots,'electron.log'),app.log.join(''));await app.stop();}await model.close();owner.close();personal.close();fs.writeFileSync(path.join(shots,'result.json'),JSON.stringify({passed,checks,assertions:checks.length,screenshots,root,packaged:Boolean(options.executable),scope:flow?'T04/T05 flow-driven activation and rollback; isolated synthetic materials, not real semantic evaluation':'T03 integration; host-driven activation/rollback, not T04/T05 user journey or real semantic evaluation',modelCalls:`${model.requests.length} loopback SDK requests; zero real provider calls`},null,2));console.log('Evidence '+shots);}
