// 人工资料经过真实存储、宿主预览及提炼器；模型为固定本机会话，不调用真实服务。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { OwnerStore } from '../src/owner-store.mjs';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { LessonDistiller } from '../src/knowledge-loop/lesson.mjs';
import { createLessonExtractor, distillMaterial } from '../src/knowledge-loop/distill-extractor.mjs';
import { IdeaExtractionPreviews, readIdeaExtractionSource, openIdeaExtractionSource } from '../src/knowledge-loop/idea-extraction.mjs';
const require = createRequire(import.meta.url);
const compose = require('../desktop/shell-compose.cjs'), blocks = require('../desktop/shell-blocks.cjs');
const MODEL = 'fixture/check';
const draft = ref => ({ phenomenon: '重试前应核对副作用', mechanism: '', countermeasure: '先核对幂等性，再决定是否重试',
  applicability: ['可重复的读取'], exceptions: ['非幂等写入'], facts: [], inferences: ['原文记载请求出现重复'], unknowns: ['尚未独立核对运行结果'], evidenceRefs: [ref] });
function fixture(t, rawText = '实际研发记录：请求失败后重试，发现重复写入。') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-idea-source-'));
  const owner = new OwnerStore(':memory:'), personal = new PersonalKnowledgeStore(':memory:');
  t.after(() => { owner.close(); personal.close(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const id of ['a', 'b']) { const dir = path.join(root, id); fs.mkdirSync(dir); owner.registerProject({ id, name: id, root: dir }); }
  const idea = owner.addIdeaItem({ title: '重试记录', rawText });
  let now = Date.now();
  const skill = { id: 'test', name: 'test', source: 'test', sourcePath: '/test', version: 'a'.repeat(64), policyVersion: 'b'.repeat(64), mode: 'explicit' };
  const service = new IdeaExtractionPreviews({ ownerStore: owner, now: () => now, skillInfo: () => ({ ...skill }) });
  const preview = (projectId = 'a') => service.preview({ projectId, ideaId: idea.id, model: MODEL });
  const prepare = (value, extra = {}) => service.prepare({ token: value.token, projectId: value.source.projectId, model: MODEL, confirmed: true, ...extra });
  const source = () => readIdeaExtractionSource({ ownerStore: owner, ideaId: idea.id, projectId: 'a' });
  const state = { calls: 0 };
  const extractor = createLessonExtractor({ model: MODEL, cwd: root, factory: { create: async () => {
    state.calls++; let material;
    return { model: MODEL, activeTools: () => [], prompt: async text => { material = JSON.parse(text.split('\n').find(row => row.startsWith('{"record":'))); },
      getLastText: () => JSON.stringify(draft(material.evidence[0].ref)), dispose() {} };
  } } }); t.after(() => extractor.dispose());
  const distiller = new LessonDistiller({ ownerStore: owner, personalStore: personal, logger: { warn() {} } });
  const distill = (picked = source(), override = {}) => distiller.distillRecord(picked.record, { extractor: input => extractor.extract(input),
    evidenceFor: current => current === picked.record ? picked.evidence : source().evidence, currentRecord: () => source().record, ...override });
  return { owner, personal, idea, state, service, skill, preview, prepare, source, distill, setNow: value => { now = value; } };
}

test('没有应用执行记录也能预览真实人工原文；精确限定八段节选，源摘要覆盖全文', t => {
  const f = fixture(t, '前'.repeat(2000) + '未发送的尾部'); const preview = f.preview();
  assert.equal(preview.source.globalIdea, true); assert.equal(preview.source.truncated, true);
  assert.equal(preview.material.evidence.length, 8); assert.equal(preview.source.sentCharacters, 1760);
  assert.ok(preview.material.evidence.every(row => row.excerpt.length <= 220));
  assert.equal(preview.material.record.sourceKind, 'manual-note'); assert.equal(preview.material.record.testStatus, 'unknown');
  assert.equal(f.state.calls, 0); assert.equal(f.personal.listLessons().length, 0);
  assert.deepEqual(distillMaterial(f.prepare(preview)), preview.material);
  const before = preview.source.sourceHash;
  f.owner.db.prepare('UPDATE owner_project_queue SET raw_text=raw_text||? WHERE id=?').run('尾部改变', f.idea.id);
  assert.notEqual(f.source().source.sourceHash, before);
});

test('技术依据只从实际发送前缀生成，不把未发送尾部或宿主派生字段外发', t => {
  const f = fixture(t, '说明 '.repeat(70) + 'if (view?.caseId !== expected.caseId) return; ' + '长'.repeat(2000) + 'hiddenId !== neverSentId');
  const source = f.source();
  assert.deepEqual(source.record.sourceRelations, ['view?.caseId !== expected.caseId']);
  const material = distillMaterial(source);
  assert.equal(material.record.sourceRelations, undefined);
  assert.ok(!JSON.stringify(material).includes('neverSentId'));
});

test('原文比较被抄错时不落半条经验，原始资料保留以便重新预览', async t => {
  const f = fixture(t, 'if (view.caseId !== expected.caseId) return;');
  const source = f.source();
  const bad = createLessonExtractor({ model: MODEL, cwd: process.cwd(), factory: { create: async () => ({
    model: MODEL, activeTools: () => [], prompt: async () => {}, dispose() {},
    getLastText: () => JSON.stringify({ ...draft(source.evidence[0].ref), countermeasure: '原文 otherView.caseId !== expected.caseId 时返回' })
  }) } }); t.after(() => bad.dispose());
  const result = await f.distill(source, { extractor: input => bad.extract(input) });
  assert.equal(result.ok, false); assert.match(result.reason, /技术比较.*原文/u);
  assert.equal(f.personal.listLessons().length, 0);
  assert.ok(f.owner.getIdeaItem(f.idea.id).rawText.includes('view.caseId'));
  assert.equal(f.preview().ok, true);
});

test('归属不符时先读头，不读取另一项目正文；全局也不能隐式选择项目', t => {
  const f = fixture(t); const foreign = f.owner.addIdeaItem({ projectId: 'b', title: '其它项目', rawText: 'PRIVATE-FOREIGN' });
  const original = f.owner.getIdeaItem.bind(f.owner); let reads = 0;
  f.owner.getIdeaItem = id => { reads++; return original(id); };
  assert.throws(() => f.service.preview({ projectId: 'a', ideaId: foreign.id, model: MODEL }), /另一项目/u);
  assert.equal(reads, 0);
  assert.throws(() => f.service.preview({ projectId: '', ideaId: f.idea.id, model: MODEL }), /Invalid project/u);
});

test('必须明确确认，凭据不能跨项目、过期、取消后使用或重放', t => {
  const f = fixture(t); const preview = f.preview();
  assert.throws(() => f.prepare(preview, { confirmed: false }), /明确确认/u);
  assert.throws(() => f.prepare(preview, { projectId: 'b' }), /项目/u);
  f.prepare(preview); assert.throws(() => f.prepare(preview), /已使用/u);
  const expired = f.preview(); f.setNow(Date.parse(expired.expiresAt)); assert.throws(() => f.prepare(expired), /过期/u);
  const canceled = f.preview(); assert.throws(() => f.service.cancel({ token: canceled.token, projectId: 'b' }), /切回/u);
  f.service.cancel({ token: canceled.token, projectId: 'a' }); assert.throws(() => f.prepare(canceled), /过期或已使用/u);
  assert.equal(f.state.calls, 0);
});

test('预览后来源尾部、模型、方法或调用规则变化均拒绝并消耗旧预览', t => {
  const f = fixture(t, '长'.repeat(3000));
  let p = f.preview(); f.owner.db.prepare('UPDATE owner_project_queue SET raw_text=raw_text||? WHERE id=?').run('X', f.idea.id);
  assert.throws(() => f.prepare(p), /已变化/u);
  p = f.preview(); assert.throws(() => f.prepare(p, { model: 'another/model' }), /已变化/u);
  p = f.preview(); f.skill.version = 'c'.repeat(64); assert.throws(() => f.prepare(p), /已变化/u);
  p = f.preview(); f.skill.policyVersion = 'd'.repeat(64); assert.throws(() => f.prepare(p), /已变化/u);
  assert.equal(f.state.calls, 0);
});

test('真实提炼器保存人工来源、适用例外和方法收据；引用不会变成执行复现', async t => {
  const f = fixture(t); const result = await f.distill(); assert.equal(result.ok, true, result.reason);
  const lesson = f.personal.getLesson(result.lesson.id);
  assert.equal(lesson.verificationStatus, 'inferred'); assert.equal(lesson.sourceRecord.kind, 'manual-note');
  assert.equal(lesson.sourceRecord.sourceId, f.idea.id); assert.equal(lesson.extractions.length, 1);
  assert.equal(lesson.supportProjects, 0); assert.equal(lesson.reproduced, false); assert.deepEqual(lesson.facts, []);
  assert.deepEqual(lesson.applicability, ['可重复的读取']); assert.equal(f.personal.list().length, 0);
  assert.equal((await f.distill()).already, true); assert.equal(f.state.calls, 1);
  const opened = openIdeaExtractionSource({ ownerStore: f.owner, personalStore: f.personal, projectId: 'a', lessonId: lesson.id });
  assert.equal(opened.matches, true); assert.equal(opened.original, f.idea.rawText);
});

test('人工资料不能声明独立事实、已知机制或遗漏未知；失败不写经验', async t => {
  const f = fixture(t);
  for (const change of [{ facts: ['测试已通过'] }, { mechanism: '已经证实的原因' }, { unknowns: [] }]) {
    const result = await f.distill(undefined, { extractor: ({ evidence }) => ({ ...draft(evidence[0].ref), ...change }) });
    assert.equal(result.code, 'manual-source-overclaim');
  }
  assert.equal(f.personal.listLessons().length, 0);
});

test('模型处理中来源变化或取消均不写入迟到结果', async t => {
  const f = fixture(t); const controller = new AbortController();
  const changed = await f.distill(undefined, { extractor: ({ evidence }) => {
    f.owner.db.prepare('UPDATE owner_project_queue SET raw_text=? WHERE id=?').run('后来的原文', f.idea.id); return draft(evidence[0].ref);
  } }); assert.equal(changed.code, 'source-changed');
  const canceled = await f.distill(undefined, { signal: controller.signal, extractor: ({ evidence }) => { controller.abort(); return draft(evidence[0].ref); } });
  assert.equal(canceled.code, 'canceled'); assert.equal(f.personal.listLessons().length, 0);
});

test('同原文新版本保留独立指针，合并经验后仍能核对各版本而不冒充旧原文', async t => {
  const f = fixture(t); const first = await f.distill(); const firstPointer = first.lesson.sourceRecordId;
  f.owner.db.prepare('UPDATE owner_project_queue SET raw_text=? WHERE id=?').run('新版本原文，需要额外核对', f.idea.id);
  const second = await f.distill(); assert.equal(first.lesson.id, second.lesson.id);
  assert.equal(second.lesson.extractions.length, 2);
  const args = { ownerStore: f.owner, personalStore: f.personal, projectId: 'a', lessonId: first.lesson.id };
  assert.equal(openIdeaExtractionSource({ ...args, sourceRecordId: firstPointer }).matches, false);
  assert.equal(openIdeaExtractionSource({ ...args, sourceRecordId: f.source().record.id }).matches, true);
  assert.throws(() => openIdeaExtractionSource({ ...args, sourceRecordId: 'idea:forged@' + 'a'.repeat(64) }), /版本指针/u);
  assert.throws(() => openIdeaExtractionSource({ ...args, projectId: 'b' }), /不属于/u);
});

test('来源被删或移到其它项目时不开放当前原文', async t => {
  const f = fixture(t); const saved = await f.distill();
  f.owner.db.prepare('UPDATE owner_project_queue SET project_id=? WHERE id=?').run('b', f.idea.id);
  const args = { ownerStore: f.owner, personalStore: f.personal, projectId: 'a', lessonId: saved.lesson.id };
  assert.throws(() => openIdeaExtractionSource(args), /另一项目/u);
  f.owner.db.prepare('DELETE FROM owner_project_queue WHERE id=?').run(f.idea.id);
  assert.throws(() => openIdeaExtractionSource(args), /已不存在/u);
});

test('预览卡保留凭据但不把动作当成已发送，节选、模型与截断边界可见', t => {
  const f = fixture(t, '长'.repeat(2200)); const p = f.preview();
  const reply = compose.materialPreviewReply(p), normalized = blocks.normalizeReply(reply);
  const card = normalized.blocks.find(row => row.materialToken);
  assert.equal(card.projectId, 'a'); assert.equal(card.ideaId, f.idea.id); assert.equal(card.materialToken, p.token);
  assert.deepEqual(card.actions.map(row => row.id), ['confirm-extraction', 'cancel-extraction']);
  assert.match(JSON.stringify(reply), /1760|fixture\/check|未发送/u); assert.match(reply.text, /尚未发送/u);
  assert.equal(f.state.calls, 0);
});
