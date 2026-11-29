// 真实 SQLite 与提炼器，模型输出用固定对象；不把管道验收计为语义质量验收。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { LessonDistiller } from '../src/knowledge-loop/lesson.mjs';
import { createLessonExtractor, extractionProvenanceOf } from '../src/knowledge-loop/distill-extractor.mjs';

const draft = ref => ({ phenomenon: '重试边界需要核对', mechanism: '', countermeasure: '修改后复跑边界断言',
  applicability: ['有界重试逻辑变更'], exceptions: ['非幂等操作需额外确认'], evidenceRefs: [ref], facts: [], inferences: [], unknowns: ['机制未独立证明'] });
const record = (projectId, id = 'record:shared') => ({ id, projectId, status: 'failed', testStatus: 'fail', taskTitle: '核对边界', changedFiles: [], evidenceRefs: [] });
const fixture = t => {
  const personal = new PersonalKnowledgeStore(':memory:'); t.after(() => personal.close());
  const records = { a: [record('a')], b: [record('b')] };
  const owner = { getProject: id => ({ id }), getSandboxRun: () => null };
  const state = { calls: 0 };
  const factory = { create: async () => { state.calls++; let input; return { activeTools: () => [], model: 'fixture/check',
    prompt: async prompt => { input = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"record":'))); },
    getLastText: () => JSON.stringify(draft(input.record.id)), abort() {}, dispose() {} }; } };
  const extractor = createLessonExtractor({ cwd: '/fixture', model: 'fixture/check', factory }); t.after(() => extractor.dispose());
  const distiller = new LessonDistiller({ ownerStore: owner, personalStore: personal, extractor: input => extractor.extract(input),
    listRecords: ({ projectId }) => ({ records: structuredClone(records[projectId] ?? []), truncated: false }), logger: { warn() {} } });
  return { personal, records, owner, state, extractor, distiller };
};

test('实际提炼保留适用条件、例外与宿主收据；重复命令不增加请求或入库', async t => {
  const f = fixture(t); const first = await f.distiller.distill({ projectId: 'a' });
  assert.equal(first.lessons.length, 1); assert.equal(first.extractions.length, 1);
  const stored = f.personal.getLesson(first.lessons[0].id);
  assert.deepEqual(stored.applicability, ['有界重试逻辑变更']); assert.deepEqual(stored.exceptions, ['非幂等操作需额外确认']);
  assert.equal(stored.mechanism, ''); assert.equal(stored.extractions[0].skill.id, 'pstack:principle-prove-it-works');
  assert.equal(stored.extractor, 'fixture/check', '模型来源取实际会话，不沿用初始化时的空配置');
  assert.equal(stored.extractions[0].inputHash, first.extractions[0].inputHash);
  assert.equal((await f.distiller.distill({ projectId: 'a' })).attempted, 0); assert.equal(f.state.calls, 1);
  assert.equal(f.personal.list().length, 0, '草稿不自动成为知识');
});

test('两个项目即使来源短名和现象相同，也分别提炼、保存与消耗队列', async t => {
  const f = fixture(t); const a = await f.distiller.distill({ projectId: 'a' });
  assert.equal(f.distiller.queue({ projectId: 'b' }).total, 1);
  const b = await f.distiller.distill({ projectId: 'b' });
  assert.notEqual(a.lessons[0].id, b.lessons[0].id); assert.equal(f.personal.listLessons().length, 2);
  assert.equal(a.lessons[0].scope.projectId, 'a'); assert.equal(b.lessons[0].scope.projectId, 'b');
  assert.equal(b.lessons[0].extractions[0].projectId, 'b');
});

test('其它项目的引用在采集时拒绝，连证据正文也不读取', async t => {
  const f = fixture(t); let reads = 0;
  f.owner.getSandboxRun = () => ({ id: 'foreign', project_id: 'b', status: 'failed' });
  f.owner.getSandboxEvidence = () => { reads++; return { content: 'PRIVATE-FOREIGN' }; };
  f.records.a[0].evidenceRefs = ['sandbox:foreign', 'evidence:foreign:stdout'];
  const result = await f.distiller.distill({ projectId: 'a', extractor: ({ evidence }) => {
    assert.equal(evidence.length, 1); assert.doesNotMatch(JSON.stringify(evidence), /PRIVATE-FOREIGN/u); return draft('evidence:foreign:stdout');
  } });
  assert.equal(result.failed[0].code, 'invalid-evidence'); assert.equal(reads, 0); assert.equal(f.personal.listLessons().length, 0);
});

test('来源在模型运行期间改变时拒绝旧结果，随后可以重新提炼', async t => {
  const f = fixture(t);
  const old = await f.distiller.distill({ projectId: 'a', extractor: async ({ record }) => { f.records.a[0].testStatus = 'pass'; return draft(record.id); } });
  assert.equal(old.failed[0].code, 'source-changed'); assert.equal(old.pending.length, 1); assert.equal(f.personal.listLessons().length, 0);
  const fresh = await f.distiller.distill({ projectId: 'a' }); assert.equal(fresh.lessons.length, 1);
});

test('只改变日志截断区之外的原文，也会触发来源版本变化', async t => {
  const f = fixture(t); let tail = '原始尾部';
  f.records.a[0].evidenceRefs = ['sandbox:owned'];
  f.owner.getSandboxRun = () => ({ id: 'owned', project_id: 'a', status: 'failed' });
  f.owner.getSandboxEvidence = () => ({ content: 'a'.repeat(2000) + tail });
  const result = await f.distiller.distill({ projectId: 'a', extractor: ({ record }) => { tail = '修改尾部'; return draft(record.id); } });
  assert.equal(result.failed[0].code, 'source-changed'); assert.equal(f.personal.listLessons().length, 0);
});

test('同一记录的并行旧结果不再写入，后完成者报告已由另一轮处理', async t => {
  const f = fixture(t); const resolvers = [];
  const extractor = ({ record }) => new Promise(resolve => resolvers.push(() => resolve(draft(record.id))));
  const first = f.distiller.distill({ projectId: 'a', extractor }); const second = f.distiller.distill({ projectId: 'a', extractor });
  resolvers[1](); const done = await second; resolvers[0](); const skipped = await first;
  assert.equal(done.lessons.length, 1); assert.equal(skipped.lessons.length, 0); assert.equal(skipped.skipped.length, 1);
  assert.equal(f.personal.listLessons().length, 1);
});

test('同项目同现象合并独立记录时，保留各自的方法收据且不能合并其它项目', async t => {
  const f = fixture(t); const first = (await f.distiller.distill({ projectId: 'a' })).lessons[0];
  f.records.a.push(record('a', 'record:second'));
  const second = (await f.distiller.distill({ projectId: 'a' })).lessons[0];
  assert.equal(first.id, second.id); assert.equal(second.extractions.length, 2);
  assert.deepEqual(second.extractions[0], first.extractions[0]);
  f.personal.appendLessonEvidence(first.id, { ...second, sourceRecordId: 'record:second' }, []);
  assert.equal(f.personal.getLesson(first.id).extractions.length, 2);
  assert.throws(() => f.personal.appendLessonEvidence(first.id, { ...second, projectId: 'b' }, []), /其它项目/u);
});

test('扩大范围或自报方法来源均不获得宿主权威', async t => {
  const f = fixture(t);
  const rejected = await f.distiller.distill({ projectId: 'a', extractor: ({ record }) => ({ ...draft(record.id), scope: { layer: 'domain' } }) });
  assert.equal(rejected.failed[0].code, 'invalid-scope');
  const accepted = await f.distiller.distill({ projectId: 'a', extractor: ({ record }) => ({ ...draft(record.id), extractions: [{ skill: { id: 'FORGED' } }] }) });
  assert.equal(accepted.lessons[0].extractions, undefined);
  const source = await f.extractor.extract({ record: record('a'), evidence: [{ ref: 'record:shared', excerpt: '摘要' }] });
  assert.ok(extractionProvenanceOf(source));
  const other = await f.distiller.distill({ projectId: 'b', extractor: () => source });
  assert.equal(other.failed[0].code, 'invalid-provenance');
});

test('停止后不会写入迟到结果，也不会开始后续记录', async t => {
  const f = fixture(t); f.records.a.push(record('a', 'record:second')); const controller = new AbortController(); let calls = 0;
  const result = await f.distiller.distill({ projectId: 'a', signal: controller.signal, extractor: ({ record }) => { calls++; controller.abort(); return draft(record.id); } });
  assert.equal(result.canceled, true); assert.equal(calls, 1); assert.equal(result.pending.length, 2); assert.equal(f.personal.listLessons().length, 0);
});

test('在另一个 SQLite 连接已追加后才获取锁，旧调用也保留新增收据', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-extraction-cas-'));
  const f = fixture(t); const seed = (await f.distiller.distill({ projectId: 'a' })).lessons[0];
  const file = path.join(root, 'knowledge.sqlite'); const a = new PersonalKnowledgeStore(file); const b = new PersonalKnowledgeStore(file);
  t.after(() => { a.close(); b.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }); const initial = a.addLesson(seed, { evidence: seed.evidence });
  const firstReceipt = seed.extractions[0];
  const extra = id => ({ ...seed, sourceRecordId: id, extractions: [{ ...firstReceipt, sourceRecordId: id, inputHash: (id === 'record:b' ? 'b' : 'c').repeat(64) }] });
  const exec = a.db.exec.bind(a.db); let injected = false;
  a.db.exec = sql => { if (sql === 'BEGIN IMMEDIATE' && !injected) { injected = true; b.appendLessonEvidence(initial.id, extra('record:b'), []); } return exec(sql); };
  a.appendLessonEvidence(initial.id, extra('record:c'), []);
  assert.equal(a.getLesson(initial.id).extractions.length, 3); assert.ok(injected);
});
