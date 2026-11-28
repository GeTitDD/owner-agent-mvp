// 更正知识后，模型不能从会话缓存或补入的历史回答继续收到旧依据；会话原文完整保留。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OwnerStore } from '../src/owner-store.mjs';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { CHAT_TOOLS, PiChatService } from '../src/pi-chat.mjs';
import { recallExperience } from '../src/knowledge/recall.mjs';

const fixture=t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-memory-context-'));
 const owner=new OwnerStore(':memory:'),personal=new PersonalKnowledgeStore(':memory:');
 owner.registerProject({id:'a',root,name:'来源版本核对',primaryDomain:'software-engineering'});
 const chats=new ChatSessionStore({db:owner.db}),session=chats.createSession({projectId:'a'});
 const unit=personal.create({title:'边界核对',content:'OLD-SOURCE-ONLY：旧的边界记录',kind:'claim',layer:'project',scope:'project',projectId:'a',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
 t.after(()=>{owner.close();personal.close();fs.rmSync(root,{recursive:true,force:true});});
 const memory=()=>recallExperience({personalStore:personal,ownerStore:owner,projectId:'a',query:'边界核对'});
 return{root,owner,personal,chats,session,unit,memory};
};

test('普通知识具体修订改变也释放缓存会话，不只比较活跃指针',async t=>{
 const f=fixture(t),created=[];
 const factory={create:async()=>{const state={prompts:[],disposed:false};created.push(state);return{activeTools:()=>[...CHAT_TOOLS],prompt:async text=>{state.prompts.push(text);},getLastText:()=> '按本轮依据回答',sessionId:()=>String(created.length),model:'fixture/check',dispose:()=>{state.disposed=true;}};}};
 const service=new PiChatService({sessionFactory:factory,skills:[],logger:{error(){}}});t.after(()=>service.disposeAll());
 const before=f.memory();
 assert.equal((await service.ask({project:{id:'a',root:f.root},sessionId:f.session.id,question:'说明边界核对',model:'fixture/check',memory:before})).ok,true);
 f.personal.update(f.unit.id,{...f.unit,content:'NEW-SOURCE-ONLY：更正后的边界记录'},{expectedRevision:1});
 const after=f.memory();assert.equal(after.activeMemory.fingerprint,before.activeMemory.fingerprint,'此处活跃指针没有变化');
 assert.notEqual(after.items[0].referenceHash,before.items[0].referenceHash);
 const projectedHistory=[{role:'assistant',text:'历史说明：旧回答未重新提供',memoryOmitted:true}];
 const changed=await service.ask({project:{id:'a',root:f.root},sessionId:f.session.id,question:'按更正后的记录继续',model:'fixture/check',memory:after,history:projectedHistory});
 assert.equal(changed.ok,true);assert.equal(changed.memory.historyOmittedCount,1);
 const unchanged=await service.ask({project:{id:'a',root:f.root},sessionId:f.session.id,question:'同一修订的下一问',model:'fixture/check',memory:after,history:projectedHistory});
 assert.equal(unchanged.ok,true);assert.equal(unchanged.memory.contextReset,false);assert.equal(unchanged.memory.historyOmittedCount,0,'活会话未补入历史，不应重复提示已丢弃历史回答');
 assert.equal(created.length,2,'普通来源修订已变化，必须释放含旧来源的 Pi 会话');
 assert.equal(created[0].disposed,true);
 assert.ok(!created[1].prompts.join('\n').includes('OLD-SOURCE-ONLY'));
});

test('补入历史时替换已失配的来源回答说明，保留原会话全文与普通消息',t=>{
 const f=fixture(t);
 f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'请说明旧边界'});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'OLD-ANSWER-ONLY：根据旧知识作出的结论',blocks:[{type:'kv',title:'引用计量',referenceTurnId:'turn-old',projectId:'a',rows:[]}]});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'普通的无引用说明'});
 const history=f.chats.historyForPrompt(f.session.id,{isReferenceCurrent:()=>false});
 assert.ok(!history.some(row=>row.text.includes('OLD-ANSWER-ONLY')),'旧依据回答不能重新作为本轮模型内容提供');
 assert.equal(history[1].memoryOmitted,true);
 assert.ok(history[1].text.includes('原回答保留'));
 assert.equal(history[0].text,'请说明旧边界');assert.equal(history[2].text,'普通的无引用说明');
 assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('OLD-ANSWER-ONLY')));
});

import { memoryContextFingerprint, chatReferenceTurnIsCurrent, recordCompletedChatReferences } from '../src/knowledge/chat-references.mjs';

test('相同具体来源顺序或命中理由改变不重建，移出来源和状态摘要改变会重建身份',()=>{
 const a={id:'a',kind:'knowledge',revision:1,referenceHash:'a'.repeat(64),reason:'当前项目'};
 const b={id:'b',kind:'lesson',revision:null,referenceHash:'b'.repeat(64)};
 const memory={items:[a,b],activeMemory:{fingerprint:'head'}};
 assert.equal(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,items:[b,{...a,reason:'新的检索说明'}]}));
 assert.notEqual(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,items:[a]}));
 assert.notEqual(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,items:[{...a,referenceHash:'c'.repeat(64)},b]}));
 assert.notEqual(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,activeMemory:{fingerprint:'new-head'}}));
 assert.equal(memoryContextFingerprint(null),'');
 assert.notEqual(memoryContextFingerprint({text:'旧式来源'}),memoryContextFingerprint({text:'更正旧式来源'}));
});

test('历史依据核对绑定已保存轮次、会话、项目、完整引用集合及具体版本摘要',t=>{
 const f=fixture(t),before=f.memory();
 const recorded=recordCompletedChatReferences({personalStore:f.personal,memory:before,result:{ok:true,status:'ok'},turnId:'turn-source',sessionId:f.session.id,projectId:'a'});
 assert.equal(recorded.status,'recorded');
 const input={personalStore:f.personal,memory:before,turnId:'turn-source',sessionId:f.session.id,projectId:'a'};
 assert.equal(chatReferenceTurnIsCurrent(input),true);
 for(const changes of [{turnId:'missing'},{sessionId:'other'},{projectId:'other'},{memory:{items:[]}},{memory:{items:[{...before.items[0],referenceHash:'f'.repeat(64)}]}}])assert.equal(chatReferenceTurnIsCurrent({...input,...changes}),false);
 f.personal.update(f.unit.id,{...f.unit,content:'更正后仅本轮可用的记录'},{expectedRevision:1});
 assert.equal(chatReferenceTurnIsCurrent({...input,memory:f.memory()}),false);
 const snapshot=JSON.stringify(before);f.personal.get=()=>{throw Error('不得回查当前正文来补造历史身份');};
 assert.equal(chatReferenceTurnIsCurrent(input),true);assert.equal(JSON.stringify(before),snapshot);
});

test('同一引用完整保留历史回答，缺少已落库身份的旧引用则保留为历史说明',t=>{
 const f=fixture(t),memory=f.memory();
 recordCompletedChatReferences({personalStore:f.personal,memory,result:{ok:true,status:'ok'},turnId:'turn-valid',sessionId:f.session.id,projectId:'a'});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'同一来源的有效历史回答',blocks:[{type:'kv',title:'引用计量',referenceTurnId:'turn-valid',rows:[]}]});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'LEGACY-UNTRACKED：不知具体来源版本',blocks:[{type:'kv',title:'本轮经验引用（只读）',rows:[['知识 · 待验证','未保存轮次身份']]}]});
 const history=f.chats.historyForPrompt(f.session.id,{isReferenceCurrent:turnId=>chatReferenceTurnIsCurrent({personalStore:f.personal,memory,turnId,sessionId:f.session.id,projectId:'a'})});
 assert.equal(history[0].text,'同一来源的有效历史回答');
 assert.equal(history[1].memoryOmitted,true);assert.ok(!history[1].text.includes('LEGACY-UNTRACKED'));
 assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('LEGACY-UNTRACKED')));
});

test('来源核对异常也不重新发送旧结论，不影响用户原问题或会话原文',t=>{
 const f=fixture(t);
 f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'保留我的问题'});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'SOURCE-CHECK-FAILED：来源待核对',blocks:[{type:'kv',title:'引用计量',referenceTurnId:'turn-source',rows:[]}]});
 const history=f.chats.historyForPrompt(f.session.id,{isReferenceCurrent:()=>{throw Error('隔离测试存储故障');}});
 assert.equal(history[0].text,'保留我的问题');assert.equal(history[1].memoryOmitted,true);
 assert.ok(f.chats.getTranscript(f.session.id).messages[1].text.includes('SOURCE-CHECK-FAILED'));
});

test('长回答按原有分条保存后，首段文本也绑定同次提问的后续引用，不能绕过核对',async t=>{
 const {createRequire}=await import('node:module');const compose=createRequire(import.meta.url)('../desktop/shell-compose.cjs');
 const f=fixture(t);f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'长回答需要分条保存的提问'});
 const parts=compose.replyParts({text:'SPLIT-OLD-ANSWER：带旧依据的长回答',blocks:[{type:'kv',title:'文件引用',rows:Array.from({length:8},(_,i)=>['路径'+i,'长路径'.repeat(70)])},{type:'kv',title:'引用计量',referenceTurnId:'split-source-turn',rows:[]}]},1024);
 assert.ok(parts.length>1);assert.ok(!parts[0].blocks.some(block=>block.referenceTurnId));
 for(const part of parts)f.chats.appendMessage({sessionId:f.session.id,role:'assistant',...part});
 f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'下一问前的隔离边界'});
 f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'本轮无引用的普通说明'});
 const history=f.chats.historyForPrompt(f.session.id,{limit:30,isReferenceCurrent:()=>false});
 assert.ok(!history.some(row=>row.text.includes('SPLIT-OLD-ANSWER')),'来源卡在后续分条，首条仍不能带回旧结论');
 assert.equal(history.at(-1).text,'本轮无引用的普通说明');
 const valid=f.chats.historyForPrompt(f.session.id,{limit:30,isReferenceCurrent:turn=>turn==='split-source-turn'});
 assert.ok(valid.some(row=>row.text.includes('SPLIT-OLD-ANSWER')));
 assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('SPLIT-OLD-ANSWER')));
});
