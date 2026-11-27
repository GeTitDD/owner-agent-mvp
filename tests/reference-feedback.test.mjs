// 人工反馈绑定提供回执；本机真实 SQLite 验证原知识不变、历史追加与旧表单拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { ReferenceFeedbackStore } from '../src/knowledge/reference-feedback.mjs';

const identity = { turnId: 'turn-one', sessionId: 'session-one', projectId: 'a', kind: 'lesson', id: 'lesson-one', revision: null, referenceHash: 'a'.repeat(64) };
const seed = (store, ref = identity) => store.recordChatReferences({ turnId: ref.turnId, sessionId: ref.sessionId, projectId: ref.projectId,
  contextHash: 'b'.repeat(64), items: [{ kind: ref.kind, id: ref.id, revision: ref.revision, referenceHash: ref.referenceHash, payloadHash: 'c'.repeat(64) }] });
const fixture = t => { const personal = new PersonalKnowledgeStore(':memory:'); t.after(() => personal.close()); seed(personal); return { personal, feedback: new ReferenceFeedbackStore({ personalStore: personal }) }; };
const adopted = { adoption: 'adopted', task: '按引用版本核对并发重试', observedBenefit: 'unknown' };

test('预览默认未反馈、采用未知、收益未知，不写入任何决定', t => {
  const { personal, feedback } = fixture(t); const view = feedback.prepare(identity);
  assert.equal(view.feedback, null); assert.equal(view.expectedRevision, 0); assert.deepEqual(view.history, []);
  assert.equal(personal.listChatReferences({ kind: 'lesson' }).length, 1); assert.deepEqual(personal.listUsages(), []); assert.deepEqual(personal.listFeedback(), []);
});
test('明确采用仅记录人工决定，不产生任务 Usage、收益或知识升级', t => {
  const { personal, feedback } = fixture(t); const saved = feedback.save({ ...identity, expectedRevision: 0, values: adopted });
  assert.equal(saved.feedback.adoption, 'adopted'); assert.equal(saved.feedback.observedBenefit, 'unknown'); assert.equal(saved.feedback.source, 'human-observation');
  assert.equal(saved.reference.referenceHash, identity.referenceHash); assert.equal(saved.feedback.revision, 1);
  assert.deepEqual(personal.listUsages(), []); assert.deepEqual(personal.listFeedback(), []); assert.deepEqual(personal.proposals(), []);
});
test('未采用与未决定均保持收益未知，不自动作负面判断', t => {
  const { feedback } = fixture(t);
  for (const [index, adoption] of ['not_adopted', 'unknown'].entries()) {
    const saved = feedback.save({ ...identity, expectedRevision: index, values: { adoption } });
    assert.equal(saved.feedback.observedBenefit, 'unknown');
  }
  assert.equal(feedback.prepare(identity).history.length, 2);
});
test('收益必须已明确采用并有理由和依据，采用须说明实际任务', t => {
  const { feedback } = fixture(t);
  for (const values of [{ adoption: 'adopted' }, { ...adopted, observedBenefit: 'positive' }, { ...adopted, observedBenefit: 'negative', rationale: '失败了' },
    { adoption: 'not_adopted', observedBenefit: 'negative', rationale: '未使用', evidenceRefs: ['run:one'] }]) {
    assert.throws(() => feedback.save({ ...identity, expectedRevision: 0, values }), /任务说明|理由|依据|必须保持未知/u);
  }
  assert.equal(feedback.prepare(identity).expectedRevision, 0);
});
test('正面与负面观察分别追加，人工依据不会冒充独立执行证据', t => {
  const { feedback, personal } = fixture(t);
  for (const [index, observedBenefit] of ['positive', 'negative'].entries()) {
    const saved = feedback.save({ ...identity, expectedRevision: index, values: { ...adopted, observedBenefit, rationale: '对照本次人工记录核对', evidenceRefs: ['note:comparison', 'note:comparison'] } });
    assert.equal(saved.feedback.observedBenefit, observedBenefit); assert.deepEqual(saved.feedback.evidenceRefs, ['note:comparison']);
  }
  const view = feedback.prepare(identity); assert.equal(view.history.length, 2); assert.equal(view.history[1].observedBenefit, 'positive');
  assert.deepEqual(personal.listFeedback(), []); assert.deepEqual(personal.proposals(), []);
});
test('重复保存同一决定只返回已有记录，不因重试制造采用次数', t => {
  const { feedback } = fixture(t); const input = { ...identity, expectedRevision: 0, values: adopted };
  const first = feedback.save(input), repeated = feedback.save(input);
  assert.equal(repeated.duplicate, true); assert.equal(repeated.feedback.feedbackHash, first.feedback.feedbackHash); assert.equal(feedback.prepare(identity).history.length, 1);
});
test('伪造会话、项目、条目、版本或引用摘要均拒绝且不留下反馈', t => {
  const { feedback } = fixture(t);
  for (const changes of [{ sessionId: 'other' }, { projectId: 'b' }, { id: 'other' }, { referenceHash: 'd'.repeat(64) }, { referenceHash: null }, { turnId: 'other' }, { kind: 'knowledge', revision: 2 }]) {
    assert.throws(() => feedback.save({ ...identity, ...changes, expectedRevision: 0, values: adopted }), /已提供引用/u);
  }
  assert.equal(feedback.prepare(identity).history.length, 0);
});
test('写入失败完整回滚，恢复后可重试且不重复保存', t => {
  const { personal, feedback } = fixture(t);
  personal.db.exec("CREATE TRIGGER fail_feedback BEFORE INSERT ON knowledge_reference_feedback BEGIN SELECT RAISE(ABORT,'fixture storage failure'); END");
  assert.throws(() => feedback.save({ ...identity, expectedRevision: 0, values: adopted }), /fixture storage failure/u);
  assert.equal(feedback.prepare(identity).history.length, 0); personal.db.exec('DROP TRIGGER fail_feedback');
  assert.equal(feedback.save({ ...identity, expectedRevision: 0, values: adopted }).feedback.revision, 1);
});
test('旧引用缺少摘要仍保持未知，不读取当前经验或反填历史', t => {
  const { personal, feedback } = fixture(t); const legacy = { ...identity, turnId: 'legacy', referenceHash: null }; seed(personal, legacy);
  const saved = feedback.save({ ...legacy, expectedRevision: 0, values: adopted }); assert.equal(saved.reference.referenceHash, null);
  assert.equal(feedback.prepare(legacy).reference.referenceHash, null);
});
test('两个连接中旧反馈表单不能覆盖另一处更正，关闭重启保留完整历史', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-reference-feedback-')), file = path.join(root, 'knowledge.sqlite');
  let a = new PersonalKnowledgeStore(file), b = new PersonalKnowledgeStore(file);
  try {
    seed(a); let first = new ReferenceFeedbackStore({ personalStore: a }), second = new ReferenceFeedbackStore({ personalStore: b });
    const opened = second.prepare(identity); first.save({ ...identity, expectedRevision: 0, values: adopted });
    assert.throws(() => second.save({ ...identity, expectedRevision: opened.expectedRevision, values: { adoption: 'not_adopted' } }), /另一处更新/u);
    second.save({ ...identity, expectedRevision: 1, values: { adoption: 'not_adopted', rationale: '本次范围不符' } });
    a.close(); b.close(); a = new PersonalKnowledgeStore(file); b = new PersonalKnowledgeStore(file);
    const view = new ReferenceFeedbackStore({ personalStore: a }).prepare(identity);
    assert.equal(view.history.length, 2); assert.equal(view.feedback.adoption, 'not_adopted'); assert.equal(view.history[1].adoption, 'adopted');
  } finally { a.close(); b.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('当轮选择清单严格按会话与项目过滤，不读取当前知识补造原文', t => {
  const { feedback } = fixture(t);
  assert.equal(feedback.listTurn({ turnId: identity.turnId, sessionId: identity.sessionId, projectId: identity.projectId }).length, 1);
  assert.deepEqual(feedback.listTurn({ turnId: identity.turnId, sessionId: 'other', projectId: 'a' }), []);
  assert.deepEqual(feedback.listTurn({ turnId: identity.turnId, sessionId: identity.sessionId, projectId: 'b' }), []);
});

import { feedbackSelectionReply, referenceFeedbackForm, referenceFeedbackReceipt } from '../src/knowledge/reference-feedback-view.mjs';
test('选择卡与表单使用当轮版本，默认未知，人工回执不宣告已验证', t => {
  const { feedback } = fixture(t), view = feedback.prepare(identity);
  const selection = feedbackSelectionReply({ views: [view], titles: new Map([['lesson:lesson-one', '历史标题']]) });
  assert.equal(selection.blocks[0].title, '历史标题'); assert.equal(selection.blocks[0].feedbackIdentity.referenceHash, identity.referenceHash);
  const form = referenceFeedbackForm(view, { task: '原问题' });
  assert.equal(form.expectedFeedbackRevision, 0); assert.equal(form.editValues.adoption, 'unknown'); assert.equal(form.editValues.observedBenefit, 'unknown');
  const result = feedback.save({ ...identity, expectedRevision: 0, values: adopted });
  const receipt = referenceFeedbackReceipt(result);
  assert.match(receipt.rows.find(row => row[0] === '性质')[1], /人工反馈.*不等于独立验证/u);
  assert.equal(receipt.rows.find(row => row[0] === '收益')[1], '未知');
});

import { OwnerStore } from '../src/owner-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { createRequire } from 'node:module';
const blocks = createRequire(import.meta.url)('../desktop/shell-blocks.cjs');
test('反馈卡片归一化保留身份与反馈修订，草稿字段按卡片类型隔离', t => {
  const { feedback } = fixture(t), form = referenceFeedbackForm(feedback.prepare(identity));
  const model = blocks.normalizeBlock(form);
  assert.equal(model.kind, 'feedback'); assert.equal(model.editKind, 'feedback'); assert.equal(model.expectedFeedbackRevision, 0);
  assert.equal(model.feedbackIdentity.referenceHash, identity.referenceHash);
  const owner = new OwnerStore(':memory:');
  try {
    const chats = new ChatSessionStore({ db: owner.db }), session = chats.createSession({});
    const key = `feedback:${form.proposalId}:${form.expectedHash}`;
    chats.reviewDraft({ id: session.id, key, values: { ...adopted, rationale: '用户暂存的说明', evidenceRefs: 'note:one\nnote:two' } });
    assert.equal(chats.reviewDraft({ id: session.id, key }).values.adoption, 'adopted');
    assert.throws(() => chats.reviewDraft({ id: session.id, key, values: { scope: 'domain' } }), /草稿字段/u);
    assert.throws(() => chats.reviewDraft({ id: session.id, key: `candidate:existing:${'a'.repeat(64)}`, values: { adoption: 'adopted' } }), /草稿字段/u);
  } finally { owner.close(); }
});
test('长会话中的原引用入口按会话与轮次精确找到，不借当前资料补造', () => {
  const owner = new OwnerStore(':memory:');
  try {
    const chats = new ChatSessionStore({ db: owner.db }), a = chats.createSession({}), b = chats.createSession({});
    chats.appendMessage({ sessionId: a.id, role: 'assistant', text: '历史回答', blocks: [{ type: 'kv', title: '引用计量', rows: [], referenceTurnId: 'old-reference-turn', referenceItems: [{ kind: 'lesson', id: 'old', title: '历史标题' }] }] });
    for (let i = 0; i < 90; i++) chats.appendMessage({ sessionId: a.id, role: 'assistant', text: '后续消息 ' + i });
    const source = chats.referenceSource({ id: a.id, turnId: 'old-reference-turn' });
    assert.equal(source.block.referenceItems[0].title, '历史标题');
    assert.equal(chats.referenceSource({ id: b.id, turnId: 'old-reference-turn' }), null);
  } finally { owner.close(); }
});
