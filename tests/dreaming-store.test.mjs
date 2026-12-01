// 真实 SQLite 验证整理结果与决定；接受候选不等于写入/启用当前记忆。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { DreamingStore } from '../src/knowledge/dreaming-store.mjs';
import { dreamingFixture, dreamingReply, dreamingDraft } from './helpers/dreaming-fixture.mjs';

const startTime = '2026-11-27T10:00:00.000Z';
const setup = (t, options) => {
  const f = dreamingFixture(t, options); let now = new Date(startTime);
  const dreams = new DreamingStore({ personalStore: f.personal, clock: () => now });
  const enqueue = (changes = {}) => dreams.enqueue({ material: f.snapshot(), model: 'fixture-local/check', ...changes });
  const finish = (changes = {}) => { const run = enqueue(changes), claim = dreams.claim(run.id); dreams.beginPrompt(run.id, claim.token);
    return dreams.complete(run.id, claim.token, dreamingReply(run.request.material)); };
  return { ...f, dreams, enqueue, finish, setTime: value => { now = new Date(value); } };
};
const save = (dreams, card, changes = {}) => dreams.decide({ id: card.id, decision: 'accepted', expectedHash: card.expectedHash, expectedRevision: card.expectedRevision, ...changes });

test('排队持久化明确输入、模型、一次预算和窗口，相同请求只排一次', t => {
  const f = setup(t); const first = f.enqueue(), duplicate = f.enqueue();
  assert.equal(duplicate.id, first.id); assert.equal(duplicate.duplicate, true);
  assert.equal(first.status, 'queued'); assert.equal(first.request.maxCalls, 1); assert.equal(first.promptCount, 0);
  assert.equal(f.dreams.events(first.id).length, 1); assert.deepEqual(f.personal.proposals(), []);
});
test('缺少模型、不合法预算或窗口拒绝且不留下半条运行', t => {
  const f = setup(t);
  for (const patch of [{ model: '' }, { maxCandidates: 6 }, { timeoutMs: Infinity }, { timeoutMs: -1 }, { expiresAt: startTime },
    { notBefore: 'bad' }, { expiresAt: '2026-11-29T10:00:00Z' }]) assert.throws(() => f.enqueue(patch));
  assert.equal(f.personal.db.prepare('SELECT COUNT(*) n FROM knowledge_dreaming_runs').get().n, 0);
});
test('窗口未到零发送，暂停不被领取；恢复仍受原授权窗口约束', t => {
  const f = setup(t); const run = f.enqueue({ notBefore: '2026-11-27T11:00:00Z', expiresAt: '2026-11-27T12:00:00Z' });
  assert.equal(f.dreams.claim(run.id).reason, 'not-due');
  f.dreams.pause(run.id); f.setTime('2026-11-27T11:01:00Z'); assert.equal(f.dreams.claim(run.id).reason, 'paused');
  assert.equal(f.dreams.resume(run.id).status, 'queued'); assert.equal(f.dreams.claim(run.id).claimed, true);
});
test('窗口过期明确失败，不称为已完成整理或偷偷发送', t => {
  const f = setup(t); const run = f.enqueue(); f.setTime('2026-11-27T10:11:00Z');
  const claim = f.dreams.claim(run.id); assert.equal(claim.reason, 'window-expired');
  assert.equal(claim.run.status, 'failed'); assert.equal(claim.run.promptCount, 0);
});
test('同库只允许一个在途运行，模型调用预算不能重复使用', t => {
  const f = setup(t); const a = f.enqueue(), b = f.enqueue({ maxCandidates: 4 }); const claim = f.dreams.claim(a.id);
  assert.equal(f.dreams.claim(b.id).reason, 'busy');
  assert.throws(() => f.dreams.beginPrompt(a.id, 'forged'), /身份过期/u);
  f.dreams.beginPrompt(a.id, claim.token); assert.throws(() => f.dreams.beginPrompt(a.id, claim.token), /预算已使用/u);
  assert.throws(() => f.dreams.pause(a.id), /运行中/u);
});
test('从排队到领取及实际发送之前都会核对来源', t => {
  const f = setup(t); const run = f.enqueue(); f.personal.update(f.first.id, { ...f.first, content: '新的边界' }, { expectedRevision: 1 });
  assert.equal(f.dreams.claim(run.id).reason, 'source-changed');
  const next = f.enqueue(), claim = f.dreams.claim(next.id); const row = f.personal.get(f.second.id);
  f.personal.update(row.id, { ...row, title: '再次改变来源' }, { expectedRevision: row.revision });
  assert.throws(() => f.dreams.beginPrompt(next.id, claim.token), /变化/u); assert.equal(f.dreams.getRun(next.id).promptCount, 0);
});
test('完整结果原子保存候选和运行收据，来源知识及修订完全不变', t => {
  const f = setup(t); const before = [f.first, f.second].map(row => f.personal.revisions(row.id));
  const done = f.finish(); assert.equal(done.status, 'succeeded'); assert.equal(done.created, 1); assert.equal(done.outputHash.length, 64);
  const card = f.dreams.candidate(done.candidateIds[0]); assert.equal(card.decision, 'pending'); assert.equal(card.material.sources.length, 2);
  assert.deepEqual([f.first, f.second].map(row => f.personal.revisions(row.id)), before);
  assert.deepEqual(f.dreams.events(done.id).map(row => row.event), ['queued', 'running', 'prompt-started', 'succeeded']);
});
test('无候选也是明确空结果，没有模型记录不能伪造完成', t => {
  const f = setup(t); const run = f.enqueue(), claim = f.dreams.claim(run.id);
  assert.throws(() => f.dreams.complete(run.id, claim.token, '{"candidates":[]}'), /实际发送/u);
  f.dreams.beginPrompt(run.id, claim.token); const done = f.dreams.complete(run.id, claim.token, '{"candidates":[]}');
  assert.equal(done.status, 'succeeded'); assert.equal(done.created, 0); assert.deepEqual(done.candidateIds, []);
});
test('畸形输出或写入中途故障不保存半批候选，也不记成功', t => {
  const f = setup(t); const run = f.enqueue(), claim = f.dreams.claim(run.id); f.dreams.beginPrompt(run.id, claim.token);
  assert.throws(() => f.dreams.complete(run.id, claim.token, '{"candidates":[{}]}'));
  f.personal.db.exec("CREATE TRIGGER fail_dreaming_link BEFORE INSERT ON knowledge_dreaming_run_candidates BEGIN SELECT RAISE(ABORT,'fixture link failure'); END");
  assert.throws(() => f.dreams.complete(run.id, claim.token, dreamingReply(run.request.material)), /fixture/u);
  assert.equal(f.personal.db.prepare('SELECT COUNT(*) n FROM knowledge_dreaming_candidates').get().n, 0);
  assert.equal(f.dreams.getRun(run.id).status, 'running');
  f.personal.db.exec('DROP TRIGGER fail_dreaming_link');
  assert.equal(f.dreams.complete(run.id, claim.token, dreamingReply(run.request.material)).created, 1);
});
test('等待模型时来源变化使整批结果拒绝，不能入库后才提示过期', t => {
  const f = setup(t); const run = f.enqueue(), claim = f.dreams.claim(run.id); f.dreams.beginPrompt(run.id, claim.token);
  f.personal.update(f.second.id, { ...f.second, content: '例外改变' }, { expectedRevision: 1 });
  assert.throws(() => f.dreams.complete(run.id, claim.token, dreamingReply(run.request.material)), /变化/u);
  assert.deepEqual(f.dreams.listCandidates({ projectIds: ['a'] }), []);
});
test('取消在排队和运行中均生效，迟到完成和失败不能覆盖取消', t => {
  const f = setup(t); const queued = f.enqueue(); f.dreams.cancel(queued.id);
  assert.equal(f.dreams.claim(queued.id).reason, 'cancelled');
  const run = f.enqueue(), claim = f.dreams.claim(run.id); f.dreams.beginPrompt(run.id, claim.token); f.dreams.cancel(run.id);
  assert.throws(() => f.dreams.complete(run.id, claim.token, dreamingReply(run.request.material)), /迟到/u);
  assert.equal(f.dreams.fail(run.id, claim.token).changed, false);
  assert.equal(f.dreams.cancel(run.id).changed, false); assert.equal(f.dreams.getRun(run.id).status, 'cancelled');
});
test('相同版本再次整理复用原候选，不覆盖已有人工作出的决定', t => {
  const f = setup(t); const first = f.finish(), card = f.dreams.candidate(first.candidateIds[0]); save(f.dreams, card, { decision: 'rejected' });
  const next = f.finish(); assert.equal(next.created, 0); assert.equal(next.reused, 1); assert.deepEqual(next.candidateIds, first.candidateIds);
  assert.equal(f.dreams.candidate(next.candidateIds[0]).decision, 'rejected');
});
test('人工修改后接受只追加待启用决定，不改知识、验证状态或普通候选', t => {
  const f = setup(t), done = f.finish(), card = f.dreams.candidate(done.candidateIds[0]);
  const saved = save(f.dreams, card, { edits: { proposal: '人工核对后的拟议正文。', applicability: ['人工限定读取'] } });
  assert.equal(saved.decision, 'accepted'); assert.equal(saved.draft.proposal, '人工核对后的拟议正文。');
  assert.equal(saved.history[0].activation, 'not-activated'); assert.equal(saved.initial.proposal, card.initial.proposal);
  assert.equal(f.personal.list().length, 3); assert.equal(f.personal.get(f.first.id).revision, 1); assert.deepEqual(f.personal.proposals(), []);
  assert.deepEqual(f.dreams.listCandidates({ projectIds: ['a'] }), []);
});
test('重复提交同一人工决定返回已有记录，不累计两次接受', t => {
  const f = setup(t), done = f.finish(), card = f.dreams.candidate(done.candidateIds[0]);
  save(f.dreams, card); const repeat = save(f.dreams, card);
  assert.equal(repeat.duplicate, true); assert.equal(repeat.history.length, 1);
});
test('另一连接更正后旧表单不能覆盖，接受、拒绝和稍后都有追加历史', t => {
  const f = setup(t, { onDisk: true }), peer = new PersonalKnowledgeStore(f.filename); f.cleanups.push(() => peer.close());
  const other = new DreamingStore({ personalStore: peer }); const done = f.finish(), old = f.dreams.candidate(done.candidateIds[0]);
  save(other, old, { decision: 'deferred' }); assert.throws(() => save(f.dreams, old), /另一处更新/u);
  let current = f.dreams.candidate(old.id); save(f.dreams, current, { decision: 'rejected' });
  current = other.candidate(old.id); save(other, current);
  assert.deepEqual(other.candidate(old.id).history.map(row => row.decision), ['accepted', 'rejected', 'deferred']);
});
test('源变化或归档后不能接受旧候选，但仍可拒绝或稍后且保留历史原文', t => {
  const f = setup(t), done = f.finish(), card = f.dreams.candidate(done.candidateIds[0]);
  f.personal.db.prepare('UPDATE personal_units SET sync_archived_at=? WHERE id=?').run(startTime, f.first.id);
  assert.throws(() => save(f.dreams, card), /未读取正文/u);
  const saved = save(f.dreams, card, { decision: 'rejected' }); assert.equal(saved.material.sources.find(row => row.id === f.first.id).content, f.first.content);
});
test('候选只核对自己的原文，运行中其它来源的后续变化不阻断审阅', t => {
  const f = setup(t), third = f.add('a'); const material = f.snapshot([f.first, f.second, third]);
  const run = f.enqueue({ material }), claim = f.dreams.claim(run.id); f.dreams.beginPrompt(run.id, claim.token);
  const refs = material.sources.filter(row => row.id !== third.id).map(row => row.ref);
  const done = f.dreams.complete(run.id, claim.token, dreamingReply(material, { sourceRefs: refs }));
  f.personal.update(third.id, { ...third, content: '其它来源改变' }, { expectedRevision: 1 });
  assert.equal(save(f.dreams, f.dreams.candidate(done.candidateIds[0])).decision, 'accepted');
});
test('不能通过编辑候选改变来源、分类、证据、验证状态或权限', t => {
  const f = setup(t), done = f.finish(), card = f.dreams.candidate(done.candidateIds[0]);
  for (const edits of [{ projectId: 'b' }, { sourceRefs: [] }, { evidenceRefs: ['fake'] }, { kind: 'cross_project_guide' }, { verificationStatus: 'verified' }, { exceptions: [] }]) {
    assert.throws(() => save(f.dreams, card, { edits }));
  }
  assert.equal(f.dreams.candidate(card.id).history.length, 0);
});
test('决定写入失败可重试且不生成半条历史', t => {
  const f = setup(t), done = f.finish(), card = f.dreams.candidate(done.candidateIds[0]);
  f.personal.db.exec("CREATE TRIGGER fail_dreaming_decision BEFORE INSERT ON knowledge_dreaming_decisions BEGIN SELECT RAISE(ABORT,'fixture decision failure'); END");
  assert.throws(() => save(f.dreams, card), /fixture/u); assert.equal(f.dreams.candidate(card.id).history.length, 0);
  f.personal.db.exec('DROP TRIGGER fail_dreaming_decision'); assert.equal(save(f.dreams, card).history.length, 1);
});
test('项目列表在取候选之前过滤范围，不泄露其它项目候选', t => {
  const f = setup(t); f.finish();
  assert.deepEqual(f.dreams.listCandidates({ projectIds: ['b'] }), []);
  assert.equal(f.dreams.listCandidates({ projectIds: ['a'] }).length, 1);
  assert.throws(() => f.dreams.listCandidates({ projectIds: [] }), /范围/u);
});
test('确认原进程退出才记录中断，活着或身份未知的进程不被另一次启动接管', t => {
  const f = setup(t); const run = f.enqueue(); f.dreams.claim(run.id);
  assert.deepEqual(f.dreams.recoverInterrupted({ isOwnerAlive: () => true }), []);
  assert.deepEqual(f.dreams.recoverInterrupted({ isOwnerAlive: () => null }), []);
  assert.deepEqual(f.dreams.recoverInterrupted({ isOwnerAlive: () => false }), [run.id]);
  assert.equal(f.dreams.getRun(run.id).status, 'interrupted'); assert.equal(f.dreams.getRun(run.id).promptCount, 0);
});
test('真正两个进程竞争提交同一次结果，只有一份候选和一次成功收据', async t => {
  const f = setup(t, { onDisk: true }); const run = f.enqueue(), claim = f.dreams.claim(run.id); f.dreams.beginPrompt(run.id, claim.token);
  const script = `import {PersonalKnowledgeStore} from './src/personal-store.mjs';import {DreamingStore} from './src/knowledge/dreaming-store.mjs';
    const personal=new PersonalKnowledgeStore(process.argv[1]);const dreams=new DreamingStore({personalStore:personal});
    try{dreams.complete(process.argv[2],process.argv[3],process.argv[4]);process.stdout.write('saved');}
    catch(error){process.stdout.write('rejected:'+error.message);}finally{personal.close();}`;
  const worker = () => new Promise((resolve, reject) => {
    const process = spawn(globalThis.process.execPath, ['--input-type=module', '-e', script, f.filename, run.id, claim.token, dreamingReply(run.request.material)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = ''; process.stdout.on('data', data => { output += data; }); process.stderr.on('data', data => { errors += data; }); process.on('error', reject);
    process.on('close', code => code === 0 ? resolve(output) : reject(Error(errors)));
  });
  const results = await Promise.all([worker(), worker()]);
  assert.equal(results.filter(result => result === 'saved').length, 1); assert.equal(results.filter(result => result.startsWith('rejected:')).length, 1);
  assert.equal(f.dreams.listCandidates({ projectIds: ['a'] }).length, 1);
  assert.equal(f.dreams.events(run.id).filter(row => row.event === 'succeeded').length, 1);
});
test('实际子进程领取后退出，重开连接确认进程已退出才记录中断且不自动重发', async t => {
  const f = setup(t, { onDisk: true }), run = f.enqueue();
  const script = `import {PersonalKnowledgeStore} from './src/personal-store.mjs';import {DreamingStore} from './src/knowledge/dreaming-store.mjs';
    const personal=new PersonalKnowledgeStore(process.argv[1]);const dreams=new DreamingStore({personalStore:personal,clock:()=>new Date('2026-11-27T10:00:00Z')});
    const result=dreams.claim(process.argv[2]);if(!result.claimed)throw Error(result.reason);personal.close();process.stdout.write(String(process.pid));`;
  const pid = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, f.filename, run.id], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { errors += data; }); child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(Number(output)) : reject(Error(errors)));
  });
  assert.equal(f.dreams.getRun(run.id).ownerPid, pid); assert.equal(f.dreams.getRun(run.id).status, 'running');
  const reopened = new PersonalKnowledgeStore(f.filename); f.cleanups.push(() => reopened.close());
  const recovered = new DreamingStore({ personalStore: reopened });
  assert.deepEqual(recovered.recoverInterrupted(), [run.id]);
  assert.equal(recovered.getRun(run.id).status, 'interrupted'); assert.equal(recovered.getRun(run.id).promptCount, 0);
  assert.deepEqual(recovered.queuedRunIds(), []);
});

test('作用域 Interface 统一限制运行、候选和列表，拒绝前不读取跨项目内容',t=>{
 const f=setup(t),run=f.finish({contextKey:'a:scoped-session'}),candidateId=run.candidateIds[0];
 assert.equal(f.dreams.runForProject({projectId:'a',id:run.id}).id,run.id);
 assert.equal(f.dreams.candidateForProject({projectId:'a',id:candidateId}).id,candidateId);
 assert.throws(()=>f.dreams.runForProject({projectId:'b',id:run.id}),/不属于当前项目/u);
 assert.throws(()=>f.dreams.candidateForProject({projectId:'b',id:candidateId}),/不属于当前项目/u);
 assert.equal(f.dreams.projectOverview({projectId:'b',includeDecided:true}).total,0);
 assert.equal(f.dreams.projectOverview({projectId:'a'}).candidates.length,1);
 save(f.dreams,f.dreams.candidate(candidateId));
 assert.equal(f.dreams.projectOverview({projectId:'a'}).total,0);assert.equal(f.dreams.projectOverview({projectId:'a',includeDecided:true}).total,1);
});
