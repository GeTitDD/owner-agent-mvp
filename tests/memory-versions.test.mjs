// 活跃版本底座：真实 SQLite、知识修订与人工决定；无模型和外部文件读取。
import test from 'node:test';import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';import path from 'node:path';
import { OwnerStore } from '../src/owner-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { DreamingDesktop } from '../src/knowledge/dreaming-desktop.mjs';
import { readActiveMemory } from '../src/knowledge/active-memory.mjs';
import { createMemoryEvidenceResolver } from '../src/knowledge/memory-evidence.mjs';
import { readIdeaExtractionSource } from '../src/knowledge-loop/idea-extraction.mjs';
import { recallExperience } from '../src/knowledge/recall.mjs';
import { createDomainEngine } from '../src/engine.mjs';
import { KnowledgeReuse } from '../src/knowledge-loop/reuse.mjs';
import { PiChatService, CHAT_TOOLS } from '../src/pi-chat.mjs';
import { recordCompletedChatReferences } from '../src/knowledge/chat-references.mjs';
import { insertJob,insertWorkspace,insertPatch,insertRun } from '../scripts/knowledge-loop/fixtures.mjs';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { DreamingStore } from '../src/knowledge/dreaming-store.mjs';
import { MemoryVersions } from '../src/knowledge/memory-versions.mjs';
import { dreamingFixture,dreamingReply,addSupportedKnowledge } from './helpers/dreaming-fixture.mjs';
const reviewed={reviewedContent:true,conditions:true,scope:true,reason:'已比较固定原文、适用条件和项目范围；这是人工核对，不声明独立实验通过。'};
function setup(t,{onDisk=false,kind='duplicate',refKind='knowledge',accepted=true,status='unverified',resolveEvidence=null,sourceLessons=false}={}){
 const f=dreamingFixture(t,{onDisk}),anchor=f.add('a',{title:'可追溯人工原文',content:'人工原文：读取操作必须核对幂等性，写入不得直接重试。',evidenceRefs:[]});
 const evidenceRef=refKind==='knowledge'?`knowledge:${anchor.id}@1`:'note:unresolved';
 const rows=kind==='cross_project_guide'?['a','b'].map(id=>addSupportedKnowledge(f.personal,id,`run-${id}`).unit):[f.first,f.second];
 for(const source of kind==='cross_project_guide'?[]:rows){
  const lesson=sourceLessons?f.personal.addLesson({projectId:'a',sourceRecordId:`fixture-${source.id}`,phenomenon:'读取重试旧经验',mechanism:'合成解释',countermeasure:'原读取边界',verificationStatus:'unverified',evidenceRefs:[evidenceRef]},
   {evidence:[{recordId:`fixture-${source.id}`,ref:evidenceRef,kind:'record',excerpt:'合成旧经验来源，不证明实际执行'}]}):null;
  f.personal.update(source.id,{...source,evidenceRefs:[refKind==='execution'?`execution:${source.projectId}`:evidenceRef],verificationStatus:status,...(lesson?{sourceRef:`knowledge-loop:lesson:${lesson.id}`}:{})},{expectedRevision:1});
 }
 const now=()=>new Date('2026-11-28T01:00:00Z'),dreaming=new DreamingStore({personalStore:f.personal,clock:now}),material=f.snapshot(rows,kind==='cross_project_guide'?['a','b']:['a']);
 const run=dreaming.enqueue({material,model:'fixture-local/check',contextKey:'a:version-session'}),claim=dreaming.claim(run.id);dreaming.beginPrompt(run.id,claim.token);
 const done=dreaming.complete(run.id,claim.token,dreamingReply(material,{kind,evidenceRefs:refKind==='execution'?[...new Set(rows.flatMap(row=>kind==='cross_project_guide'?row.evidenceRefs:[`execution:${row.projectId}`]))]:[evidenceRef]}));let card=dreaming.candidate(done.candidateIds[0]);
 if(accepted)card=dreaming.decide({id:card.id,decision:'accepted',expectedRevision:card.expectedRevision,expectedHash:card.expectedHash});
 const exists=new Set(['a','b']),versions=new MemoryVersions({personalStore:f.personal,dreamingStore:dreaming,clock:now,projectExists:id=>exists.has(id),resolveEvidence});
 const prepare=()=>versions.prepare({projectId:'a',candidateId:card.id});
 const activate=(plan=prepare(),extra={})=>versions.activate({projectId:'a',candidateId:card.id,expectedHash:plan.previewHash,attestation:reviewed,...extra});
 const rollbackProofs=new Map();
 const rollbackProof=(head)=>{if(!rollbackProofs.has(head.versionId))rollbackProofs.set(head.versionId,versions.prepareRollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision}).expectedHash);return rollbackProofs.get(head.versionId);};
 const rollback=(head=versions.head('a'),extra={})=>versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:rollbackProof(head),reason:'恢复启用前的具体修订',...extra});
 return{...f,anchor,evidenceRef,card,dreaming,versions,prepare,activate,rollback,rollbackProof,exists};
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
 const head=f.versions.head('a');f.rollback(head);assert.throws(()=>other.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:f.rollbackProof(head),reason:'旧窗口回退'}),/另一处改变/u);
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
 const before=f.personal.listChatReferences({knowledgeId:f.first.id});f.activate();f.rollback();assert.deepEqual(f.personal.listChatReferences({knowledgeId:f.first.id}),before);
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
 const head=f.versions.head('a'),request=operation==='activate'?{projectId:'a',candidateId:f.card.id,expectedHash:plan.previewHash,attestation:reviewed}:{projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:f.rollbackProof(head),reason:'竞争回退'};
 const a=raceWorker(t,f.filename,{operation,...request,actor:'window-a'}),b=raceWorker(t,f.filename,{operation,...request,actor:'window-b'});
 const [ra,rb]=await Promise.all([a.ready,b.ready]);assert.notEqual(ra.pid,rb.pid);a.child.send('start');b.child.send('start');
 const results=await Promise.all([a.done,b.done]);await Promise.all([a.closed,b.closed]);
 assert.equal(results.filter(row=>row.ok).length,1);assert.match(results.find(row=>!row.ok).error,/检查已变化|另一处改变/u);
 assert.equal(f.versions.head('a').revision,head.revision+1);assert.equal(f.versions.history('a').length,head.revision+1);assert.equal(f.personal.list().length,5);
 t.diagnostic(JSON.stringify({operation,pidA:ra.pid,pidB:rb.pid,headRevision:f.versions.head('a').revision}));
});

function attachOwner(f){
 const owner=new OwnerStore(path.join(f.root,'owner.sqlite'));f.cleanups.push(()=>owner.close());
 for(const id of ['a','b']){fs.mkdirSync(path.join(f.root,id),{recursive:true});owner.registerProject({id,name:`真实存储夹具 ${id}`,root:path.join(f.root,id),primaryDomain:'software-engineering'});}
 return owner;
}
const recallAll=(f,owner,more={})=>recallExperience({personalStore:f.personal,ownerStore:owner,projectId:'a',includeAll:true,limit:50,...more});
test('实际召回与关联资料统一切换，回退原修订且完成引用完全不变',t=>{
 const f=setup(t,{onDisk:true}),owner=attachOwner(f),before=recallAll(f,owner);
 const result=recordCompletedChatReferences({personalStore:f.personal,memory:before,result:{ok:true,status:'ok'},turnId:'before-activation',sessionId:'session-a',projectId:'a'});
 assert.equal(result.status,'recorded');const references=f.personal.listChatReferences({knowledgeId:f.first.id});
 f.activate();const after=recallAll(f,owner),derived=after.items.find(row=>row.sourceRef.startsWith('dreaming:'));
 assert.ok(derived);assert.deepEqual(derived.applicability,f.card.draft.applicability);assert.deepEqual(derived.exceptions,f.card.draft.exceptions);assert.deepEqual(derived.unknowns,f.card.draft.unknowns);assert.equal(after.items.some(row=>row.id===f.first.id||row.id===f.second.id),false);assert.notEqual(before.activeMemory.fingerprint,after.activeMemory.fingerprint);
 assert.equal(recallAll(f,owner,{projectId:'b'}).items.some(row=>row.id===derived.id),false);
 const linked=recallAll(f,owner,{projectId:'b',linkedProjects:[{id:'a',materials:['experience']}]});assert.ok(linked.items.some(row=>row.id===derived.id));assert.equal(linked.items.some(row=>row.id===f.first.id),false);
 const old=f.personal.get(f.first.id);f.personal.update(old.id,{...old,content:'启用之后编辑，不能冒充回退原文'},{expectedRevision:old.revision});f.rollback();
 const reverted=recallAll(f,owner),restored=reverted.items.find(row=>row.id===f.first.id);
 assert.equal(restored.content,old.content);assert.equal(restored.ref,`knowledge:${old.id}@2`);assert.notEqual(reverted.activeMemory.fingerprint,before.activeMemory.fingerprint);
 assert.deepEqual(f.personal.listChatReferences({knowledgeId:f.first.id}),references);assert.equal(reverted.items.some(row=>row.id===derived.id),false);
});
test('真实编译与复用记录使用活跃具体修订，旧快照和旧用量不被改写',async t=>{
 const f=setup(t,{onDisk:true}),cwd=path.join(f.root,'compile');fs.mkdirSync(cwd);
 fs.writeFileSync(path.join(cwd,'domain-context.json'),JSON.stringify({project:{id:'a',environment:{},requirements:{}},domainRoot:path.resolve('domains'),domains:[{id:'software-engineering',version:'1.0.0'}],context:{maxTokens:20000},workspace:{enabled:true,includeProject:true,importDomainIds:[]}}));
 const engine=createDomainEngine({dbPath:f.filename});f.cleanups.push(()=>engine.close());const reuse=new KnowledgeReuse({personalStore:f.personal,engine});
 const compile=run=>reuse.compileAsync({cwd,task:'幂等 读取 重试 边界',targetRunId:run,projectId:'a'});
 const before=await compile('before');assert.ok(before.plan.knowledgeRefs.includes(`workspace:${f.first.id}:r2`));
 f.activate();const after=await compile('after'),derived=f.versions.projectRecords('a').records.find(row=>row.sourceRef?.startsWith('dreaming:'));
 assert.ok(after.plan.knowledgeRefs.includes(`workspace:${derived.id}:r1`));assert.equal(after.plan.knowledgeRefs.includes(`workspace:${f.first.id}:r2`),false);
 assert.notEqual(before.plan.projectSnapshotId,after.plan.projectSnapshotId);assert.deepEqual(before.usages.map(row=>row.revision),[2,2]);
 const old=f.personal.get(f.first.id);f.personal.update(old.id,{...old,content:'错误的新修订，不得替换回退知识'},{expectedRevision:2});f.rollback();
 const restored=await compile('restored');assert.ok(restored.plan.knowledgeRefs.includes(`workspace:${f.first.id}:r2`));assert.equal(restored.plan.knowledgeRefs.includes(`workspace:${f.first.id}:r3`),false);
 assert.notEqual(before.plan.projectSnapshotId,restored.plan.projectSnapshotId);assert.ok(restored.usages.some(row=>row.knowledgeId===f.first.id&&row.revision===2));
 assert.ok(before.plan.dynamicContext.includes(old.content));assert.equal(after.plan.dynamicContext.includes('错误的新修订'),false);
});
test('后续整理只列举并发送活跃来源，旧候选不能从隐藏原文继续启用',async t=>{
 const f=setup(t,{onDisk:true}),owner=attachOwner(f),chats=new ChatSessionStore({db:owner.db}),session=chats.createSession({projectId:'a',title:'接入验证'});
 const service=new DreamingDesktop({ownerStore:owner,personalStore:f.personal,chats,cwd:f.root,getModel:()=> 'fixture-local/check'});f.cleanups.push(()=>service.dispose());
 const context={sessionId:session.id,projectId:'a'};f.activate();const derived=f.versions.projectRecords('a').records.find(row=>row.sourceRef?.startsWith('dreaming:'));
 const page=(await service.request('sources',context)).page;assert.ok(page.items.some(row=>row.id===derived.id));assert.equal(page.items.some(row=>row.id===f.first.id),false);assert.equal(page.items.some(row=>Object.hasOwn(row,'content')),false);
 assert.throws(()=>f.snapshot(),/不是当前活跃/u);
 const material=f.snapshot([derived,f.anchor]);assert.ok(material.sources.some(row=>row.id===derived.id&&row.revision===1));
 f.rollback();const reverted=(await service.request('sources',context)).page;assert.ok(reverted.items.some(row=>row.id===f.first.id));assert.equal(reverted.items.some(row=>row.id===derived.id),false);
 assert.throws(()=>f.snapshot([derived,f.anchor]),/不是当前活跃/u);
});
test('旧条目后来编辑不改变活跃整理发送的原文与修订',t=>{
 const f=setup(t);f.activate();f.rollback();const source=f.personal.get(f.first.id);f.personal.update(source.id,{...source,content:'比当前活跃版本更新的工作台正文'},{expectedRevision:2});
 const material=f.snapshot();assert.equal(material.sources.find(row=>row.id===source.id).revision,2);assert.equal(material.sources.find(row=>row.id===source.id).content,source.content);
});
test('投影只读取授权范围且没有工作台两千条窗口截断',t=>{
 const f=setup(t);f.personal.atomicKnowledgeWrite(()=>{for(let i=0;i<2001;i++)f.add('a',{title:`独立条目 ${i}`});});
 const get=f.personal.get.bind(f.personal);f.personal.get=id=>{assert.notEqual(id,f.other.id,'不读取未授权项目正文');return get(id);};
 const read=readActiveMemory({personalStore:f.personal,projectIds:['a'],includeLessons:false});assert.equal(read.records.length,2004);
 assert.equal(readActiveMemory({personalStore:f.personal,projectIds:[],includeLessons:false}).records.length,0);
});
test('派生正文即使经同步导入或移为领域条目，也不能绕过本地活跃版本进入模型',t=>{
 const f=setup(t);f.activate();const unit=f.versions.projectRecords('a').records.find(row=>row.sourceRef?.startsWith('dreaming:'));f.rollback();
 const peer=new PersonalKnowledgeStore(':memory:');f.cleanups.push(()=>peer.close());
 peer.importSyncRecord({kind:'knowledge',id:unit.id,payload:unit,expectedStateHash:null});
 assert.ok(peer.syncRecords().some(({row})=>row.id===unit.id));assert.ok(peer.list().some(row=>row.id===unit.id));
 assert.equal(readActiveMemory({personalStore:peer,projectIds:['a'],includeLessons:false}).records.length,0);
 f.personal.update(unit.id,{...unit,scope:'domain',layer:'applied',projectId:null},{expectedRevision:1});
 assert.equal(readActiveMemory({personalStore:f.personal,domainIds:['software-engineering'],includeLessons:false}).records.some(({row})=>row.id===unit.id),false);
});
test('活跃版本损坏或新风险标记时明确失败，不从最新行降级读出其它正文',t=>{
 const f=setup(t,{kind:'coexist'});f.activate();const row=f.personal.get(f.first.id);f.personal.update(row.id,{...row,verificationStatus:'needs_reverification'},{expectedRevision:row.revision});
 assert.throws(()=>readActiveMemory({personalStore:f.personal,projectIds:['a']}),/需要重新验证/u);
 const g=setup(t),head=g.activate();g.personal.db.prepare('UPDATE knowledge_memory_versions SET payload_hash=? WHERE id=?').run('0'.repeat(64),head.versionId);
 assert.throws(()=>readActiveMemory({personalStore:g.personal,projectIds:['a']}),/摘要不匹配/u);
});
test('同一模型会话在启用和回退后重建，稳定版本续用，历史回答保留历史身份',async t=>{
 const f=setup(t,{onDisk:true}),owner=attachOwner(f),sessions=[];
 const factory={async create(){const state={prompts:[],disposed:false};sessions.push(state);return{activeTools:()=>[...CHAT_TOOLS],sessionId:()=>`session-${sessions.length}`,model:'fixture-local/check',prompt:async prompt=>{state.prompts.push(prompt);},getLastText:()=> '接入测试回答',abort(){},dispose(){state.disposed=true;}};}};
 const chat=new PiChatService({sessionFactory:factory,model:'fixture-local/check',skills:[],logger:{error(){}}});f.cleanups.push(()=>{for(const key of [...chat.sessions.keys()])chat.drop(key);});
 const ask=()=>chat.ask({project:owner.getProject('a'),question:'读取失败如何核对幂等性？',sessionId:'same-session',history:[{role:'assistant',text:'先前的历史回答，保留但不是当前依据。'}],memory:recallAll(f,owner)});
 assert.equal((await ask()).ok,true);await ask();assert.equal(sessions.length,1);
 f.activate();assert.equal((await ask()).ok,true);assert.equal(sessions.length,2);assert.equal(sessions[0].disposed,true);assert.match(sessions[1].prompts[0],/a 集合 r1/u);
 assert.match(sessions[1].prompts[0],/先前的历史回答/u);assert.match(sessions[1].prompts[0],/前轮引用是历史/u);
 f.rollback();assert.equal((await ask()).ok,true);assert.equal(sessions.length,3);assert.equal(sessions[1].disposed,true);assert.match(sessions[2].prompts[0],/a 集合 r2/u);
 await ask();assert.equal(sessions.length,3);
});
test('宿主精确解析真实灵感版本及片段，原文变更、伪造片段和跨项目读取均拒绝',t=>{
 let resolver;const f=setup(t,{onDisk:true,resolveEvidence:(...args)=>resolver(...args)}),owner=attachOwner(f),idea=owner.addIdeaItem({projectId:'a',title:'原文核对',rawText:'读取失败先核对幂等性，这是人工记录不是独立实验。'});
 const material=readIdeaExtractionSource({ownerStore:owner,projectId:'a',ideaId:idea.id}),resolve=createMemoryEvidenceResolver({ownerStore:owner}),ctx={source:{projectId:'a'},projectIds:['a']};
 const proof=resolve(material.evidence[0].ref,ctx);assert.equal(proof.kind,'idea');assert.equal(proof.independentExecution,false);
 assert.throws(()=>resolve(material.evidence[0].ref,{source:{projectId:'b'},projectIds:['b']}),/另一项目/u);
 assert.throws(()=>resolve(material.record.id+':8',ctx),/片段已变化/u);
 owner.updateIdeaItem(idea.id,{rawText:'原文已改变'});
 assert.throws(()=>resolve(material.evidence[0].ref,ctx),/已变化/u);
});
test('真实终态审计解析无分页限制；生成任务和假运行不能充当独立执行',t=>{
 const f=setup(t,{onDisk:true}),owner=attachOwner(f),task=owner.createTask({projectId:'a',title:'隔离审计'}),baseSha='a'.repeat(40);
 insertJob(owner,{id:'proof-job',projectId:'a',taskId:task.id,title:'合成任务',baseSha});
 insertWorkspace(owner,{id:'proof-ws',projectId:'a',jobId:'proof-job',baseSha,root:f.root});
 insertPatch(owner,{id:'proof-patch',projectId:'a',jobId:'proof-job',taskId:task.id,workspaceId:'proof-ws',baseSha,filePath:'src/retry.js',content:'fixture'});
 insertRun(owner,{id:'proof-run',projectId:'a',jobId:'proof-job',workspaceId:'proof-ws',patchId:'proof-patch',baseSha,testStatus:'pass',root:f.root});
 const resolve=createMemoryEvidenceResolver({ownerStore:owner}),ctx={source:{projectId:'a'},projectIds:['a']};
 for(const ref of ['job:proof-job','patch:proof-patch','sandbox:proof-run','evidence:proof-run:stdout',`task:${task.id}`]){const proof=resolve(ref,ctx);assert.equal(proof.independentExecution,false);assert.equal(proof.hash.length,64);}
 const sandbox=resolve('sandbox:proof-run',ctx);assert.equal(sandbox.recordId,resolve('patch:proof-patch',ctx).recordId);
 owner.db.prepare("UPDATE owner_sandbox_runs SET provider='docker',started_at=created_at WHERE id='proof-run'").run();
 assert.equal(resolve('sandbox:proof-run',ctx).independentExecution,true);
 assert.throws(()=>resolve('sandbox:proof-run',{source:{projectId:'b'},projectIds:['b']}),/未读取正文/u);
 const prior=resolve('sandbox:proof-run',ctx);owner.db.prepare("UPDATE owner_sandbox_runs SET test_status='fail' WHERE id='proof-run'").run();assert.notEqual(resolve('sandbox:proof-run',ctx).hash,prior.hash);
 owner.db.prepare("UPDATE owner_sandbox_evidence SET content='tampered' WHERE run_id='proof-run'").run();assert.throws(()=>resolve('sandbox:proof-run',ctx),/摘要不匹配/u);
});

test('宿主真实原文解析直接参与启用预检，原文修改后旧许可失效',t=>{
 let resolver;const f=setup(t,{onDisk:true,resolveEvidence:(...args)=>resolver(...args)}),owner=attachOwner(f),idea=owner.addIdeaItem({projectId:'a',title:'整理来源',rawText:'人工资料：读取先核对幂等性，写入必须另外确认。'});
 const source=readIdeaExtractionSource({ownerStore:owner,projectId:'a',ideaId:idea.id}),refs=source.evidence.map(row=>row.ref);
 for(const id of [f.first.id,f.second.id]){const row=f.personal.get(id);f.personal.update(id,{...row,evidenceRefs:refs},{expectedRevision:row.revision});}
 const material=f.snapshot(),run=f.dreaming.enqueue({material,model:'fixture-local/check',contextKey:'a:host-proof'}),claim=f.dreaming.claim(run.id);f.dreaming.beginPrompt(run.id,claim.token);
 const done=f.dreaming.complete(run.id,claim.token,dreamingReply(material,{evidenceRefs:refs}));let card=f.dreaming.candidate(done.candidateIds[0]);card=f.dreaming.decide({id:card.id,decision:'accepted',expectedHash:card.expectedHash,expectedRevision:0});
 resolver=createMemoryEvidenceResolver({ownerStore:owner});const plan=f.versions.prepare({projectId:'a',candidateId:card.id});assert.equal(plan.ready,true);assert.ok(plan.proofs.every(row=>row.kind==='idea'&&!row.independentExecution));
 owner.updateIdeaItem(idea.id,{rawText:'修改后的人工资料'});
 assert.throws(()=>f.versions.activate({projectId:'a',candidateId:card.id,expectedHash:plan.previewHash,attestation:reviewed}),/检查已变化/u);assert.equal(f.versions.head('a').revision,0);
});
test('跨项目指南通过宿主审计重核对，不把知识上自带的执行标签当成实际运行',t=>{
 let resolver;const f=setup(t,{onDisk:true,kind:'cross_project_guide',refKind:'execution',resolveEvidence:(...args)=>resolver(...args)}),owner=attachOwner(f),baseSha='a'.repeat(40);
 resolver=createMemoryEvidenceResolver({ownerStore:owner});assert.equal(f.prepare().ready,false);
 for(const id of ['a','b']){
  const task=owner.createTask({projectId:id,title:'合成运行审计，不代表真实质量验收'});
  insertJob(owner,{id:`job-${id}`,projectId:id,taskId:task.id,title:'隔离夹具',baseSha});insertWorkspace(owner,{id:`ws-${id}`,projectId:id,jobId:`job-${id}`,baseSha,root:f.root});
  insertPatch(owner,{id:`patch-${id}`,projectId:id,jobId:`job-${id}`,taskId:task.id,workspaceId:`ws-${id}`,baseSha,filePath:'src/retry.js',content:'fixture'});
  insertRun(owner,{id:`run-${id}`,projectId:id,jobId:`job-${id}`,workspaceId:`ws-${id}`,patchId:`patch-${id}`,baseSha,testStatus:'pass',root:f.root});
 }
 assert.equal(f.prepare().ready,false,'fixture 提供商不属于独立实际运行');
 owner.db.prepare("UPDATE owner_sandbox_runs SET provider='docker',started_at=created_at").run();
 const plan=f.prepare();assert.equal(plan.ready,true);assert.equal(new Set(plan.proofs.map(row=>row.projectId)).size,2);
 const before=f.versions.head('b');f.activate(plan);assert.deepEqual(f.versions.head('b'),before);assert.equal(f.versions.head('a').revision,1);
});

test('被替代正式知识背后的旧经验不能在召回中重新冒出，回退仍保留历史',t=>{
 const f=setup(t,{onDisk:true,sourceLessons:true}),owner=attachOwner(f),lessons=f.personal.listLessons();assert.ok(lessons.length>0);
 const originals=f.card.material.sources;assert.ok(originals.every(row=>row.sourceRef.startsWith('knowledge-loop:lesson:')));
 f.activate();const active=recallAll(f,owner);assert.equal(active.items.some(row=>row.kind==='lesson'&&lessons.some(old=>old.id===row.id)),false);
 assert.equal(readActiveMemory({personalStore:f.personal,projectIds:['a']}).records.some(({kind})=>kind==='lesson'),false);
 f.rollback();const restored=recallAll(f,owner);assert.ok(restored.items.some(row=>row.id===f.first.id));assert.equal(f.personal.listLessons().length,lessons.length);
});

test('启用创建正文后进程硬退出，重开 SQLite 保留旧活跃版本且可重新启用',{timeout:20000},async t=>{
 const f=setup(t,{onDisk:true}),plan=f.prepare(),child=raceWorker(t,f.filename,{operation:'activate',crashAt:'after-derived',projectId:'a',candidateId:f.card.id,expectedHash:plan.previewHash,attestation:reviewed});
 await child.ready;child.child.send('start');await assert.rejects(()=>child.done,/提前退出 74/u);await child.closed;
 const reopened=new PersonalKnowledgeStore(f.filename);f.cleanups.push(()=>reopened.close());const versions=new MemoryVersions({personalStore:reopened,projectExists:id=>['a','b'].includes(id)});
 assert.equal(versions.head('a').revision,0);assert.equal(reopened.list().length,4);assert.equal(versions.history('a').length,0);
 assert.equal(reopened.db.prepare('SELECT COUNT(*) n FROM knowledge_memory_generated').get().n,0);assert.equal(f.activate(plan).headRevision,1);
});

test('读取 Interface 在查询正文前拒绝其它项目版本，不让桌面补写 SQL 防护',t=>{
 const f=setup(t);f.activate();const head=f.versions.head('a'),original=f.personal.db.prepare.bind(f.personal.db);let contentReads=0;
 f.personal.db.prepare=sql=>{if(/SELECT \* FROM knowledge_memory_versions/u.test(sql))contentReads++;return original(sql);};
 assert.throws(()=>f.versions.inspect({projectId:'b',versionId:head.versionId}),/未读取正文/u);assert.equal(contentReads,0);
 assert.equal(f.versions.inspect({projectId:'a',versionId:head.versionId}).records.length,1);
});
test('固定修订读取失败返回明确警告，不用最新知识代替也不保留部分原文',t=>{
 const f=setup(t);f.activate();const derived=f.versions.inspect({projectId:'a'}).records[0];
 f.personal.update(derived.id,{...derived,content:'工作台新版，不能替代固定修订'},{expectedRevision:derived.revision});
 assert.notEqual(f.versions.inspect({projectId:'a'}).records[0].content,'工作台新版，不能替代固定修订');
 f.personal.db.prepare('UPDATE personal_revisions SET payload_hash=? WHERE unit_id=? AND revision=?').run('bad',derived.id,derived.revision);
 const view=f.versions.inspect({projectId:'a'});assert.match(view.warning,/摘要不匹配/u);assert.deepEqual(view.records,[]);
});
test('回退 Module 自身校验预览身份，缺失或伪造摘要不能绕过桌面表单',t=>{
 const f=setup(t);f.activate();const head=f.versions.head('a');
 for(const expectedHash of [undefined,'f'.repeat(64)])assert.throws(()=>f.versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash,reason:'不得跳过预览'}),/预览身份无效/u);
 assert.equal(f.versions.head('a').revision,1);const plan=f.versions.prepareRollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision});
 assert.ok(plan.records.some(row=>row.id===f.first.id));assert.equal(f.versions.rollback({projectId:'a',expectedVersionId:head.versionId,expectedHeadRevision:head.revision,expectedHash:plan.expectedHash,reason:'已核对固定原文'}).operation,'rollback');
});
