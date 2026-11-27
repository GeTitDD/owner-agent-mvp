// 使用真实 SQLite 与会话存储，验证线程不会把相同项目误当成相同目标。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OwnerStore } from '../src/owner-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { DevelopmentThreadStore } from '../src/development-threads.mjs';

function fixture(observation = () => null) {
  const owner = new OwnerStore(':memory:');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-thread-test-'));
  for (const id of ['a', 'b']) fs.mkdirSync(path.join(root, id));
  const close = owner.close.bind(owner);
  owner.close = () => { close(); fs.rmSync(root, { recursive: true, force: true }); };
  owner.registerProject({ id: 'a', name: '同仓库 A', root: path.join(root, 'a') });
  owner.registerProject({ id: 'b', name: '另一个工作副本', root: path.join(root, 'b') });
  const chats = new ChatSessionStore({ db: owner.db });
  const threads = new DevelopmentThreadStore({ db: owner.db, chats, observation });
  const create = (extra = {}) => threads.create({ projectId: 'a', title: '重试边界', goal: '保证错误时可以恢复', ...extra });
  return { owner, chats, threads, create };
}

test('线程有明确主项目，默认独立会话，不改变既有会话和草稿', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const old = chats.createSession({ projectId: 'a' });
    chats.saveDraft({ id: old.id, projectId: 'a', text: '原草稿' });
    const a = create(), b = create({ title: '搜索性能', goal: '降低延迟' });
    assert.notEqual(a.sessions[0].id, b.sessions[0].id);
    assert.notEqual(a.sessions[0].id, old.id);
    assert.equal(chats.getDraft({ id: old.id, projectId: 'a' }).text, '原草稿');
    assert.equal(threads.list({ projectId: 'a' }).items.length, 2);
    assert.equal(threads.list({ projectId: 'b' }).items.length, 0);
    assert.throws(() => create({ projectId: '' }), /主项目不存在/);
  } finally { owner.close(); }
});

test('同仓库两线程不混入对话、理由或待判断；无关联会话不被读取', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create({ choice: '指数退避', reason: '降低并发压力', pending: '幂等边界待确认' });
    const b = create({ title: '搜索', goal: '搜索性能', reason: '只属于搜索' });
    chats.appendMessage({ sessionId: a.sessions[0].id, role: 'user', text: '重试的真实原文' });
    chats.appendMessage({ sessionId: b.sessions[0].id, role: 'user', text: '搜索的独立原文' });
    const unlinked = chats.createSession({ projectId: 'a' });
    chats.appendMessage({ sessionId: unlinked.id, role: 'user', text: '整个项目的另一个决定' });
    const result = threads.brief(a.id);
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].excerpt, '重试的真实原文');
    assert.equal(result.thread.reason, '降低并发压力');
    assert.ok(!JSON.stringify(result).includes('搜索的独立原文'));
    assert.ok(!JSON.stringify(result).includes('整个项目的另一个决定'));
    assert.equal(result.sources[0].at.length, 24);
  } finally { owner.close(); }
});

test('关联拒绝跨项目、跨查看范围及其它线程已用的会话；失败整体回滚', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const foreign = chats.createSession({ projectId: 'b' });
    assert.throws(() => create({ sessionId: foreign.id }), /主项目/);
    assert.equal(threads.list().items.length, 0);
    const a = create();
    assert.throws(() => create({ sessionId: a.sessions[0].id }), /已关联/);
    assert.equal(threads.list().items.length, 1);
    const cross = chats.createSession({ projectId: 'a' });
    chats.setViewProject(cross.id, 'b');
    assert.ok(!threads.eligible('a').some((item) => item.id === cross.id));
    assert.throws(() => threads.link({ id: a.id, sessionId: cross.id, expectedRevision: a.revision }), /主项目/);
    assert.equal(threads.get(a.id).revision, a.revision);
  } finally { owner.close(); }
});

test('并行旧表单不会覆盖新人工记录，修订保留原记录而不复制消息正文', () => {
  const { owner, threads, create } = fixture();
  try {
    const a = create();
    const next = threads.update({ ...a, expectedRevision: 1, reason: '人工更新' });
    assert.equal(next.revision, 2);
    assert.throws(() => threads.update({ ...a, expectedRevision: 1, reason: '旧表单覆盖' }), /另一处更新/);
    assert.equal(threads.get(a.id).reason, '人工更新');
    const revisions = owner.db.prepare('SELECT * FROM owner_thread_revisions WHERE thread_id=? ORDER BY revision').all(a.id);
    assert.equal(revisions.length, 2);
    assert.equal(JSON.parse(revisions[0].record_json).reason, '');
    assert.equal(JSON.parse(revisions[1].record_json).reason, '人工更新');
    assert.ok(!revisions[1].record_json.includes('messages'));
  } finally { owner.close(); }
});

test('关联与解除也需要最新版本，解除保留会话和草稿', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create(), sessionId = a.sessions[0].id;
    chats.saveDraft({ id: sessionId, projectId: 'a', text: '不能删除' });
    threads.link({ id: a.id, sessionId, expectedRevision: 1, unlink: true });
    assert.equal(threads.get(a.id).sessions.length, 0);
    assert.equal(chats.getDraft({ id: sessionId, projectId: 'a' }).text, '不能删除');
    assert.throws(() => threads.link({ id: a.id, sessionId, expectedRevision: 1 }), /另一处更新/);
    assert.equal(threads.link({ id: a.id, sessionId, expectedRevision: 2 }).sessions.length, 1);
  } finally { owner.close(); }
});

test('打开来源必须属于当前线程，原文可完整读取且含时间', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create(), b = create(), sessionId = a.sessions[0].id;
    chats.appendMessage({ sessionId, role: 'user', text: '长原文'.repeat(120) });
    const ref = threads.brief(a.id).sources[0];
    assert.equal(ref.truncated, true);
    const source = threads.source({ id: a.id, sessionId, seq: ref.seq });
    assert.equal(source.text, '长原文'.repeat(120));
    assert.ok(source.createdAt);
    assert.throws(() => threads.source({ id: b.id, sessionId, seq: ref.seq }), /未关联/);
    assert.throws(() => threads.source({ id: a.id, sessionId, seq: 999 }), /已不可用/);
  } finally { owner.close(); }
});

test('归档后保留关联及旧资料的指针，明确不读取正文，也不允许继续', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create(), sessionId = a.sessions[0].id;
    chats.appendMessage({ sessionId, role: 'user', text: '归档内容' });
    chats.softDeleteSession(sessionId);
    const brief = threads.brief(a.id);
    assert.equal(brief.thread.sessions.length, 1);
    assert.equal(brief.sources.length, 0);
    assert.ok(brief.warnings.some((item) => item.includes('已归档')));
    assert.throws(() => threads.resume({ id: a.id, sessionId }), /已归档/);
  } finally { owner.close(); }
});

test('恢复原主项目范围，不改历史归属及另一范围草稿', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create(), sessionId = a.sessions[0].id;
    chats.saveDraft({ id: sessionId, projectId: 'a', text: 'A 草稿' });
    chats.saveDraft({ id: sessionId, projectId: 'b', text: 'B 草稿' });
    chats.setViewProject(sessionId, 'b');
    threads.resume({ id: a.id, sessionId });
    assert.equal(chats.getSession(sessionId).projectId, 'a');
    assert.equal(chats.getSession(sessionId).viewProjectId, 'a');
    assert.equal(chats.getDraft({ id: sessionId, projectId: 'b' }).text, 'B 草稿');
  } finally { owner.close(); }
});

test('Git 仅使用匹配的绑定分支缓存，未绑定不把全项目改动归入线程', () => {
  let reads = 0;
  const observed = { state: 'paused', lastSuccessAt: '2026-11-26T08:00:00.000Z', snapshot: { branch: 'main', dirty: true, commits: [{ sha: 'abc', subject: '测试通过（提交标题）' }] } };
  const { owner, threads, create } = fixture(() => { reads++; return observed; });
  try {
    const a = create();
    assert.equal(threads.brief(a.id).git, null);
    const b = create({ branch: 'other' });
    assert.ok(threads.brief(b.id).warnings.some((item) => item.includes('不是绑定分支')));
    const c = create({ branch: 'main' }), brief = threads.brief(c.id);
    assert.equal(brief.git.state, 'paused');
    assert.equal(brief.git.at, observed.lastSuccessAt);
    assert.equal(brief.git.commits[0].subject, '测试通过（提交标题）');
    assert.ok(brief.unknowns.some((item) => item.includes('未由本简报验证')));
    assert.equal(reads, 3);
  } finally { owner.close(); }
});

test('简报有界读取而不导出全史，命令卡片不能递归成为恢复事实', () => {
  const { owner, chats, threads, create } = fixture();
  try {
    const a = create(), sessionId = a.sessions[0].id;
    for (let index = 0; index < 20; index++) chats.appendMessage({ sessionId, role: 'user', text: `原文 ${index}` });
    chats.appendMessage({ sessionId, role: 'user', text: '/线程' });
    chats.appendMessage({ sessionId, role: 'assistant', text: '线程入口', blocks: [{ type: 'development-threads', projectId: 'a' }] });
    chats.getTranscript = () => { throw Error('不应读全史'); };
    const result = threads.brief(a.id);
    assert.equal(result.sources.length, 2);
    assert.ok(result.sources.every((item) => !item.excerpt.includes('线程入口')));
    assert.ok(result.warnings.some((item) => item.includes('最近 12 条')));
  } finally { owner.close(); }
});

test('包含资料引用块的真实助手回复仍可作原文，应用命令的回复不被当成工作事实', () => {
 const {owner,chats,threads,create}=fixture();
 try {
  const a=create(),sessionId=a.sessions[0].id;
  chats.appendMessage({sessionId,role:'user',text:'/项目库'});
  chats.appendMessage({sessionId,role:'assistant',text:'整个项目汇总',blocks:[{type:'kv',rows:[]}]});
  assert.equal(threads.brief(a.id).sources.length,0);
  chats.appendMessage({sessionId,role:'user',text:'为什么选择指数退避？'});
  chats.appendMessage({sessionId,role:'assistant',text:'因为当时看到了并发压力；这仍是对话说明',blocks:[{type:'kv',title:'本轮引用',rows:[]}]});
  assert.equal(threads.brief(a.id).sources.length,2);
  assert.ok(threads.brief(a.id).sources[1].excerpt.includes('并发压力'));
 } finally {owner.close();}
});

test('修订落盘失败会回滚新线程及默认会话，不留下部分成功', () => {
 const {owner,chats,threads,create}=fixture();
 try {
  const count=chats.listSessions().length;
  owner.db.exec("CREATE TRIGGER fail_thread_audit BEFORE INSERT ON owner_thread_revisions BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
  assert.throws(()=>create(),/fixture audit failure/);
  assert.equal(threads.list().items.length,0);
  assert.equal(chats.listSessions().length,count);
  owner.db.exec('DROP TRIGGER fail_thread_audit');
  assert.equal(create().revision,1);
 } finally {owner.close();}
});

test('线程再开会话需要明确动作与最新修订，原草稿和关联保留', () => {
 const {owner,chats,threads,create}=fixture();
 try {
  const a=create(),first=a.sessions[0].id;
  chats.saveDraft({id:first,projectId:'a',text:'旧会话原草稿'});
  const updated=threads.newSession({id:a.id,expectedRevision:a.revision});
  assert.equal(updated.sessions.length,2);
  assert.equal(chats.getDraft({id:first,projectId:'a'}).text,'旧会话原草稿');
  assert.throws(()=>threads.newSession({id:a.id,expectedRevision:1}),/另一处更新/);
  assert.equal(chats.listSessions().length,2);
 } finally {owner.close();}
});

test('业务卡持久数据只保留范围指针，复制导出不把动态简报冒充历史快照', async () => {
 const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),blocks=require('../desktop/shell-blocks.cjs'),copy=require('../desktop/shell-copy.cjs');
 const model=blocks.normalizeBlock({type:'development-threads',projectId:'a',transcript:'不应保留的正文',goal:'外来目标'});
 assert.equal(model.transcript,undefined);assert.equal(model.goal,undefined);
 assert.match(copy.blockToMarkdown(model),/动态读取/);
 assert.ok(!copy.blockToMarkdown(model).includes('外来目标'));
});

test('线程错误保留可操作的中文原因，隐藏 IPC 前缀与底层数据库细节', async () => {
 const {createRequire}=await import('node:module');const require=createRequire(import.meta.url);
 const {errorText}=require('../desktop/shell-development-threads.cjs');
 assert.equal(errorText(new Error("Error invoking remote method 'companion:development-threads-update': DevelopmentThreadError: 记录已被另一处更新。输入已保留。")),'记录已被另一处更新。输入已保留。');
 const generic=errorText(new Error("Error invoking remote method 'companion:development-threads-update': Error: SQLITE_BUSY /private/example"));
 assert.match(generic,/输入已保留/);assert.ok(!generic.includes('SQLITE'));assert.ok(!generic.includes('/private'));
});
