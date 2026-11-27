// 异步边界使用手动时钟/门闩；SDK 用回环服务，不使用真实凭据或提供商。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { PersonalKnowledgeStore } from '../src/personal-store.mjs';
import { DreamingStore } from '../src/knowledge/dreaming-store.mjs';
import { DreamingRunner } from '../src/knowledge/dreaming-runner.mjs';
import { DefaultPiSessionFactory } from '../src/pi-session-factory.mjs';
import { dreamingFixture, dreamingReply } from './helpers/dreaming-fixture.mjs';
import { startModelFixture, seedModelFixture } from '../scripts/e2e/lib/model-fixture.mjs';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const manualTimers = () => {
  const handles = new Map();
  return { handles, setTimeout(fn, delay) { const handle = { unref() {} }; handles.set(handle, { fn, delay }); return handle; },
    clearTimeout(handle) { handles.delete(handle); },
    fire(delay) { const entry = [...handles].find(([, item]) => item.delay === delay); assert.ok(entry, `缺少 ${delay}ms 定时器`); handles.delete(entry[0]); return entry[1].fn(); } };
};
const makeFactory = () => {
  const factory = { calls: [], sessions: [], tools: [], singleCall: true, model: 'fixture-local/check',
    async create(options) {
      factory.calls.push(options); await factory.onCreate?.(options);
      const session = { model: factory.model, singleCall: factory.singleCall, prompts: [], aborts: 0, disposals: 0,
        activeTools: () => factory.tools,
        async prompt(prompt) {
          session.prompts.push(prompt);
          const material = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"contract":')));
          session.output = dreamingReply(material); await factory.onPrompt?.(session, prompt);
        },
        getLastText: () => factory.output ?? session.output,
        abort() { session.aborts++; }, dispose() { session.disposals++; } };
      factory.sessions.push(session); return session;
    } };
  return factory;
};
const setup = (t, options = {}) => {
  const f = dreamingFixture(t, options); let now = new Date('2026-11-27T10:00:00.000Z'), model = 'fixture-local/check';
  const factory = options.factory ?? makeFactory(), store = new DreamingStore({ personalStore: f.personal, clock: () => now });
  const runner = new DreamingRunner({ store, cwd: f.root ?? process.cwd(), factory, getModel: () => model, clock: () => now, ...(options.timers ? { timers: options.timers } : {}) });
  f.cleanups.push(async () => { runner.dispose(); await Promise.allSettled([...runner.active.values()].map(value => value.promise)); });
  const preview = (changes = {}) => runner.preview({ contextKey: 'session-a', projectIds: ['a'], sourceIds: [f.first.id, f.second.id], ...changes });
  const confirm = (card, changes = {}) => runner.confirm({ token: card.token, contextKey: 'session-a', confirmed: true, ...changes });
  return { ...f, runner, store, factory, preview, confirm, enqueue: changes => confirm(preview(changes)), setModel: value => { model = value; }, setTime: value => { now = new Date(value); } };
};

test('预览、取消、未确认均为零发送零运行写入，许可绑定会话', t => {
  const f = setup(t), card = f.preview();
  assert.equal(f.factory.calls.length, 0); assert.equal(f.store.queuedRunIds().length, 0);
  assert.throws(() => f.confirm(card, { confirmed: false }), /明确确认/u);
  assert.throws(() => f.confirm(card, { contextKey: 'other' }), /当前会话/u);
  assert.throws(() => f.runner.cancelPreview({ token: card.token, contextKey: 'other' }), /当前会话/u);
  f.runner.cancelPreview({ token: card.token, contextKey: 'session-a' }); assert.throws(() => f.confirm(card), /无效/u);
});
test('许可一次使用，返回的预览副本不能改变宿主来源或调用预算', t => {
  const f = setup(t), card = f.preview(); card.request.material.sources[0].content = '伪造正文'; card.request.maxCalls = 999;
  const run = f.confirm(card); assert.equal(run.request.maxCalls, 1); assert.notEqual(run.request.material.sources[0].content, '伪造正文');
  assert.throws(() => f.confirm(card), /无效/u);
});
test('无模型、模型变化和过期预览明确拒绝，不发生模型调用', t => {
  const f = setup(t); f.setModel(''); assert.throws(() => f.preview(), /尚未配置/u);
  f.setModel('fixture-local/check'); let card = f.preview(); f.setModel('other/model'); assert.throws(() => f.confirm(card), /模型.*变化/u);
  f.setModel('fixture-local/check'); card = f.preview(); f.setTime('2026-11-27T10:11:00Z'); assert.throws(() => f.confirm(card), /过期/u);
  assert.equal(f.factory.calls.length, 0);
});
test('来源在确认前变化需重新预览，不产生旧授权排队任务', t => {
  const f = setup(t), card = f.preview(); f.personal.update(f.first.id, { ...f.first, content: '新边界' }, { expectedRevision: 1 });
  assert.throws(() => f.confirm(card), /变化/u); assert.deepEqual(f.store.queuedRunIds(), []);
});
test('普通完成使用单独无工具单次会话，并完整保存可追溯候选', async t => {
  const f = setup(t), run = f.enqueue(); const done = await f.runner.run(run.id);
  assert.equal(done.status, 'succeeded'); assert.equal(done.promptCount, 1); assert.equal(done.candidateIds.length, 1);
  assert.equal(f.factory.calls[0].singleCall, true); assert.equal(f.factory.calls[0].cwd, process.cwd());
  assert.equal(f.factory.sessions[0].prompts.length, 1); assert.equal(f.factory.sessions[0].disposals, 1);
  assert.equal(f.personal.get(f.first.id).revision, 1); assert.equal(f.runner.active.size, 0);
});
test('重复触发同一次后台运行不重复调用，完成后也不能重发原许可', async t => {
  const f = setup(t), entered = deferred(), release = deferred();
  f.factory.onPrompt = async () => { entered.resolve(); await release.promise; };
  const run = f.enqueue(), a = f.runner.run(run.id), b = f.runner.run(run.id); await entered.promise;
  assert.equal(a, b); assert.equal(f.factory.calls.length, 1); release.resolve(); await a;
  assert.equal((await f.runner.run(run.id)).skippedReason, 'succeeded'); assert.equal(f.factory.calls.length, 1);
});
test('SDK 工具未知、存在工具、单次策略未知或实际模型身份不符均在发送前拒绝', async t => {
  for (const patch of [{ tools: null }, { tools: ['read'] }, { singleCall: false }, { model: 'other/model' }]) {
    const f = setup(t); Object.assign(f.factory, patch); const run = f.enqueue(); const done = await f.runner.run(run.id);
    assert.equal(done.status, 'failed'); assert.equal(done.promptCount, 0); assert.equal(f.factory.sessions[0].prompts.length, 0);
  }
});
test('模型在 SDK 创建期间改变时拒绝，不能沿用预览时的发送许可', async t => {
  const f = setup(t); f.factory.onCreate = () => { f.setModel('other/model'); };
  const run = f.enqueue(), done = await f.runner.run(run.id); assert.equal(done.status, 'failed'); assert.equal(done.promptCount, 0);
});
test('SDK 在返回结果前增加工具，结果拒绝且原知识不变', async t => {
  const f = setup(t); f.factory.onPrompt = () => { f.factory.tools = ['read']; };
  const run = f.enqueue(), done = await f.runner.run(run.id); assert.equal(done.status, 'failed'); assert.deepEqual(done.candidateIds, []);
});
test('等待模型不持数据库写锁，另一连接修改后旧结果被拒绝', async t => {
  const f = setup(t, { onDisk: true }), peer = new PersonalKnowledgeStore(f.filename); f.cleanups.push(() => peer.close());
  f.factory.onPrompt = () => { peer.update(f.first.id, { ...f.first, content: '另一连接的新条件' }, { expectedRevision: 1 }); };
  const run = f.enqueue(), done = await f.runner.run(run.id); assert.equal(done.status, 'failed'); assert.match(done.reason, /变化/u);
  assert.equal(f.personal.get(f.first.id).content, '另一连接的新条件'); assert.deepEqual(done.candidateIds, []);
});
test('取消挂起 prompt 立即完成本地停止，SDK 迟到文本不落库', async t => {
  const f = setup(t), entered = deferred(), release = deferred();
  f.factory.onPrompt = async () => { entered.resolve(); await release.promise; };
  const run = f.enqueue(), pending = f.runner.run(run.id); await entered.promise; f.runner.cancel(run.id);
  const done = await pending; assert.equal(done.status, 'cancelled'); assert.deepEqual(done.candidateIds, []);
  release.resolve(); await nextTurn(); assert.equal(f.store.getRun(run.id).status, 'cancelled'); assert.equal(f.factory.sessions[0].disposals, 1);
});
test('超时覆盖 SDK 创建，迟到 session 只释放不会发送', async t => {
  const timers = manualTimers(), f = setup(t, { timers }), release = deferred(); f.factory.onCreate = () => release.promise;
  const run = f.enqueue({ timeoutMs: 7 }), pending = f.runner.run(run.id); await nextTurn(); timers.fire(7);
  const done = await pending; assert.equal(done.errorCode, 'timeout'); assert.equal(done.promptCount, 0);
  release.resolve(); await nextTurn(); assert.equal(f.factory.sessions[0].prompts.length, 0); assert.equal(f.factory.sessions[0].disposals, 1); assert.equal(timers.handles.size, 0);
});
test('超时覆盖挂起 prompt，释放定时器且不保存迟到候选', async t => {
  const timers = manualTimers(), f = setup(t, { timers }), entered = deferred(), release = deferred();
  f.factory.onPrompt = async () => { entered.resolve(); await release.promise; };
  const run = f.enqueue({ timeoutMs: 9 }), pending = f.runner.run(run.id); await entered.promise; timers.fire(9);
  const done = await pending; assert.equal(done.errorCode, 'timeout'); assert.equal(done.promptCount, 1); assert.equal(timers.handles.size, 0);
  release.resolve(); await nextTurn(); assert.deepEqual(f.store.getRun(run.id).candidateIds, []);
});
test('提供商异常不持久化任意响应或敏感片段，失败后重试需要新确认', async t => {
  const f = setup(t); f.factory.onPrompt = () => { throw Error('fixture-provider-private-response'); };
  const run = f.enqueue(), done = await f.runner.run(run.id); assert.equal(done.status, 'failed'); assert.equal(done.errorCode, 'model-failed');
  assert.equal(JSON.stringify(f.store.events(run.id)).includes('fixture-provider-private-response'), false);
  assert.equal((await f.runner.run(run.id)).skippedReason, 'failed'); assert.equal(f.factory.calls.length, 1);
  f.factory.onPrompt = null; const retry = f.enqueue(); assert.notEqual(retry.id, run.id); assert.equal((await f.runner.run(retry.id)).status, 'succeeded');
});
test('畸形结果只记失败，不能把结果清单当语义整理成功', async t => {
  const f = setup(t); f.factory.output = '{"candidates":[{"kind":"duplicate"}]}';
  const run = f.enqueue(), done = await f.runner.run(run.id); assert.equal(done.status, 'failed'); assert.equal(done.errorCode, 'validation-failed');
  assert.equal(f.store.listCandidates({ projectIds: ['a'] }).length, 0);
});
test('排队窗口、暂停和手动补跑使用同一持久任务，不另外生成模型调用', async t => {
  const timers = manualTimers(), f = setup(t, { timers }); const run = f.enqueue({ notBefore: '2026-11-27T11:00:00Z', expiresAt: '2026-11-27T12:00:00Z' });
  f.runner.start(); await timers.fire(0); assert.equal(f.factory.calls.length, 0);
  f.runner.pause(run.id); f.setTime('2026-11-27T11:01:00Z'); await timers.fire(1000); assert.equal(f.factory.calls.length, 0);
  f.runner.resume(run.id); await timers.fire(1000); assert.equal(f.factory.calls.length, 1); assert.equal(f.store.getRun(run.id).status, 'succeeded');
  f.runner.stopScheduling(); assert.equal(timers.handles.size, 0);
});
test('重启不恢复旧的未确认预览；已确认未发送任务可在原窗口内补跑', async t => {
  const f = setup(t), card = f.preview(), queued = f.enqueue(); f.runner.dispose();
  const replacement = new DreamingRunner({ store: f.store, cwd: process.cwd(), factory: f.factory, getModel: () => 'fixture-local/check' });
  f.cleanups.push(() => replacement.dispose());
  assert.throws(() => replacement.confirm({ token: card.token, contextKey: 'session-a', confirmed: true }), /无效/u);
  assert.equal((await replacement.run(queued.id)).status, 'succeeded');
});
test('释放运行器会停止当前任务并释放资源，不自动取消尚未发送的持久队列', async t => {
  const f = setup(t), entered = deferred(), release = deferred(); f.factory.onPrompt = async () => { entered.resolve(); await release.promise; };
  const run = f.enqueue(), queued = f.enqueue({ maxCandidates: 4 }), pending = f.runner.run(run.id); await entered.promise; f.runner.dispose();
  assert.equal((await pending).status, 'cancelled'); assert.equal(f.store.getRun(queued.id).status, 'queued');
  assert.throws(() => f.preview(), /已释放/u); release.resolve(); await nextTurn();
});
test('已安装 SDK 经真实 HTTP/SSE 生成候选，来源范围和无工具边界可核对', async t => {
  const f = setup(t, { onDisk: true, factory: DefaultPiSessionFactory }); const fixture = await startModelFixture();
  f.cleanups.push(() => fixture.close()); const piHome = path.join(f.root, 'pi'); seedModelFixture(path.join(piHome, 'agent'), fixture.baseUrl);
  const previous = process.env.OWNER_AGENT_PI_HOME; process.env.OWNER_AGENT_PI_HOME = piHome;
  f.cleanups.push(() => { if (previous === undefined) delete process.env.OWNER_AGENT_PI_HOME; else process.env.OWNER_AGENT_PI_HOME = previous; });
  fixture.setResponder(async ({ body, event }) => {
    const message = body.messages.findLast(row => row.role === 'user'), prompt = typeof message.content === 'string' ? message.content : message.content.map(row => row.text ?? '').join('\n');
    const material = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"contract":')));
    event({ role: 'assistant', content: dreamingReply(material) }); event({}, 'stop');
  });
  const run = f.enqueue(), done = await f.runner.run(run.id);
  assert.equal(done.status, 'succeeded'); assert.equal(fixture.requests.length, 1); assert.equal(done.candidateIds.length, 1);
  const messages = JSON.stringify(fixture.requests[0].body.messages);
  assert.ok(messages.includes(f.first.content)); assert.equal(messages.includes(f.other.id), false);
  assert.equal((fixture.requests[0].body.tools ?? []).length, 0);
});
test('真实 SDK 收到 503 只发送一次，不由自动重试、压缩或预热扩大调用预算', async t => {
  const f = setup(t, { onDisk: true, factory: DefaultPiSessionFactory }); let requests = 0;
  const server = http.createServer(async (req, res) => { for await (const _part of req) { /* 收完测试请求，不保存鉴权 */ } requests++;
    res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'fixture unavailable' } })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  f.cleanups.push(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const piHome = path.join(f.root, 'pi'), agentDir = path.join(piHome, 'agent'); seedModelFixture(agentDir, `http://127.0.0.1:${server.address().port}/v1`);
  const settings = JSON.stringify({ retry: { enabled: true, maxRetries: 2, provider: { maxRetries: 2 } }, compaction: { enabled: true }, cacheWarming: 'idle' });
  fs.writeFileSync(path.join(agentDir, 'settings.json'), settings);
  const previous = process.env.OWNER_AGENT_PI_HOME; process.env.OWNER_AGENT_PI_HOME = piHome;
  f.cleanups.push(() => { if (previous === undefined) delete process.env.OWNER_AGENT_PI_HOME; else process.env.OWNER_AGENT_PI_HOME = previous; });
  const run = f.enqueue(), done = await f.runner.run(run.id);
  assert.equal(done.status, 'failed'); assert.equal(requests, 1); assert.deepEqual(done.candidateIds, []);
  assert.equal(fs.readFileSync(path.join(agentDir, 'settings.json'), 'utf8'), settings);
});
test('模型幻觉出未授权工具时，真实 SDK 的后续生成在网络发送前被单次预算阻断', async t => {
  const sessions = [], factory = { async create(options) { const session = await DefaultPiSessionFactory.create(options); sessions.push(session); return session; } };
  const f = setup(t, { onDisk: true, factory }), fixture = await startModelFixture(); f.cleanups.push(() => fixture.close());
  const piHome = path.join(f.root, 'pi'); seedModelFixture(path.join(piHome, 'agent'), fixture.baseUrl);
  const previous = process.env.OWNER_AGENT_PI_HOME; process.env.OWNER_AGENT_PI_HOME = piHome;
  f.cleanups.push(() => { if (previous === undefined) delete process.env.OWNER_AGENT_PI_HOME; else process.env.OWNER_AGENT_PI_HOME = previous; });
  fixture.setResponder(async ({ event }) => {
    event({ role: 'assistant', tool_calls: [{ index: 0, id: 'fixture-read', type: 'function', function: { name: 'read', arguments: '{"path":"outside.txt"}' } }] });
    event({}, 'tool_calls');
  });
  const run = f.enqueue(), done = await f.runner.run(run.id);
  assert.equal(done.status, 'failed'); assert.equal(fixture.requests.length, 1); assert.deepEqual(done.candidateIds, []);
  assert.equal(sessions[0].singleCallUsage().requests, 1); assert.ok(sessions[0].singleCallUsage().blockedRequests >= 1);
});
