// 独立进程中的真实 SQLite 写入；文件闸门控制交错，不能代替数据库写锁。
import fs from 'node:fs';
import path from 'node:path';
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { normalizeLesson } from '../../src/knowledge-loop/contracts.mjs';
import { canonical, sha256 } from '../../src/utils.mjs';
const [dbPath, root, label, scenario = 'same-source', method = 'recordLessonOrDispute'] = process.argv.slice(2);
if (!['A', 'B'].includes(label) || !['recordLessonOrDispute', 'recordLesson', 'addLesson'].includes(method)) throw Error('无效夹具身份');
const store = new PersonalKnowledgeStore(dbPath);
const stage = name => fs.writeSync(1, 'RACE_STAGE ' + JSON.stringify({ stage: name, label, pid: process.pid }) + '\n');
const add = store.addLesson.bind(store);
store.addLesson = (...args) => {
  fs.writeFileSync(path.join(root, label + '.at-insert'), String(process.pid)); stage('at-insert');
  const deadline = Date.now() + 8000;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(path.join(root, label + '.release'))) {
    if (Date.now() > deadline) throw Error('首次插入测试闸门超时');
    Atomics.wait(sleeper, 0, 0, 10);
  }
  return add(...args);
};
process.on('message', message => {
  if (message !== 'start') return;
  fs.writeFileSync(path.join(root, label + '.attempting'), String(process.pid)); stage('attempting');
  let reply;
  try {
    const independent = ['same-advice', 'conflict'].includes(scenario);
    const projectId = scenario === 'cross-project' ? 'race-' + label.toLowerCase() : 'race-project';
    const sourceRecordId = independent ? 'record:source-' + label : 'record:shared-source';
    const phenomenon = scenario === 'same-source' ? (label === 'A' ? '首个进程的解释' : '另一个进程的解释') : '共享状态读改写需要串行';
    const countermeasure = ['same-source', 'conflict'].includes(scenario) ? (label === 'A' ? '首个建议' : '另一个建议') : '统一安排短读改写';
    const layer = scenario === 'domain-scope' && label === 'B' || scenario === 'domain-sets' ? 'domain' : 'project';
    const domainIds = scenario === 'domain-sets' ? ['domain-' + label.toLowerCase()] : ['software-engineering'];
    const ref = 'idea:' + label;
    const receipt = { protocol: 'lesson-extraction/v1', projectId, sourceRecordId, inputHash: sha256(canonical({ sourceRecordId, label })),
      model: 'fixture/no-network', providedAt: label === 'A' ? '2026-11-27T00:00:00.000Z' : '2026-11-27T00:00:01.000Z', evidenceRefs: [ref],
      skill: { id: 'fixture:concurrency', name: '并发存储夹具', source: 'test-fixture', sourcePath: '/fixture/SKILL.md',
        version: (label === 'A' ? 'a' : 'b').repeat(64), policyVersion: 'f'.repeat(64), mode: 'explicit' } };
    const lesson = normalizeLesson({ projectId, sourceRecordId, phenomenon, mechanism: '', countermeasure,
      scope: { layer, projectId: layer === 'project' ? projectId : null, domainIds }, verificationStatus: 'inferred',
      evidenceRefs: [ref], extractions: [receipt], unknowns: ['并发落库夹具，不是经验质量证据'] });
    const saved = store[method](lesson, { evidence: [{ ref, recordId: sourceRecordId, kind: 'idea', excerpt: '人工存储夹具 ' + label }] });
    reply = { ok: true, pid: process.pid, id: saved.id, phenomenon: saved.phenomenon, repeated: store.isRepeatedSourceResult(saved) };
  } catch (error) { reply = { ok: false, pid: process.pid, error: error.message }; }
  finally { store.close(); }
  process.send(reply, () => process.disconnect());
});
process.send({ ready: true, pid: process.pid });
