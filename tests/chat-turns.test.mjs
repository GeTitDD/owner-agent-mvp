// 与桌面使用相同的轮次 Interface，存储使用真实 SQLite，只替换外部模型 Adapter。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {OwnerStore} from '../src/owner-store.mjs';
import {PersonalKnowledgeStore} from '../src/personal-store.mjs';
import {ChatSessionStore} from '../src/chat-sessions.mjs';
import {ChatTurns} from '../src/chat-turns.mjs';

function fixture(t,{getBackend}={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'chat-turns-'));
  const owner=new OwnerStore(':memory:'),personal=new PersonalKnowledgeStore(':memory:'),chats=new ChatSessionStore({db:owner.db});
  for(const id of ['a','b']){const dir=path.join(root,id);fs.mkdirSync(dir);owner.registerProject({id,root:dir,name:id});}
  const session=chats.createSession({projectId:'a'}),other=chats.createSession({projectId:'b'}),global=chats.createSession({});
  const calls=[],steers=[];
  const backend={async askStream(input){calls.push(input);input.onEvent({type:'turn-start'});input.onEvent({type:'delta',text:'已有'});input.onEvent({type:'delta',text:'回答'});input.onEvent({type:'turn-done',text:'已有回答'});return{ok:true,status:'ok',answer:'已有回答',memory:{items:input.memory.items}};},async steer(input){steers.push(input);return{steered:true};},async rewindLast(){return{rewound:false,reason:'no-session'};}};
  const turns=new ChatTurns({ownerStore:owner,personalStore:personal,chats,getBackend:getBackend?()=>getBackend(backend):()=>backend,getModel:()=> 'fixture/check',globalRoot:path.join(root,'global')});
  t.after(()=>{turns.dispose();owner.close();personal.close();fs.rmSync(root,{recursive:true,force:true});});
  const send=(input={},emit)=>turns.send({turnId:'turn-1',sessionId:session.id,question:'边界核对',...input},emit);
  const add=()=>personal.create({title:'边界核对',content:'OLD-SOURCE：边界核对的依据',kind:'claim',layer:'project',scope:'project',projectId:'a',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
  return{root,owner,personal,chats,session,other,global,turns,backend,calls,steers,send,add};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};

test('一次发送统一解析项目、检索记忆、过滤历史、合并流和记录引用',async t=>{
  const f=fixture(t);f.add();const question=f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'边界核对'}),events=[];
  const result=await f.send({sourceSeq:question.seq},e=>events.push(e));
  assert.equal(result.ok,true);assert.equal(f.calls.length,1);assert.equal(f.calls[0].project.id,'a');assert.equal(f.calls[0].memory.items.length,1);
  assert.deepEqual(f.calls[0].history,[]);assert.equal(result.memory.referenceTracking.status,'recorded');
  assert.deepEqual(events.map(e=>e.type),['turn-start','delta','turn-done']);assert.equal(events[1].text,'已有回答');assert.ok(events.every(e=>e.turnId==='turn-1'));
  assert.equal(f.turns.cancel('turn-1').aborted,false);
});

test('会话的范围是默认值，伪造其它项目、已删除会话和未知项目均不发送',async t=>{
  const f=fixture(t);assert.equal((await f.send()).ok,true);
  for(const input of [{projectId:'b'},{sessionId:'missing'},{sessionId:'',projectId:'missing'}])assert.equal((await f.send(input)).ok,false);
  assert.equal(f.calls.length,1);
});

test('全局会话只创建自有工作目录，不默认为第一个项目',async t=>{
  const f=fixture(t);f.add();await f.send({sessionId:f.global.id});
  assert.equal(f.calls[0].project.id,'global');assert.equal(f.calls[0].project.root,path.join(f.root,'global'));assert.equal(f.calls[0].memory.items.length,0);
});

test('准备阶段停止在模型创建之前生效，不要求调用方先发请求后补停止',async t=>{
  let loads=0;const f=fixture(t,{getBackend:backend=>{loads++;return backend;}});
  assert.equal((await f.send({startCancelled:true})).status,'aborted');assert.equal(loads,0);assert.equal(f.calls.length,0);
});

test('模型初始化期间可以停止，迟到初始化结果不得发送',async t=>{
  const gate=deferred(),f=fixture(t,{getBackend:async backend=>{await gate.promise;return backend;}});
  const pending=f.send();assert.deepEqual(f.turns.cancel('turn-1'),{aborted:true});gate.resolve();
  assert.equal((await pending).status,'aborted');assert.equal(f.calls.length,0);
});

test('重复轮次和同会话并发被拒绝，不替换原轮次的取消身份',async t=>{
  const gate=deferred(),f=fixture(t,{getBackend:async backend=>{await gate.promise;return backend;}});
  const pending=f.send();assert.equal((await f.send()).category,'busy');assert.equal((await f.send({turnId:'turn-2'})).category,'busy');
  assert.equal(f.turns.cancel('turn-1').aborted,true);gate.resolve();assert.equal((await pending).status,'aborted');
  assert.equal(f.turns.cancel('turn-1').aborted,false);
});

test('不同会话可并发，取消一轮不会中止另一轮',async t=>{
  const f=fixture(t),gate=deferred();f.backend.askStream=async input=>{await gate.promise;return{ok:true,status:'ok',answer:input.project.id};};
  const a=f.send(),b=f.send({turnId:'turn-2',sessionId:f.other.id});f.turns.cancel('turn-1');gate.resolve();
  assert.equal((await a).status,'aborted');assert.equal((await b).answer,'b');
});

test('引导使用发起时的项目和模型，重置前先刷出旧增量',async t=>{
  const f=fixture(t),started=deferred(),end=deferred(),events=[];
  f.backend.askStream=async input=>{input.onEvent({type:'delta',text:'旧片段'});started.resolve();await end.promise;return{ok:true,status:'ok',answer:'新回答'};};
  const pending=f.send({},e=>events.push(e));await started.promise;
  assert.equal((await f.turns.steer('turn-1','补充说明')).steered,true);assert.deepEqual(events.map(e=>e.type),['delta','turn-reset']);
  assert.equal(f.steers[0].project.id,'a');assert.equal(f.steers[0].model,'fixture/check');end.resolve();await pending;
  assert.equal((await f.turns.steer('turn-1','补充说明')).steered,false);
});

test('停止后保留部分回答，不保存成功引用，即便模型迟到返回成功',async t=>{
  const f=fixture(t),started=deferred(),end=deferred();f.add();
  f.backend.askStream=async input=>{started.resolve();await end.promise;return{ok:true,status:'ok',answer:'已有片段',memory:{items:input.memory.items},subagents:[{id:'child',state:'cancelled'}]};};
  const pending=f.send();await started.promise;f.turns.cancel('turn-1');end.resolve();const result=await pending;
  assert.equal(result.status,'aborted');assert.equal(result.answer,'已有片段');assert.deepEqual(result.subagents,[{id:'child',state:'cancelled'}]);
});

test('记忆不可读时显式失败，模型不会收到本轮问题',async t=>{
  const f=fixture(t);f.personal.db.exec('DROP TABLE personal_units');const result=await f.send();
  assert.equal(result.category,'memory-unavailable');assert.equal(f.calls.length,0);
});

test('引用回执失败保留成功回答，后续轮次仍能继续',async t=>{
  const f=fixture(t);f.add();f.personal.db.exec("CREATE TRIGGER fail_turn_reference BEFORE INSERT ON knowledge_chat_references BEGIN SELECT RAISE(ABORT,'fixture'); END");
  const result=await f.send();assert.equal(result.ok,true);assert.equal(result.memory.referenceTracking.status,'failed');
  f.personal.db.exec('DROP TRIGGER fail_turn_reference');assert.equal((await f.send({turnId:'turn-2'})).memory.referenceTracking.status,'recorded');
});

test('撤回在模型缓存已丢失时仍使用真实会话库移除最后一轮',async t=>{
  const f=fixture(t);f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'原问题'});f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:'原回答'});
  f.backend.rewindLast=async()=>{throw Error('缓存已丢失');};const result=await f.turns.rewind({sessionId:f.session.id});
  assert.equal(result.rewound,true);assert.equal(result.text,'原问题');assert.equal(result.pi,false);assert.equal(f.chats.getTranscript(f.session.id).messages.length,0);
});

test('关闭会停止活动轮次，忽略迟到事件并拒绝新发送',async t=>{
  const f=fixture(t),started=deferred(),end=deferred(),events=[];
  f.backend.askStream=async input=>{started.resolve();await end.promise;input.onEvent({type:'delta',text:'迟到'});return{ok:true,status:'ok',answer:'迟到'};};
  const pending=f.send({},e=>events.push(e));await started.promise;f.turns.dispose();end.resolve();
  assert.equal((await pending).status,'aborted');assert.equal(events.length,0);assert.equal((await f.send()).ok,false);
});

test('窗口订阅者关闭或抛错不会破坏回答与轮次清理',async t=>{
  const f=fixture(t),result=await f.send({},()=>{throw Error('窗口已经销毁');});
  assert.equal(result.ok,true);assert.equal(f.turns.cancel('turn-1').aborted,false);
});
test('关闭后的撤回不访问模型，也不删除本机会话',async t=>{
  const f=fixture(t);f.chats.appendMessage({sessionId:f.session.id,role:'user',text:'保留'});
  f.backend.rewindLast=async()=>{assert.fail('关闭后不应访问模型');};f.turns.dispose();
  assert.equal((await f.turns.rewind({sessionId:f.session.id})).reason,'closed');assert.equal(f.chats.getTranscript(f.session.id).messages.length,1);
});

test('bro在轮次入口请求完整上一条回答，执行授权不由模型参数伪造',async t=>{
 const f=fixture(t),full='原回答'.repeat(500)+'END-OF-FULL';f.chats.appendMessage({sessionId:f.session.id,role:'assistant',text:full});
 await f.send({question:'/skill:pstack:bro 重述',approved:true,granted:true});
 assert.equal(f.calls[0].history.at(-1).text,full);assert.ok(f.calls[0].executionAccess.authorize);
 const events=[];f.backend.askStream=async input=>{await input.executionAccess.authorize({kind:'command',scope:'one',title:'执行',detail:'范围',signal:input.signal});return{ok:true,answer:'完成'};};
 const pending=f.send({},event=>events.push(event));await new Promise(resolve=>setImmediate(resolve));const request=events.find(event=>event.type==='permission');assert.ok(request);
 assert.equal(f.turns.permission({turnId:'wrong',requestId:request.requestId,approved:true}).accepted,false);
 f.turns.permission({turnId:'turn-1',requestId:request.requestId,approved:true,remember:true});assert.equal((await pending).ok,true);
});
