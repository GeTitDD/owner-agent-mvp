// 两个真实进程共享隔离 SQLite；原子性、作用域和回执分别断言，不替代语义质量验收。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { normalizeLesson } from '../src/knowledge-loop/contracts.mjs';
import { LessonDistiller } from '../src/knowledge-loop/lesson.mjs';

const worker = (db, root, label, scenario, method) => {
  const child = fork(new URL('./fixtures/lesson-race-worker.mjs', import.meta.url), [db, root, label, scenario, method], { execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let readyResolve, readyReject, doneResolve, doneReject, stderr = '', settled = false;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const done = new Promise((resolve, reject) => { doneResolve = resolve; doneReject = reject; }); done.catch(() => {});
  const observed = new Map(), stageWaiters = new Map(); let stdout = '';
  const failStages = error => { for (const waiting of stageWaiters.values()) { clearTimeout(waiting.timer); waiting.reject(error); } stageWaiters.clear(); };
  const stage = name => {
    if (observed.has(name)) return Promise.resolve(observed.get(name));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { stageWaiters.delete(name); reject(Error('等待子进程进度超时：' + label + '/' + name)); }, 10000);
      stageWaiters.set(name, { resolve, reject, timer });
    });
  };
  // 同步管道消息不会像短时目录监听那样丢失一次创建通知；闸门和数据库锁断言保持不变。
  child.stdout.on('data', data => {
    stdout += data.toString(); let end;
    while ((end = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, end); stdout = stdout.slice(end + 1);
      if (!line.startsWith('RACE_STAGE ')) continue;
      const progress = JSON.parse(line.slice('RACE_STAGE '.length)); observed.set(progress.stage, progress);
      const waiting = stageWaiters.get(progress.stage);
      if (waiting) { clearTimeout(waiting.timer); stageWaiters.delete(progress.stage); waiting.resolve(progress); }
    }
  });
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-5000); });
  child.on('message', message => { if (message.ready) readyResolve(message); else { settled = true; doneResolve(message); } });
  child.on('error', error => { readyReject(error); doneReject(error); failStages(error); });
  const closed = new Promise(resolve => child.on('exit', code => { if (!settled) { const error = Error('测试进程提前退出 ' + code + ' ' + stderr); readyReject(error); doneReject(error); } failStages(Error('子进程已退出')); resolve(); }));
  return { child, ready, done, closed, label, stage };
};
const holdsWriteLock = file => {
  const probe = new DatabaseSync(file); probe.exec('PRAGMA busy_timeout=0');
  try { probe.exec('BEGIN IMMEDIATE'); probe.exec('ROLLBACK'); return false; }
  catch (error) { if (/locked|busy/iu.test(error.message)) return true; throw error; }
  finally { probe.close(); }
};
async function runRace(t, scenario = 'same-source', method = 'recordLessonOrDispute') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-lesson-first-write-'));
  const file = path.join(root, 'knowledge.sqlite'); new PersonalKnowledgeStore(file).close();
  const children = []; let read;
  t.after(async () => {
    for (const item of children) { fs.writeFileSync(path.join(root, item.label + '.release'), 'release'); if (item.child.exitCode === null) item.child.kill(); }
    await Promise.all(children.map(item => item.closed)); read?.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const a = worker(file, root, 'A', scenario, method); children.push(a); const readyA = await a.ready;
  const b = worker(file, root, 'B', scenario, method); children.push(b); const readyB = await b.ready;
  assert.notEqual(readyA.pid, readyB.pid, '必须为两个独立进程');
  a.child.send('start'); await a.stage('at-insert'); const locked = holdsWriteLock(file);
  b.child.send('start'); await b.stage('attempting');
  if (locked) {
    fs.writeFileSync(path.join(root, 'B.release'), 'release'); fs.writeFileSync(path.join(root, 'A.release'), 'release');
  } else {
    await b.stage('at-insert'); fs.writeFileSync(path.join(root, 'B.release'), 'release');
    const resultB = await b.done; assert.equal(resultB.ok, true, resultB.error); fs.writeFileSync(path.join(root, 'A.release'), 'release');
  }
  const [resultA, resultB] = await Promise.all([a.done, b.done]);
  assert.equal(resultA.ok, true, resultA.error); assert.equal(resultB.ok, true, resultB.error);
  read = new PersonalKnowledgeStore(file); const rows = read.listLessons({ limit: 1000 });
  t.diagnostic(JSON.stringify({ scenario, method, pidA: readyA.pid, pidB: readyB.pid, lockedBeforeFirstInsert: locked, storedRows: rows.length }));
  // addLesson 的闸门在方法入口之前；两条高层写入口的闸门才用于核对前置读取锁。
  if (method !== 'addLesson') assert.equal(locked, true, '首次来源查重和插入必须在同一写锁内');
  return { read, rows, resultA, resultB };
}
for (const method of ['recordLessonOrDispute', 'recordLesson', 'addLesson']) {
  test(method + '：同一来源双进程首次写入只接受一个结果', { timeout: 20000 }, async t => {
    const { rows, resultA, resultB } = await runRace(t, 'same-source', method);
    assert.equal(rows.length, 1, '同一来源不能因不同模型解释新增两条经验'); assert.equal(resultA.id, resultB.id);
    assert.equal(rows[0].extractions.length, 1, '迟到解释不冒充独立来源收据');
    assert.equal(resultA.repeated || resultB.repeated, true);
  });
}
test('不同来源同对策双进程合并保留各自证据与方法版本', { timeout: 20000 }, async t => {
  const { read, rows } = await runRace(t, 'same-advice');
  assert.equal(rows.length, 1); assert.equal(rows[0].evidence.length, 2); assert.equal(rows[0].extractions.length, 2);
  assert.equal(new Set(rows[0].extractions.map(row => row.skill.version)).size, 2); assert.equal(rows[0].supportProjects, 0);
  const priorHash = rows[0].payloadHash;
  const repeat = read.recordLessonOrDispute(normalizeLesson({ projectId: 'race-project', sourceRecordId: 'record:source-B', phenomenon: '迟到的另一种解释', mechanism: '', countermeasure: '迟到建议', scope: { layer: 'project', projectId: 'race-project', domainIds: [] }, verificationStatus: 'inferred' }));
  assert.equal(repeat.id, rows[0].id); assert.equal(repeat.payloadHash, priorHash); assert.equal(read.listLessons().length, 1);
});
test('不同来源的真正对策冲突双进程分别保留并完整标争议', { timeout: 20000 }, async t => {
  const { rows } = await runRace(t, 'conflict'); assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.verificationStatus === 'disputed' && row.dispute.peerIds.length === 1));
  assert.equal(new Set(rows.map(row => row.countermeasure)).size, 2); assert.ok(rows.every(row => row.extractions.length === 1));
});
test('不同项目来源短名相同也不合并或虚构跨项目复现', { timeout: 20000 }, async t => {
  const { rows } = await runRace(t, 'cross-project'); assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map(row => row.projectId)).size, 2); assert.ok(rows.every(row => row.scope.projectId === row.projectId && !row.reproduced && row.supportProjects === 0));
});
test('明确项目和领域写入保持各自作用域，不以来源唯一性吞掉其中一条', { timeout: 20000 }, async t => {
  const { rows } = await runRace(t, 'domain-scope'); assert.equal(rows.length, 2); assert.equal(new Set(rows.map(row => row.scope.layer)).size, 2);
});
test('不同领域集合不会因同现象或相同来源被静默合并', { timeout: 20000 }, async t => {
  const { read, rows } = await runRace(t, 'domain-sets'); assert.equal(rows.length, 2); assert.equal(new Set(rows.map(row => row.scope.domainIds.join(','))).size, 2);
  const a = rows.find(row => row.scope.domainIds.includes('domain-a')), b = rows.find(row => row.scope.domainIds.includes('domain-b'));
  const appended = read.recordLesson(normalizeLesson({ projectId: 'race-project', sourceRecordId: 'record:third-domain-b', phenomenon: b.phenomenon, mechanism: '', countermeasure: b.countermeasure,
    scope: { layer: 'domain', projectId: null, domainIds: ['domain-b'] }, verificationStatus: 'inferred', evidenceRefs: ['idea:third-b'] }),
    { evidence: [{ ref: 'idea:third-b', recordId: 'record:third-domain-b', kind: 'idea', excerpt: '仅给领域 B 的新增资料' }] });
  assert.equal(appended.id, b.id); assert.equal(read.getLesson(a.id).payloadHash, a.payloadHash); assert.equal(read.listLessons().length, 2); assert.equal(appended.evidence.length, 2);
});
const local = t => { const store = new PersonalKnowledgeStore(':memory:'); t.after(() => store.close()); return store; };
const lesson = (source, countermeasure = '先串行读改写') => normalizeLesson({ projectId: 'local-project', sourceRecordId: source, phenomenon: '共享状态写回', mechanism: '', countermeasure,
  scope: { layer: 'project', projectId: 'local-project', domainIds: [] }, verificationStatus: 'inferred', evidenceRefs: ['idea:' + source] });
const evidence = source => [{ ref: 'idea:' + source, recordId: source, kind: 'idea', excerpt: '人工资料，不能证明独立执行' }];

test('首次写入后台账故障回滚经验与证据，恢复后可重试', t => {
  const store = local(t), original = store.syncLessonReproduction.bind(store);
  store.syncLessonReproduction = () => { throw Error('模拟台账故障'); };
  assert.throws(() => store.recordLessonOrDispute(lesson('source-a'), { evidence: evidence('source-a') }), /模拟台账故障/u);
  assert.equal(store.listLessons().length, 0); assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM knowledge_lesson_evidence').get().n, 0);
  store.syncLessonReproduction = original; const saved = store.recordLessonOrDispute(lesson('source-a'), { evidence: evidence('source-a') }); assert.ok(saved.id); assert.equal(store.listLessons().length, 1);
});
test('追加后台账故障不残留新来源或部分证据，重试不重复', t => {
  const store = local(t), first = store.recordLessonOrDispute(lesson('source-a'), { evidence: evidence('source-a') }), original = store.syncLessonReproduction.bind(store);
  store.syncLessonReproduction = () => { throw Error('模拟追加故障'); };
  assert.throws(() => store.recordLessonOrDispute(lesson('source-b'), { evidence: evidence('source-b') }), /模拟追加故障/u);
  assert.equal(store.getLesson(first.id).payloadHash, first.payloadHash); assert.ok(!store.distilledRecordIds().includes('source-b'));
  store.syncLessonReproduction = original; store.recordLessonOrDispute(lesson('source-b'), { evidence: evidence('source-b') }); store.recordLessonOrDispute(lesson('source-b'), { evidence: evidence('source-b') });
  assert.equal(store.getLesson(first.id).evidence.length, 2);
});
test('争议写入后故障会恢复旧状态，既有经验不被半次更新污染', t => {
  const store = local(t), first = store.recordLessonOrDispute(lesson('source-a'), { evidence: evidence('source-a') }), original = store.markLessonsDisputed.bind(store);
  store.markLessonsDisputed = (...args) => { original(...args); throw Error('模拟争议写后故障'); };
  assert.throws(() => store.recordLessonOrDispute(lesson('source-b', '另一个对策'), { evidence: evidence('source-b') }), /模拟争议写后故障/u);
  assert.equal(store.listLessons().length, 1); assert.equal(store.getLesson(first.id).payloadHash, first.payloadHash); assert.equal(store.getLesson(first.id).verificationStatus, 'inferred');
  store.markLessonsDisputed = original; store.recordLessonOrDispute(lesson('source-b', '另一个对策'), { evidence: evidence('source-b') }); assert.ok(store.listLessons().every(row => row.verificationStatus === 'disputed'));
});
test('部分追加 API 未给 projectId 时仍保持兼容且错误可完整回滚', t => {
  const store = local(t), first = store.recordLesson(lesson('source-a'), { evidence: evidence('source-a') });
  assert.throws(() => store.appendLessonEvidence(first.id, { sourceRecordId: 'source-b' }, [...evidence('source-b'), { ref: '', excerpt: '无效第二行' }]), /evidence reference/u);
  assert.equal(store.getLesson(first.id).payloadHash, first.payloadHash);
  store.appendLessonEvidence(first.id, { sourceRecordId: 'source-b' }, evidence('source-b')); assert.equal(store.getLesson(first.id).evidence.length, 2);
});
test('落库时已由另一轮完成的结果进入跳过回执，不计为新经验', async t => {
  const store = local(t), original = store.recordLessonOrDispute.bind(store);
  store.recordLessonOrDispute = (incoming, options) => { original({ ...incoming, phenomenon: '已先提交的解释', countermeasure: '先提交的对策' }, options); return original(incoming, options); };
  const record = { id: 'record:late-store', projectId: 'local-project', status: 'failed', testStatus: 'unknown', changedFiles: [], evidenceRefs: [] };
  const distiller = new LessonDistiller({ ownerStore: { getProject: id => ({ id }) }, personalStore: store,
    listRecords: () => ({ records: [record], truncated: false }), extractor: () => ({ phenomenon: '迟到解释', mechanism: '', countermeasure: '迟到建议', evidenceRefs: [], unknowns: ['仅为回执测试'] }) });
  const result = await distiller.distill({ projectId: 'local-project' });
  assert.equal(result.lessons.length, 0); assert.equal(result.skipped.length, 1); assert.equal(result.extractions.length, 0); assert.equal(store.listLessons().length, 1);
});


test('领域集合顺序变化不产生新作用域或重复经验', t => {
  const store = local(t);
  const make = (source, domains) => normalizeLesson({ projectId: 'local-project', sourceRecordId: source, phenomenon: '同一个领域集合的经验', mechanism: '', countermeasure: '保留同一范围',
    scope: { layer: 'domain', projectId: null, domainIds: domains }, verificationStatus: 'inferred', evidenceRefs: ['idea:' + source] });
  const first = store.recordLessonOrDispute(make('source-a', ['domain-a', 'domain-b']), { evidence: evidence('source-a') });
  const second = store.recordLessonOrDispute(make('source-b', ['domain-b', 'domain-a']), { evidence: evidence('source-b') });
  assert.equal(second.id, first.id); assert.equal(store.listLessons().length, 1); assert.equal(second.evidence.length, 2);
});
