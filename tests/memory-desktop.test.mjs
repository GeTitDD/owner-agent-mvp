// 流内操作合同：真实项目/会话/知识 SQLite，无模型，不伪造人工质量结论。
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';
import {OwnerStore} from '../src/owner-store.mjs';import {ChatSessionStore} from '../src/chat-sessions.mjs';import {DreamingDesktop} from '../src/knowledge/dreaming-desktop.mjs';
import {dreamingFixture,dreamingReply} from './helpers/dreaming-fixture.mjs';
const require=createRequire(import.meta.url),blocks=require('../desktop/shell-blocks.cjs'),compose=require('../desktop/shell-compose.cjs');
const reviewed={reviewedContent:'yes',conditions:'yes',scope:'yes',reason:'已经比较原文和边界，作为合成人工决定，不声明真实收益。'};
function setup(t,{accepted=true,kind='duplicate'}={}){
 const f=dreamingFixture(t,{onDisk:true}),owner=new OwnerStore(path.join(f.root,'owner.sqlite')),chats=new ChatSessionStore({db:owner.db});f.cleanups.push(()=>owner.close());
 for(const id of ['a','b']){fs.mkdirSync(path.join(f.root,id));owner.registerProject({id,name:`项目${id} · 多行中文与范围`,root:path.join(f.root,id),primaryDomain:'software-engineering'});}
 const anchor=f.add('a',{title:'独立原文锚点',evidenceRefs:[]});for(const original of [f.first,f.second])f.personal.update(original.id,{...original,evidenceRefs:[`knowledge:${anchor.id}@1`]},{expectedRevision:1});
 const session=chats.createSession({projectId:'a',title:'流内启用与回退'}),foreign=chats.createSession({projectId:'b',title:'其它项目'});
 const service=new DreamingDesktop({ownerStore:owner,personalStore:f.personal,chats,cwd:f.root,getModel:()=>'',factory:{create(){throw Error('不应创建模型会话');}}});f.cleanups.push(()=>service.dispose());
 const material=f.snapshot(),run=service.store.enqueue({material,model:'fixture-local/check',contextKey:`a:${session.id}`}),claim=service.store.claim(run.id);service.store.beginPrompt(run.id,claim.token);
 const done=service.store.complete(run.id,claim.token,dreamingReply(material,{kind,evidenceRefs:[`knowledge:${anchor.id}@1`]}));let card=service.store.candidate(done.candidateIds[0]);
 if(accepted)card=service.store.decide({id:card.id,decision:'accepted',expectedHash:card.expectedHash,expectedRevision:0});
 const context={projectId:'a',sessionId:session.id},call=(action,input={})=>service.request(action,{...context,...input});
 const preview=()=>call('memory-preview',{candidateId:card.id});
 const activate=form=>call('memory-activate',{candidateId:card.id,expectedHash:form.expectedHash,values:reviewed});
 return{...f,owner,chats,session,foreign,service,card,context,call,preview,activate};
}
const activationForm=reply=>reply.reply.blocks.find(row=>row.editKind==='dreaming-activation');
test('没有模型也能只读核对固定原文、拟启用内容、证据和人工空白项',async t=>{
 const f=setup(t),result=await f.preview(),form=activationForm(result);assert.ok(form);assert.deepEqual(form.editValues,{reviewedContent:'',conditions:'',scope:'',reason:''});
 assert.ok(JSON.stringify(result.reply).includes(f.first.content));assert.match(JSON.stringify(result.reply),/不代表独立执行/u);assert.equal(f.service.versions.head('a').revision,0);assert.equal(f.personal.list().length,4);
});
test('未接受、冲突或证据未解决只给原因与重新检查入口，没有启用表单',async t=>{
 for(const options of [{accepted:false},{kind:'conflict'}]){const f=setup(t,options),result=await f.preview();assert.equal(activationForm(result),undefined);assert.ok(result.reply.blocks.some(row=>row.title==='暂不能启用'));}
});
test('项目会话与候选的权限在启用预览及写入之前核对',async t=>{
 const f=setup(t);for(const action of ['memory-preview','memory-activate'])await assert.rejects(()=>f.call(action,{candidateId:f.card.id,projectId:'b',sessionId:f.foreign.id}),/不属于当前项目/u);
 await assert.rejects(()=>f.call('memory-current',{projectId:'b'}),/切回/u);assert.equal(f.service.versions.head('a').revision,0);
});
test('三个核对项和人工理由缺一不可，成功只启用一次且不把知识标为已验证',async t=>{
 const f=setup(t),form=activationForm(await f.preview());
 for(const values of [{...reviewed,reviewedContent:''},{...reviewed,conditions:''},{...reviewed,scope:''},{...reviewed,reason:''}])await assert.rejects(()=>f.call('memory-activate',{candidateId:f.card.id,expectedHash:form.expectedHash,values}));
 await assert.rejects(()=>f.call('memory-activate',{candidateId:f.card.id,expectedHash:form.expectedHash,values:{...reviewed,content:'伪造正文'}}),/不允许的字段/u);
 const saved=await f.activate(form);assert.match(saved.reply.text,/新知识仍待验证/u);assert.equal(f.service.versions.head('a').revision,1);
 const repeat=await f.activate(form);assert.match(repeat.reply.text,/没有再次切换/u);assert.equal(f.personal.list().length,5);
 const current=await f.call('memory-current');assert.match(current.reply.blocks[0].title,/r1/u);assert.ok(current.reply.blocks.some(row=>row.title.includes(f.card.draft.title)));
});
test('并行旧预览不能覆盖切换，保存失败不留下派生条目并允许原样重试',async t=>{
 const f=setup(t),form=activationForm(await f.preview()),values={...reviewed};
 f.personal.db.exec("CREATE TRIGGER fail_memory_ui BEFORE INSERT ON knowledge_memory_events BEGIN SELECT RAISE(ABORT,'fixture memory failure'); END");
 await assert.rejects(()=>f.activate(form),/fixture memory failure/u);assert.equal(f.personal.list().length,4);assert.equal(f.service.versions.head('a').revision,0);
 f.personal.db.exec('DROP TRIGGER fail_memory_ui');await f.activate(form);
 await assert.rejects(()=>f.call('memory-activate',{candidateId:f.card.id,expectedHash:form.expectedHash,values:{...values,reason:'旧窗口不同的人工决定'}}),/检查已变化/u);
 assert.deepEqual(values,reviewed);
});
test('回退预览给出固定原文；旧版本身份及跨项目读取都不能变成回退授权',async t=>{
 const f=setup(t);await f.activate(activationForm(await f.preview()));const head=f.service.versions.head('a'),input={versionId:head.versionId,headRevision:head.revision};
 const preview=await f.call('memory-rollback-preview',input),form=preview.reply.blocks.find(row=>row.editKind==='dreaming-rollback');assert.ok(form);assert.ok(JSON.stringify(preview.reply).includes(f.first.content));assert.equal(f.service.versions.head('a').revision,1);
 await assert.rejects(()=>f.call('memory-version',{versionId:head.versionId,projectId:'b',sessionId:f.foreign.id}),/未读取正文/u);
 const result=await f.call('memory-rollback',{...input,expectedHash:form.expectedHash,values:{reason:'恢复切换前具体依据'}});assert.match(result.reply.text,/已回退/u);assert.equal(f.service.versions.head('a').revision,2);
 const repeat=await f.call('memory-rollback',{...input,expectedHash:form.expectedHash,values:{reason:'恢复切换前具体依据'}});assert.match(repeat.reply.text,/没有再次切换/u);
 await assert.rejects(()=>f.call('memory-rollback-preview',input),/当前版本已改变/u);
 await assert.rejects(()=>f.call('memory-rollback',{...input,expectedHash:form.expectedHash,values:{reason:'迟到的不同理由'}}),/另一处改变/u);
});
test('完整版本审计可分页，只读打开历史不会切换当前版本',async t=>{
 const f=setup(t);await f.activate(activationForm(await f.preview()));
 for(let i=0;i<12;i++){const head=f.service.versions.head('a');f.service.versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:f.service.versions.prepareRollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision}).expectedHash,reason:`合成审计 ${i}`});}
 const head=f.service.versions.head('a'),first=await f.call('memory-history'),second=await f.call('memory-history',{offset:10});assert.match(first.reply.text,/共 13 次/u);assert.match(second.reply.text,/本页 3 次/u);
 await f.call('memory-version',{versionId:f.service.versions.history('a').at(-1).versionId});assert.equal(f.service.versions.head('a').versionId,head.versionId);
});
test('启用与回退草稿字段隔离，块归一化与分条保存保留真实版本身份',async t=>{
 const f=setup(t),reply=await f.preview(),form=activationForm(reply),key=`dreaming-activation:${form.proposalId}:${form.expectedHash}`;
 f.chats.reviewDraft({id:f.session.id,key,values:reviewed});assert.deepEqual(f.chats.reviewDraft({id:f.session.id,key}).values,reviewed);
 assert.throws(()=>f.chats.reviewDraft({id:f.session.id,key,values:{content:'伪造正文'}}),/字段/u);
 assert.equal(blocks.normalizeBlock(form).editKind,'dreaming-activation');await f.activate(form);
 const head=f.service.versions.head('a'),preview=await f.call('memory-rollback-preview',{versionId:head.versionId,headRevision:1}),rollback=preview.reply.blocks.at(-1),normalized=blocks.normalizeBlock(rollback);
 assert.equal(normalized.dreaming.versionId,head.versionId);assert.equal(normalized.dreaming.headRevision,1);
 const rollbackKey=`dreaming-rollback:${rollback.proposalId}:${rollback.expectedHash}`;f.chats.reviewDraft({id:f.session.id,key:rollbackKey,values:{reason:'以后继续核对'}});
 assert.throws(()=>f.chats.reviewDraft({id:f.session.id,key:rollbackKey,values:{scope:'yes'}}),/字段/u);
 for(const part of compose.replyParts(preview.reply))f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:part.text,blocks:part.blocks});
});
