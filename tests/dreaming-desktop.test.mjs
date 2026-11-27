// 桌面服务使用真实会话/项目/知识 SQLite；模型仅为无工具夹具。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { OwnerStore } from '../src/owner-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { DreamingDesktop } from '../src/knowledge/dreaming-desktop.mjs';
import { dreamingFixture, dreamingReply } from './helpers/dreaming-fixture.mjs';
const require=createRequire(import.meta.url),compose=require('../desktop/shell-compose.cjs'),blocks=require('../desktop/shell-blocks.cjs');
function setup(t){
 const f=dreamingFixture(t,{onDisk:true}),owner=new OwnerStore(path.join(f.root,'owner.sqlite')),chats=new ChatSessionStore({db:owner.db});
 f.cleanups.push(()=>owner.close());
 for(const id of ['a','b']){const dir=path.join(f.root,id);fs.mkdirSync(dir);owner.registerProject({id,name:`项目 ${id}：长中文名称`,root:dir,primaryDomain:'software-engineering'});}
 const session=chats.createSession({projectId:'a',title:'整理项目a'}),other=chats.createSession({projectId:'b',title:'整理项目b'});let model='fixture-local/check',now=new Date('2026-11-28T01:00:00Z');
 const factory={calls:[],async create(options){factory.calls.push(options);let output;return{singleCall:true,model:options.model,activeTools:()=>[],
  async prompt(prompt){const material=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"contract":')));output=dreamingReply(material,factory.draftPatch?.(material)||{});await factory.onPrompt?.();},getLastText:()=>output,abort(){},dispose(){}};}};
 const service=new DreamingDesktop({ownerStore:owner,personalStore:f.personal,chats,cwd:f.root,getModel:()=>model,clock:()=>now,factory});f.cleanups.push(()=>service.dispose());
 const context={sessionId:session.id,projectId:'a'},otherContext={sessionId:other.id,projectId:'b'};
 const values=(changes={})=>({projectIds:'["a"]',sourceIds:JSON.stringify([f.first.id,f.second.id]),maxCandidates:'5',windowMinutes:'10',notBefore:'',...changes});
 const call=(action,more={})=>service.request(action,{...context,...more});
 const preview=async(changes={},ctx=context)=>{const result=await service.request('preview',{...ctx,values:values(changes)});return result.reply.blocks.find(row=>row.dreaming?.token).dreaming.token;};
 const confirm=async(token,ctx=context)=>{const result=await service.request('confirm',{...ctx,token,confirmed:true});const id=result.reply.blocks[0].dreaming.runId;await service.runner.pumping;return service.store.getRun(id);};
 return{...f,owner,chats,session,otherSession:other,service,context,otherContext,factory,values,call,preview,confirm,setModel:v=>{model=v;},setTime:v=>{now=new Date(v);}};
}
test('入口与知识元信息读取不调用模型，无模型时仍能查看空态和配置材料',async t=>{
 const f=setup(t);f.setModel('');const overview=await f.call('overview'),setupCard=await f.call('setup');
 assert.equal(overview.reply.blocks[0].title,'整理记忆');assert.equal(setupCard.reply.blocks[0].kind,'dreaming');assert.equal(f.factory.calls.length,0);
 await assert.rejects(()=>f.preview(),/尚未配置模型/u);
});
test('项目和会话先核对，伪造、已删除会话和其它视图项目均拒绝',async t=>{
 const f=setup(t);for(const input of [{sessionId:'missing'},{projectId:'b'},{sessionId:f.otherSession.id}])await assert.rejects(()=>f.call('setup',input));
 f.chats.softDeleteSession(f.session.id);await assert.rejects(()=>f.call('overview'),/原会话不可用/u);
});
test('知识分页先限定明确项目，元信息不返回正文或默默只取最近一页',async t=>{
 const f=setup(t);for(let i=0;i<25;i++)f.add('a',{title:`额外知识 ${i}`});
 const first=(await f.call('sources',{projectIds:['a']})).page,next=(await f.call('sources',{projectIds:['a'],offset:20})).page;
 assert.equal(first.total,27);assert.equal(first.items.length,20);assert.equal(first.hasMore,true);assert.equal(next.items.length,7);
 assert.equal([...first.items,...next.items].some(row=>row.projectId==='b'||Object.hasOwn(row,'content')),false);
 assert.equal((await f.call('sources',{projectIds:['a'],search:'额外知识 24'})).page.total,1);
 await assert.rejects(()=>f.call('sources',{projectIds:['b']}),/须包含当前项目/u);
});
test('选择字段不能扩大项目读取或替模型增加调用预算',async t=>{
 const f=setup(t);await assert.rejects(()=>f.preview({sourceIds:JSON.stringify([f.other.id])}),/未读取正文/u);
 await assert.rejects(()=>f.preview({maxCandidates:'6'}),/一至五/u);await assert.rejects(()=>f.preview({windowMinutes:'0'}),/窗口长度/u);
 assert.equal(f.factory.calls.length,0);
});
test('完整预览展示固定原文、证据和模型范围，取消不留下排队任务',async t=>{
 const f=setup(t),result=await f.call('preview',{values:f.values()});
 assert.ok(JSON.stringify(result.reply.blocks).includes(f.first.content));assert.equal(f.factory.calls.length,0);
 assert.equal(result.reply.blocks.find(block=>block.detailsLabel).rows.find(row=>row[0]==='状态')[1],'待验证');
 const token=result.reply.blocks.find(row=>row.dreaming?.token).dreaming.token;await f.call('cancel-preview',{token});
 assert.deepEqual(f.service.store.queuedRunIds(),[]);await assert.rejects(()=>f.confirm(token),/无效/u);
});
test('同项目另一会话也不能借用未确认许可，但可在完成后核对项目运行',async t=>{
 const f=setup(t),token=await f.preview(),peer=f.chats.createSession({projectId:'a',title:'另一条线程'});
 await assert.rejects(()=>f.confirm(token,{sessionId:peer.id,projectId:'a'}),/当前会话/u);
 const run=await f.confirm(token);assert.equal(run.status,'succeeded');assert.equal(f.factory.calls.length,1);
 const status=await f.service.request('status',{sessionId:peer.id,projectId:'a',runId:run.id});assert.equal(status.status.terminal,true);
});
test('运行和候选身份不能跨主项目打开、停止、比较或接受',async t=>{
 const f=setup(t),run=await f.confirm(await f.preview()),candidateId=run.candidateIds[0];
 for(const [action,args]of [['status',{runId:run.id}],['run',{runId:run.id,operation:'cancel'}],['compare',{candidateId}],['decide',{candidateId,decision:'accepted'}]])
  await assert.rejects(()=>f.service.request(action,{...f.otherContext,...args}),/不属于当前项目/u);
 assert.equal(f.service.store.getRun(run.id).status,'succeeded');assert.equal(f.service.store.candidate(candidateId).decision,'pending');
});
test('跨项目重试复用原候选时，按本次运行关联而非首次运行项目判断比较权限',async t=>{
 const f=setup(t),another=f.add('b');
 const changes={projectIds:'["b"]',sourceIds:JSON.stringify([f.other.id,another.id])};
 const first=await f.confirm(await f.preview(changes,f.otherContext),f.otherContext);
 const later=await f.confirm(await f.preview({...changes,projectIds:'["a","b"]'}));
 assert.deepEqual(first.candidateIds,later.candidateIds);const compared=await f.call('compare',{candidateId:later.candidateIds[0]});assert.ok(compared.reply.blocks.some(row=>row.editKind==='dreaming'));
});
test('比较保留完整原文，接受只留下待启用结果且后续可核对完整决定历史',async t=>{
 const f=setup(t),run=await f.confirm(await f.preview()),id=run.candidateIds[0];const compared=await f.call('compare',{candidateId:id});
 assert.equal(compared.reply.blocks[0].detailsLabel,'展开完整原文、证据与版本');assert.ok(JSON.stringify(compared.reply.blocks).includes(f.first.content));
 let card=compared.reply.blocks.find(row=>row.editKind==='dreaming');
 await f.call('decide',{candidateId:id,decision:'accepted',expectedHash:card.expectedHash,expectedRevision:card.expectedDecisionRevision,values:{...card.editValues,proposal:'人工审阅后的拟议结果'}});
 assert.equal(f.personal.get(f.first.id).revision,1);assert.equal(f.personal.list().length,3);assert.equal(f.service.store.candidate(id).history[0].activation,'not-activated');
 const history=await f.call('decisions',{candidateId:id});assert.ok(JSON.stringify(history.reply).includes('人工审阅后的拟议结果'));
});
test('来源更新警告可见且拒绝旧接受，用户仍可拒绝和查看旧原文',async t=>{
 const f=setup(t),run=await f.confirm(await f.preview()),id=run.candidateIds[0];f.personal.update(f.first.id,{...f.first,content:'新的来源正文'},{expectedRevision:1});
 const compared=await f.call('compare',{candidateId:id}),card=compared.reply.blocks.find(row=>row.editKind==='dreaming');
 assert.match(card.dreaming.warning,/来源已变化/u);assert.ok(JSON.stringify(compared.reply).includes(f.first.content));
 await assert.rejects(()=>f.call('decide',{candidateId:id,decision:'accepted',expectedHash:card.expectedHash,expectedRevision:0,values:card.editValues}),/变化/u);
 await f.call('decide',{candidateId:id,decision:'rejected',expectedHash:card.expectedHash,expectedRevision:0});assert.equal(f.service.store.candidate(id).decision,'rejected');
});
test('完整原文较长时按卡片分条保存，不卡住单条会话容量或截断来源',async t=>{
 const f=setup(t),large=[1,2,3].map(index=>f.add('a',{content:`原文${index}:`+'x'.repeat(24000)}));f.factory.draftPatch=material=>({sourceRefs:material.sources.map(row=>row.ref)});
 const run=await f.confirm(await f.preview({sourceIds:JSON.stringify(large.map(row=>row.id))}));const compared=await f.call('compare',{candidateId:run.candidateIds[0]});
 const parts=compose.replyParts(compared.reply);assert.ok(parts.length>=2);
 for(const part of parts){assert.ok(JSON.stringify(part.blocks).length<=56*1024);f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:part.text,blocks:part.blocks});}
 const saved=f.chats.getSession(f.session.id,{includeMessages:true});assert.ok(saved);for(const row of large)assert.ok(JSON.stringify(parts).includes(row.content));
});
test('配置和审阅草稿字段隔离，不允许通过草稿伪造证据或启用状态',async t=>{
 const f=setup(t),setupCard=(await f.call('setup')).reply.blocks[0];const key=`dreaming-setup:${setupCard.proposalId}:${setupCard.expectedHash}`;
 f.chats.reviewDraft({id:f.session.id,key,values:f.values()});assert.equal(f.chats.reviewDraft({id:f.session.id,key}).values.sourceIds,f.values().sourceIds);
 assert.throws(()=>f.chats.reviewDraft({id:f.session.id,key,values:{verificationStatus:'verified'}}),/字段/u);
 const run=await f.confirm(await f.preview()),card=(await f.call('compare',{candidateId:run.candidateIds[0]})).reply.blocks.find(row=>row.editKind==='dreaming');
 const candidateKey=`dreaming:${card.proposalId}:${card.expectedHash}`;f.chats.reviewDraft({id:f.session.id,key:candidateKey,values:card.editValues});
 assert.throws(()=>f.chats.reviewDraft({id:f.session.id,key:candidateKey,values:{evidenceRefs:'fake'}}),/字段/u);
});
test('表单和状态块经过真实归一化仍保留整理身份、动作和条件，普通块不受影响',async t=>{
 const f=setup(t),setupCard=(await f.call('setup')).reply.blocks[0],normalized=blocks.normalizeBlock(setupCard);
 assert.equal(normalized.kind,'dreaming');assert.equal(normalized.editKind,'dreaming-setup');assert.equal(normalized.dreaming.page.items.length,2);
 assert.equal(compose.isExactBuiltinCommand('/整理记忆'),true);
 const run=await f.confirm(await f.preview()),status=(await f.call('status',{runId:run.id})).status;
 assert.equal(blocks.normalizeBlock(status.block).dreaming.runId,run.id);
});
test('完整决定历史可逐页核对，分页不截断原决定正文',async t=>{
 const f=setup(t),run=await f.confirm(await f.preview()),id=run.candidateIds[0];
 for(let index=0;index<12;index++){const card=f.service.store.candidate(id);f.service.store.decide({id,decision:index%2?'accepted':'rejected',expectedHash:card.expectedHash,expectedRevision:card.expectedRevision});}
 const first=await f.call('decisions',{candidateId:id}),next=first.reply.blocks.at(-1);
 assert.match(first.reply.text,/共 12 次/u);assert.equal(first.reply.blocks.length,11);assert.equal(next.dreaming.offset,10);
 const second=await f.call('decisions',{candidateId:id,offset:10});assert.equal(second.reply.blocks.length,2);
 assert.match(second.reply.blocks[0].title,/r2/u);assert.match(second.reply.blocks[1].title,/r1/u);
});
test('已确认窗口任务在发送前重核对项目登记状态，移除登记不继续调用模型',async t=>{
 const f=setup(t),token=await f.preview({notBefore:'2026-11-28T01:02:00Z'}),run=await f.confirm(token);
 assert.equal(run.status,'queued');const original=f.owner.getProject.bind(f.owner);f.owner.getProject=id=>id==='a'?null:original(id);
 f.setTime('2026-11-28T01:03:00Z');await f.service.runner.pump();
 assert.equal(f.factory.calls.length,0);assert.equal(f.service.store.getRun(run.id).status,'failed');assert.match(f.service.store.getRun(run.id).reason,/所选项目已移除/u);
});
