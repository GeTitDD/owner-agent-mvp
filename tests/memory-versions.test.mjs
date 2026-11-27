// 活跃版本底座：真实 SQLite、知识修订与人工决定；无模型和外部文件读取。
import test from 'node:test';import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { DreamingStore } from '../src/knowledge/dreaming-store.mjs';
import { MemoryVersions } from '../src/knowledge/memory-versions.mjs';
import { dreamingFixture,dreamingReply,addSupportedKnowledge } from './helpers/dreaming-fixture.mjs';
const reviewed={reviewedContent:true,conditions:true,scope:true,reason:'已比较固定原文、适用条件和项目范围；这是人工核对，不声明独立实验通过。'};
function setup(t,{onDisk=false,kind='duplicate',refKind='knowledge',accepted=true,status='unverified',resolveEvidence=null}={}){
 const f=dreamingFixture(t,{onDisk}),anchor=f.add('a',{title:'可追溯人工原文',content:'人工原文：读取操作必须核对幂等性，写入不得直接重试。',evidenceRefs:[]});
 const evidenceRef=refKind==='knowledge'?`knowledge:${anchor.id}@1`:'note:unresolved';
 const rows=kind==='cross_project_guide'?['a','b'].map(id=>addSupportedKnowledge(f.personal,id,`run-${id}`).unit):[f.first,f.second];
 for(const source of kind==='cross_project_guide'?[]:rows)f.personal.update(source.id,{...source,evidenceRefs:[refKind==='execution'?`execution:${source.projectId}`:evidenceRef],verificationStatus:status},{expectedRevision:1});
 const now=()=>new Date('2026-11-28T01:00:00Z'),dreaming=new DreamingStore({personalStore:f.personal,clock:now}),material=f.snapshot(rows,kind==='cross_project_guide'?['a','b']:['a']);
 const run=dreaming.enqueue({material,model:'fixture-local/check',contextKey:'a:version-session'}),claim=dreaming.claim(run.id);dreaming.beginPrompt(run.id,claim.token);
 const done=dreaming.complete(run.id,claim.token,dreamingReply(material,{kind,evidenceRefs:refKind==='execution'?[...new Set(rows.flatMap(row=>kind==='cross_project_guide'?row.evidenceRefs:[`execution:${row.projectId}`]))]:[evidenceRef]}));let card=dreaming.candidate(done.candidateIds[0]);
 if(accepted)card=dreaming.decide({id:card.id,decision:'accepted',expectedRevision:card.expectedRevision,expectedHash:card.expectedHash});
 const exists=new Set(['a','b']),versions=new MemoryVersions({personalStore:f.personal,dreamingStore:dreaming,clock:now,projectExists:id=>exists.has(id),resolveEvidence});
 const prepare=()=>versions.prepare({projectId:'a',candidateId:card.id});
 const activate=(plan=prepare(),extra={})=>versions.activate({projectId:'a',candidateId:card.id,expectedHash:plan.previewHash,attestation:reviewed,...extra});
 const rollback=(head=versions.head('a'),extra={})=>versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,reason:'恢复启用前的具体修订',...extra});
 return{...f,anchor,evidenceRef,card,dreaming,versions,prepare,activate,rollback,exists};
}
test('启用前检查只读，不创建派生知识、版本或当前指针',t=>{
 const f=setup(t),plan=f.prepare();assert.equal(plan.ready,true);assert.equal(plan.payload.verificationStatus,'unverified');
 assert.equal(f.personal.list().length,4);assert.equal(f.versions.head('a').revision,0);assert.deepEqual(f.versions.history('a'),[]);
 assert.equal(plan.proofs[0].kind,'knowledge');assert.equal(plan.proofs[0].independentExecution,false);
});
test('最新决定未接受或项目归属不符时不能借候选启用',t=>{
 const f=setup(t,{accepted:false});assert.equal(f.prepare().ready,false);assert.throws(()=>f.activate(),/最新决定不是已接受/u);
 assert.throws(()=>f.versions.prepare({projectId:'b',candidateId:f.card.id}),/不属于本项目/u);assert.equal(f.personal.list().length,4);
});
test('任意文字证据不可追溯，人工勾选不能把它变成真实依据',t=>{
 const f=setup(t,{refKind:'note'}),plan=f.prepare();assert.equal(plan.ready,false);assert.match(plan.issues.join('；'),/证据不可追溯/u);
 assert.throws(()=>f.activate(plan),/证据不可追溯/u);assert.equal(f.versions.head('a').revision,0);
});
test('证据自身修订改变会使旧检查失效，不只核对待整理正文',t=>{
 const f=setup(t),plan=f.prepare();f.personal.update(f.anchor.id,{...f.anchor,content:'原证据已经发生变化'},{expectedRevision:1});
 assert.match(f.prepare().issues.join('；'),/证据已有新修订/u);assert.throws(()=>f.activate(plan),/检查已变化/u);
});
test('循环引用不能替代独立来源；冲突和待复核不是靠接受就已解决',t=>{
 for(const options of [{kind:'conflict'},{kind:'reverify',status:'needs_reverification'},{status:'disputed'}]){
  const f=setup(t,options);assert.equal(f.prepare().ready,false);assert.throws(()=>f.activate(),/冲突|待复核/u);
 }
});
test('来源、登记或候选决定变化后旧检查不能启用',t=>{
 const f=setup(t),plan=f.prepare();f.personal.update(f.first.id,{...f.personal.get(f.first.id),content:'新来源边界'},{expectedRevision:2});
 assert.throws(()=>f.activate(plan),/检查已变化/u);
 const g=setup(t),old=g.prepare();g.exists.delete('a');assert.throws(()=>g.activate(old),/项目已移除/u);
 const h=setup(t),before=h.prepare(),card=h.dreaming.candidate(h.card.id);h.dreaming.decide({id:card.id,decision:'rejected',expectedHash:card.expectedHash,expectedRevision:card.expectedRevision});assert.throws(()=>h.activate(before),/检查已变化/u);
});
test('明确人工核对正文、条件、范围及理由缺一不可',t=>{
 const f=setup(t),plan=f.prepare();for(const attestation of [null,{...reviewed,reviewedContent:false},{...reviewed,scope:false},{...reviewed,conditions:false},{...reviewed,reason:''}])
  assert.throws(()=>f.activate(plan,{attestation}),/明确核对|人工核对理由/u);
 assert.equal(f.personal.list().length,4);
});
test('原子启用新条目与活跃绑定，原内容和原修订一字不改',t=>{
 const f=setup(t),first=f.personal.get(f.first.id),history=f.personal.revisions(f.first.id),result=f.activate();
 assert.equal(result.headRevision,1);assert.equal(result.currentHead.revision,1);assert.deepEqual(f.personal.get(f.first.id),first);assert.deepEqual(f.personal.revisions(f.first.id),history);
 const active=f.versions.projectRecords('a').records;assert.equal(active.some(row=>row.id===f.first.id||row.id===f.second.id),false);
 const derived=active.find(row=>row.sourceRef?.startsWith('dreaming:'));assert.ok(derived);assert.equal(derived.verificationStatus,'unverified');assert.match(derived.content,/适用条件：|例外/u);
 assert.equal(f.personal.list().length,5);assert.equal(f.versions.history('a')[0].details.reviewed.scope,true);
});
test('相同请求重试只返回原收据，不能重复建立派生条目或版本',t=>{
 const f=setup(t),plan=f.prepare(),first=f.activate(plan),repeat=f.activate(plan);assert.equal(repeat.duplicate,true);assert.equal(repeat.versionId,first.versionId);
 assert.equal(f.personal.list().length,5);assert.equal(f.versions.history('a').length,1);
});
test('条件不同的共存建议不隐藏原知识，未管理的普通确认仍按原流程可用',t=>{
 const f=setup(t,{kind:'coexist'});f.activate();let records=f.versions.projectRecords('a').records;
 assert.ok(records.some(row=>row.id===f.first.id));assert.ok(records.some(row=>row.id===f.second.id));
 const added=f.add('a',{title:'后来正常确认的独立知识'});records=f.versions.projectRecords('a').records;assert.ok(records.some(row=>row.id===added.id));
});
test('回退恢复实际旧修订，不以回退时最新正文冒充原依据',t=>{
 const f=setup(t);f.activate();const original=f.personal.get(f.first.id);f.personal.update(original.id,{...original,content:'启用以后另行编辑的最新正文'},{expectedRevision:original.revision});
 const result=f.rollback(),restored=f.versions.projectRecords('a').records.find(row=>row.id===original.id);
 assert.equal(result.headRevision,2);assert.equal(restored.revision,2);assert.equal(restored.content,original.content);assert.equal(f.personal.get(original.id).revision,3);
 assert.equal(f.versions.projectRecords('a').records.some(row=>row.sourceRef?.startsWith('dreaming:')),false);assert.equal(f.personal.list().length,5);
 assert.deepEqual(f.versions.history('a').map(row=>row.operation),['rollback','activate']);
});
test('回退重试不再改指针，旧启用重试也不能把版本切回去',t=>{
 const f=setup(t),plan=f.prepare();f.activate(plan);const head=f.versions.head('a');const first=f.rollback(head),repeat=f.rollback(head);
 assert.equal(repeat.duplicate,true);assert.equal(first.versionId,repeat.versionId);const old=f.activate(plan);assert.equal(old.duplicate,true);assert.equal(old.currentHead.revision,2);
});
test('已归档或迁移归属的原条目不能被回退偷偷复活，保留原活跃版本',t=>{
 for(const kind of ['archive','move']){
  const f=setup(t);f.activate();const head=f.versions.head('a');
  if(kind==='archive')f.personal.db.prepare('UPDATE personal_units SET sync_archived_at=? WHERE id=?').run(new Date().toISOString(),f.first.id);
  else{const row=f.personal.get(f.first.id);f.personal.update(row.id,{...row,projectId:'b'},{expectedRevision:row.revision});}
  assert.throws(()=>f.rollback(head),/归档|归属改变/u);assert.equal(f.versions.head('a').versionId,head.versionId);assert.equal(f.versions.history('a').length,1);
 }
});
test('另一连接先启用，旧的不同人工决定不能覆盖；回退同样检查单调指针',t=>{
 const f=setup(t,{onDisk:true}),peer=new PersonalKnowledgeStore(f.filename);f.cleanups.push(()=>peer.close());
 const other=new MemoryVersions({personalStore:peer,projectExists:id=>f.exists.has(id)}),old=f.prepare();f.activate(old);
 assert.throws(()=>other.activate({projectId:'a',candidateId:f.card.id,expectedHash:old.previewHash,attestation:{...reviewed,reason:'另一窗口不同的人工决定'}}),/检查已变化/u);
 const head=f.versions.head('a');f.rollback(head);assert.throws(()=>other.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,reason:'旧窗口回退'}),/另一处改变/u);
 assert.equal(f.versions.head('a').revision,2);
});
test('版本或事件写入失败，原生新知识、派生登记和指针一并回滚，可原样重试',t=>{
 for(const table of ['knowledge_memory_heads','knowledge_memory_events']){
  const f=setup(t),plan=f.prepare();f.personal.db.exec(`CREATE TRIGGER fail_memory BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'fixture memory failure'); END`);
  assert.throws(()=>f.activate(plan),/fixture memory failure/u);assert.equal(f.personal.list().length,4);assert.equal(f.versions.head('a').revision,0);
  assert.equal(f.personal.db.prepare('SELECT COUNT(*) n FROM knowledge_memory_generated').get().n,0);assert.equal(f.personal.db.prepare('SELECT COUNT(*) n FROM knowledge_memory_versions').get().n,0);
  f.personal.db.exec('DROP TRIGGER fail_memory');assert.equal(f.activate(plan).headRevision,1);
 }
});
test('知识同步可重入事务保持普通创建行为，并拒绝异步事务回调',t=>{
 const f=setup(t),before=f.personal.list().length;
 assert.throws(()=>f.personal.atomicKnowledgeWrite(()=>{f.add('a');throw Error('outer failure');}),/outer failure/u);assert.equal(f.personal.list().length,before);
 assert.throws(()=>f.personal.atomicKnowledgeWrite(()=>Promise.resolve()),/must be synchronous/u);
 const row=f.add('a');assert.equal(f.personal.get(row.id).revision,1);
});
test('没有模型对象也可本地读取和回退，旧的完成引用与反馈保持原版本',t=>{
 const f=setup(t);f.personal.recordChatReferences({turnId:'old-turn',sessionId:'old-session',projectId:'a',contextHash:'a'.repeat(64),items:[{kind:'knowledge',id:f.first.id,revision:2,referenceHash:'b'.repeat(64),payloadHash:null}]});
 const before=f.personal.listChatReferences({id:f.first.id});f.activate();f.rollback();assert.deepEqual(f.personal.listChatReferences({id:f.first.id}),before);
 assert.ok(f.versions.projectRecords('a').records.some(row=>row.id===f.first.id));
});

const evidenceProof=(ref,{source})=>({ref,projectId:source.projectId,kind:'execution',hash:'c'.repeat(64),recordId:`run-${source.projectId}`,independentExecution:true});
test('跨项目指南必须有两个项目的独立执行依据，只在明确落点启用',t=>{
 const f=setup(t,{kind:'cross_project_guide',refKind:'execution',resolveEvidence:evidenceProof});
 assert.equal(f.prepare().ready,true);const before=f.personal.get(f.other.id),otherHead=f.versions.head('b');f.activate();
 assert.deepEqual(f.personal.get(f.other.id),before);assert.deepEqual(f.versions.head('b'),otherHead);
 assert.ok(f.versions.projectRecords('a').records.some(row=>row.sourceRef?.startsWith('dreaming:')));
 assert.equal(f.versions.projectRecords('b').records.some(row=>row.sourceRef?.startsWith('dreaming:')),false);
 for(const resolveEvidence of [
  (ref,ctx)=>({...evidenceProof(ref,ctx),recordId:'same-run'}),
  (ref,ctx)=>({...evidenceProof(ref,ctx),independentExecution:false}),
  (ref,ctx)=>({...evidenceProof(ref,ctx),projectId:'foreign'})
 ]){const g=setup(t,{kind:'cross_project_guide',refKind:'execution',resolveEvidence});assert.equal(g.prepare().ready,false);assert.throws(()=>g.activate(),/独立执行|不可追溯/u);}
});
test('宿主证据摘要改变会使旧检查失效，异步或缺失解析不得降级放行',t=>{
 let hash='c'.repeat(64);const f=setup(t,{refKind:'execution',resolveEvidence:(ref,ctx)=>({...evidenceProof(ref,ctx),hash})}),plan=f.prepare();
 assert.equal(plan.ready,true);hash='d'.repeat(64);assert.throws(()=>f.activate(plan),/检查已变化/u);
 for(const resolveEvidence of [()=>null,()=>({then(){}})]){const g=setup(t,{refKind:'execution',resolveEvidence});assert.equal(g.prepare().ready,false);}
});
test('已启用正文固定具体修订，版本或审计损坏不会静默使用',t=>{
 const f=setup(t),receipt=f.activate(),unit=f.versions.projectRecords('a').records.find(row=>row.sourceRef?.startsWith('dreaming:'));
 f.personal.update(unit.id,{...unit,content:'后来另行编辑的派生正文'},{expectedRevision:unit.revision});
 assert.equal(f.versions.projectRecords('a').records.find(row=>row.id===unit.id).content,unit.content);
 f.personal.db.prepare("UPDATE knowledge_memory_versions SET payload_hash=? WHERE id=?").run('0'.repeat(64),receipt.versionId);
 assert.throws(()=>f.versions.projectRecords('a'),/摘要不匹配/u);
 f.personal.db.prepare("UPDATE knowledge_memory_events SET details_hash=? WHERE version_id=?").run('0'.repeat(64),receipt.versionId);
 assert.throws(()=>f.versions.history('a'),/审计摘要不匹配/u);
});
function raceWorker(t,filename,request){
 const child=fork(new URL('./fixtures/memory-version-race-worker.mjs',import.meta.url),[filename,JSON.stringify(request)],{execArgv:[],stdio:['ignore','ignore','pipe','ipc']});
 let readyResolve,readyReject,doneResolve,doneReject,readySeen=false,doneSeen=false,stderr='';
 const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;}),done=new Promise((resolve,reject)=>{doneResolve=resolve;doneReject=reject;});done.catch(()=>{});
 child.stderr.on('data',data=>{stderr=(stderr+data).slice(-2000);});
 child.on('message',message=>{if(message.ready){readySeen=true;readyResolve(message);}else{doneSeen=true;doneResolve(message);}});
 child.on('error',error=>{readyReject(error);doneReject(error);});
 const closed=new Promise(resolve=>child.on('exit',code=>{const error=Error(`版本竞争子进程提前退出 ${code} ${stderr}`);if(!readySeen)readyReject(error);if(!doneSeen)doneReject(error);resolve();}));
 t.after(async()=>{if(child.exitCode===null)child.kill();await closed;});return{child,ready,done,closed};
}
for(const operation of ['activate','rollback'])test(`双独立进程竞争 ${operation} 只能发布一个新指针`,{timeout:20000},async t=>{
 const f=setup(t,{onDisk:true}),plan=f.prepare();if(operation==='rollback')f.activate(plan);
 const head=f.versions.head('a'),request=operation==='activate'?{projectId:'a',candidateId:f.card.id,expectedHash:plan.previewHash,attestation:reviewed}:{projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,reason:'竞争回退'};
 const a=raceWorker(t,f.filename,{operation,...request,actor:'window-a'}),b=raceWorker(t,f.filename,{operation,...request,actor:'window-b'});
 const [ra,rb]=await Promise.all([a.ready,b.ready]);assert.notEqual(ra.pid,rb.pid);a.child.send('start');b.child.send('start');
 const results=await Promise.all([a.done,b.done]);await Promise.all([a.closed,b.closed]);
 assert.equal(results.filter(row=>row.ok).length,1);assert.match(results.find(row=>!row.ok).error,/检查已变化|另一处改变/u);
 assert.equal(f.versions.head('a').revision,head.revision+1);assert.equal(f.versions.history('a').length,head.revision+1);assert.equal(f.personal.list().length,5);
 t.diagnostic(JSON.stringify({operation,pidA:ra.pid,pidB:rb.pid,headRevision:f.versions.head('a').revision}));
});
