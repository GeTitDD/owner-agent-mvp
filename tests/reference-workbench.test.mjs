// 定位工作台沿用已落库的会话引用，不拿卡片自报身份替代核对；测试不启动模型或读取真实知识。
import test from 'node:test';import assert from 'node:assert/strict';
import {PersonalKnowledgeStore} from '../src/personal-store.mjs';
import {memoryReferenceVersion} from '../src/knowledge/reference-version.mjs';
import {referenceWorkbenchTarget} from '../src/knowledge/reference-workbench.mjs';
import {referenceKnowledgeSelectionReply} from '../src/knowledge/reference-feedback-view.mjs';
import {canonical,sha256} from '../src/utils.mjs';
const fixture=t=>{
 const personal=new PersonalKnowledgeStore(':memory:');t.after(()=>personal.close());
 const unit=personal.create({title:'来源中的知识',content:'旧修订正文',kind:'claim',layer:'project',scope:'project',projectId:'a',domains:[],tags:[],evidenceRefs:[],verificationStatus:'unverified'});
 const hash=memoryReferenceVersion({row:unit,kind:'knowledge'}).referenceHash;
 personal.recordChatReferences({turnId:'turn-a',sessionId:'session-a',projectId:'a',contextHash:'c'.repeat(64),items:[{kind:'knowledge',id:unit.id,revision:1,referenceHash:hash}]});
 return{personal,unit,identity:{turnId:'turn-a',sessionId:'session-a',projectId:'a',kind:'knowledge',id:unit.id,revision:1,referenceHash:hash}};
};
test('已提供的旧引用定位当前可编辑知识，保留引用修订与实际当前修订',t=>{
 const f=fixture(t),before=f.personal.revisions(f.unit.id);
 f.personal.update(f.unit.id,{...f.unit,content:'当前修订正文'},{expectedRevision:1});
 const all=f.personal.syncRecords(),target=referenceWorkbenchTarget({personalStore:f.personal,identity:f.identity});
 assert.deepEqual(target,{id:f.unit.id,revision:1,currentRevision:2});assert.deepEqual(f.personal.syncRecords(),all);
 assert.deepEqual(f.personal.revisions(f.unit.id).find(row=>row.revision===1),before[0]);
 assert.equal(f.personal.db.prepare('SELECT COUNT(*) n FROM knowledge_reference_feedback').get().n,0);
});
test('伪造会话、项目、引用轮次、版本或摘要，在读知识正文前拒绝',t=>{
 const f=fixture(t),prepare=f.personal.db.prepare.bind(f.personal.db);
 const metadataOnly={db:{exec:sql=>f.personal.db.exec(sql),prepare:sql=>{assert.doesNotMatch(sql,/FROM personal_(?:units|revisions)/u,'来源身份核对失败前不得读知识');return prepare(sql);}}};
 for(const change of [{sessionId:'other'},{projectId:'b'},{turnId:'other'},{revision:2},{id:'other'},{referenceHash:'e'.repeat(64)}])assert.throws(()=>referenceWorkbenchTarget({personalStore:metadataOnly,identity:{...f.identity,...change}}),/已提供引用/u);
 assert.equal(f.personal.get(f.unit.id).revision,1);
});
test('归档、缺少旧修订或原始修订摘要损坏时不打开其它条目',t=>{
 for(const mode of ['archived','missing','corrupt']){
  const f=fixture(t);
  if(mode==='archived')f.personal.archiveSyncRecord({kind:'knowledge',id:f.unit.id,expectedStateHash:sha256(canonical(f.unit))});
  else if(mode==='missing')f.personal.db.prepare('DELETE FROM personal_revisions WHERE unit_id=? AND revision=1').run(f.unit.id);
  else f.personal.db.prepare('UPDATE personal_revisions SET payload=? WHERE unit_id=? AND revision=1').run('{"content":"损坏"}',f.unit.id);
  assert.throws(()=>referenceWorkbenchTarget({personalStore:f.personal,identity:f.identity}),/归档|修订缺失|摘要不匹配/u);
 }
});
test('未保存完整摘要的旧引用不冒充已核对的定位',t=>{
 const f=fixture(t);f.personal.recordChatReferences({turnId:'legacy',sessionId:'session-a',projectId:'a',contextHash:'d'.repeat(64),items:[{kind:'knowledge',id:f.unit.id,revision:1,referenceHash:null}]});
 assert.throws(()=>referenceWorkbenchTarget({personalStore:f.personal,identity:{...f.identity,turnId:'legacy',referenceHash:null}}),/缺少完整版本摘要/u);
});
test('经验引用不能作为知识编辑目标',t=>{
 const f=fixture(t);f.personal.recordChatReferences({turnId:'lesson',sessionId:'session-a',projectId:'a',contextHash:'f'.repeat(64),items:[{kind:'lesson',id:'lesson-a',revision:null,referenceHash:'b'.repeat(64)}]});
 assert.throws(()=>referenceWorkbenchTarget({personalStore:f.personal,identity:{...f.identity,turnId:'lesson',id:'lesson-a',kind:'lesson',revision:null,referenceHash:'b'.repeat(64)}}),/经验草稿/u);
});
test('多引用选择保留当轮身份，过滤经验且不把选择当作反馈或内容确认',()=>{
 const identities=[{kind:'knowledge',id:'one',revision:1},{kind:'lesson',id:'lesson',revision:null},{kind:'knowledge',id:'two',revision:3}];
 const reply=referenceKnowledgeSelectionReply({views:identities.map(reference=>({reference})),titles:new Map([['knowledge:one','同名条目']])});
 assert.equal(reply.blocks.length,2);assert.equal(reply.blocks[0].title,'同名条目');assert.equal(reply.blocks[0].feedbackIdentity,identities[0]);assert.equal(reply.blocks[1].feedbackIdentity,identities[2]);
 assert.deepEqual(reply.blocks[0].actions,[{id:'open-knowledge-workbench',label:'打开这条知识'}]);assert.match(reply.text,/打开不保存/u);
});
