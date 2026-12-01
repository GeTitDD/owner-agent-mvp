// 从轮次 Interface 验证缓存、历史和引用共同失效；不再在测试中重做生产编排。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {OwnerStore} from '../src/owner-store.mjs';
import {PersonalKnowledgeStore} from '../src/personal-store.mjs';
import {ChatSessionStore} from '../src/chat-sessions.mjs';
import {CHAT_TOOLS,PiChatService} from '../src/pi-chat.mjs';
import {ChatTurns} from '../src/chat-turns.mjs';
import {canonical,sha256} from '../src/utils.mjs';
import {memoryContextFingerprint,chatReferenceTurnIsCurrent} from '../src/knowledge/chat-references.mjs';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-memory-context-'));
  const owner=new OwnerStore(':memory:'),personal=new PersonalKnowledgeStore(':memory:');
  owner.registerProject({id:'a',root,name:'来源版本核对',primaryDomain:'software-engineering'});
  const chats=new ChatSessionStore({db:owner.db}),session=chats.createSession({projectId:'a'});
  const unit=personal.create({title:'边界核对',content:'OLD-SOURCE-ONLY：旧的边界记录',kind:'claim',layer:'project',scope:'project',projectId:'a',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
  const created=[];let answer='OLD-ANSWER-ONLY：依照当轮记录回答',backend,turns,seq=0;
  const factory={create:async()=>{
    const state={prompts:[],disposed:false};created.push(state);
    return{activeTools:()=>[...CHAT_TOOLS],prompt:async text=>{state.prompts.push(text);},getLastText:()=>answer,sessionId:()=>String(created.length),model:'fixture/check',dispose:()=>{state.disposed=true;}};
  }};
  const restart=()=>{
    turns?.dispose();backend?.disposeAll();backend=new PiChatService({sessionFactory:factory,skills:[],logger:{error(){}}});
    turns=new ChatTurns({ownerStore:owner,personalStore:personal,chats:chats,getBackend:()=>backend,getModel:()=> 'fixture/check',globalRoot:path.join(root,'global')});
  };
  restart();t.after(()=>{turns.dispose();backend.disposeAll();owner.close();personal.close();fs.rmSync(root,{recursive:true,force:true});});
  const ask=async({question='边界核对',save=true}={})=>{
    const turnId=`turn-${++seq}`,source=chats.appendMessage({sessionId:session.id,role:'user',text:question});
    const result=await turns.send({turnId,sessionId:session.id,question,sourceSeq:source.seq});
    if(save)chats.appendMessage({sessionId:session.id,role:'assistant',text:result.answer,status:result.ok?'ok':'error',
      blocks:result.memory?.items?.length?[{type:'kv',title:'引用计量',referenceTurnId:turnId,projectId:'a',rows:[]}]:[]});
    return{result,turnId};
  };
  const update=()=>personal.update(unit.id,{...personal.get(unit.id),content:'NEW-SOURCE-ONLY：更正后的边界记录'},{expectedRevision:personal.get(unit.id).revision});
  const prompt=()=>created.at(-1).prompts.join('\n');
  return{owner,personal,chats,session,unit,created,ask,restart,update,prompt,setAnswer:value=>{answer=value;}};
}

test('实际轮次在普通知识修订后同时重建缓存、过滤旧回答且保留原会话',async t=>{
  const f=fixture(t),before=await f.ask();assert.equal(before.result.memory.referenceTracking.status,'recorded');
  f.update();f.setAnswer('本轮按新依据回答');const changed=await f.ask();
  assert.equal(changed.result.ok,true);assert.equal(changed.result.memory.contextReset,true);assert.equal(changed.result.memory.historyOmittedCount,1);
  assert.equal(f.created.length,2);assert.equal(f.created[0].disposed,true);
  assert.ok(f.prompt().includes('NEW-SOURCE-ONLY'));assert.ok(!f.prompt().includes('OLD-SOURCE-ONLY'));assert.ok(!f.prompt().includes('OLD-ANSWER-ONLY'));
  const unchanged=await f.ask();assert.equal(unchanged.result.memory.contextReset,false);assert.equal(unchanged.result.memory.historyOmittedCount,0);
  assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('OLD-ANSWER-ONLY')));
});

test('重启后同一已保存引用保留有效历史，缺少身份的旧引用只提供历史说明',async t=>{
  const f=fixture(t);f.setAnswer('VALID-SOURCE-ANSWER：同一来源的历史结论');await f.ask();
  f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'早期应用中的旧问题'});
  f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'LEGACY-UNTRACKED：来源版本未知',blocks:[{type:'kv',title:'本轮经验引用（只读）',rows:[['知识 · 待验证','旧记录']]}]});
  f.restart();await f.ask();assert.ok(f.prompt().includes('VALID-SOURCE-ANSWER'));assert.ok(!f.prompt().includes('LEGACY-UNTRACKED'));
  assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('LEGACY-UNTRACKED')));
});

test('移出来源后历史回答与模型缓存一起失效，原文不被删除',async t=>{
  const f=fixture(t);await f.ask();f.personal.archiveSyncRecord({kind:'knowledge',id:f.unit.id,expectedStateHash:sha256(canonical(f.personal.get(f.unit.id)))});
  const next=await f.ask();assert.equal(next.result.memory.items.length,0);assert.ok(!f.prompt().includes('OLD-SOURCE-ONLY'));assert.ok(!f.prompt().includes('OLD-ANSWER-ONLY'));
  assert.ok(f.personal.get(f.unit.id).content.includes('OLD-SOURCE-ONLY'));assert.equal(f.chats.getTranscript(f.session.id).messages.length,4);
});

test('引用账本读取故障不重新发送旧结论，回答与原问题仍保留',async t=>{
  const f=fixture(t);await f.ask();f.restart();f.personal.db.exec('ALTER TABLE knowledge_chat_references RENAME TO unavailable_references');
  f.setAnswer('新的模型回复');const next=await f.ask({question:'继续边界核对'});
  assert.equal(next.result.ok,true);assert.equal(next.result.memory.referenceTracking.status,'failed');assert.ok(!f.prompt().includes('OLD-ANSWER-ONLY'));
  const history=f.chats.getTranscript(f.session.id).messages;assert.ok(history.some(row=>row.text.includes('OLD-ANSWER-ONLY')));assert.equal(history.at(-2).text,'继续边界核对');
});

test('分条长回答从真实引用回执核对，来源变化后首段也不会绕过过滤',async t=>{
  const compose=createRequire(import.meta.url)('../desktop/shell-compose.cjs');const f=fixture(t),first=await f.ask({save:false});
  const parts=compose.replyParts({text:'SPLIT-OLD-ANSWER：依据旧知识的长回答',blocks:[{type:'kv',title:'文件引用',rows:Array.from({length:8},(_,i)=>['路径'+i,'长路径'.repeat(70)])},{type:'kv',title:'引用计量',referenceTurnId:first.turnId,rows:[]}]},1024);
  assert.ok(parts.length>1);assert.ok(!parts[0].blocks.some(block=>block.referenceTurnId));
  for(const part of parts)f.chats.appendMessage({sessionId:f.session.id,role:'assistant',...part});
  f.restart();await f.ask();assert.ok(f.prompt().includes('SPLIT-OLD-ANSWER'));
  f.update();await f.ask();assert.ok(!f.prompt().includes('SPLIT-OLD-ANSWER'));assert.ok(f.chats.getTranscript(f.session.id).messages.some(row=>row.text.includes('SPLIT-OLD-ANSWER')));
});

test('已保存引用身份绑定轮次、会话、项目与完整版本，核对本身不重新读来源正文',async t=>{
  const f=fixture(t),{result,turnId}=await f.ask();
  const input={personalStore:f.personal,memory:{items:result.memory.items},turnId,sessionId:f.session.id,projectId:'a'};
  assert.equal(chatReferenceTurnIsCurrent(input),true);
  for(const changes of [{turnId:'missing'},{sessionId:'other'},{projectId:'other'},{memory:{items:[]}},{memory:{items:[{...result.memory.items[0],referenceHash:'f'.repeat(64)}]}}])assert.equal(chatReferenceTurnIsCurrent({...input,...changes}),false);
  f.personal.get=()=>{throw Error('不得读取新正文补造旧身份');};assert.equal(chatReferenceTurnIsCurrent(input),true);
});

test('来源顺序与命中理由不改变身份，移出来源、具体修订和活跃指针会改变身份',()=>{
  const a={id:'a',kind:'knowledge',revision:1,referenceHash:'a'.repeat(64),reason:'当前项目'},b={id:'b',kind:'lesson',revision:null,referenceHash:'b'.repeat(64)};
  const memory={items:[a,b],activeMemory:{fingerprint:'head'}};
  assert.equal(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,items:[b,{...a,reason:'新检索说明'}]}));
  for(const change of [{items:[a]},{items:[{...a,referenceHash:'c'.repeat(64)},b]},{activeMemory:{fingerprint:'new-head'}}])assert.notEqual(memoryContextFingerprint(memory),memoryContextFingerprint({...memory,...change}));
  assert.equal(memoryContextFingerprint(null),'');assert.notEqual(memoryContextFingerprint({text:'旧式来源'}),memoryContextFingerprint({text:'更正来源'}));
});
