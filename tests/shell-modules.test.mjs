// #121 壳骨架拆分：三块界面各自的纯函数 / 状态迁移。
//
// 界面本身（DOM、事件、真实窗口）仍由 8 条 desktop-* e2e 验收；这里只锁「搬出来以后
// 边界上的判定没有走样」：顶栏的项目范围归一化、输入区的占位文案、对话流的空态与导出头。
// 纯搬运的渲染代码不在这里重复断言（理由见任务报告）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const header = require('../desktop/shell-header.cjs');
const compose = require('../desktop/shell-compose.cjs');
const stream = require('../desktop/shell-stream.cjs');

test('文件引用按路径与行号显示，兼容旧字符串且不输出对象占位', () => {
  assert.deepEqual(compose.fileCitationRows({
    citations: [{ path: 'src/retry.js', line: 12 }, { path: 'README.md', line: 0 }, 'docs/old.md', null, { path: '' }, { line: 5 }],
    missingCitations: ['docs/missing.md', null, { path: 'not-a-valid-missing-value' }]
  }), [
    ['引用', 'src/retry.js:12、README.md、docs/old.md'],
    ['未找到', 'docs/missing.md']
  ]);
  assert.deepEqual(compose.fileCitationRows({ citations: [{ path: 'src/retry.js', line: -1 }] }), [['引用', 'src/retry.js']]);
  assert.deepEqual(compose.fileCitationRows(), []);
});

// ── 顶栏：正在看的项目要按「已登记项目」校验 ──────────────────────

test('knownScope 把已删除项目的旧视图退回全局', () => {
  const projects = [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }];
  assert.equal(header.knownScope(projects, 'beta'), 'beta');
  // 指向已删除项目的旧记录：退回全局，而不是把顶栏写成不存在的项目。
  assert.equal(header.knownScope(projects, 'gone'), '');
  // 空串就是全局，原样返回。
  assert.equal(header.knownScope(projects, ''), '');
  assert.equal(header.knownScope(projects, null), '');
});

test('knownScope 在项目表还没读到时保持原值', () => {
  // boot 先读项目再读会话；项目表为空时不否认证，避免把已登记项目误判成全局。
  assert.equal(header.knownScope([], 'alpha'), 'alpha');
  assert.equal(header.knownScope(undefined, 'alpha'), 'alpha');
});

test('knownScope 去掉首尾空白后再比对', () => {
  const projects = [{ id: 'alpha', name: 'Alpha' }];
  assert.equal(header.knownScope(projects, ' alpha '), 'alpha');
  assert.equal(header.knownScope(projects, '   '), '');
});

test('定位恢复最近项目会话，排除置顶顺序、跨项目视图和已删除项', () => {
  const rows = [
    { id: 'pinned', projectId: 'alpha', viewProjectId: 'alpha', lastOpenedAt: '2026-11-01', pinned: true },
    { id: 'recent', projectId: 'alpha', viewProjectId: 'alpha', lastOpenedAt: '2026-11-20' },
    { id: 'cross', projectId: 'alpha', viewProjectId: 'beta', lastOpenedAt: '2026-11-25' },
    { id: 'deleted', projectId: 'alpha', viewProjectId: 'alpha', lastOpenedAt: '2026-11-26', deletedAt: '2026-11-26' }
  ];
  assert.equal(header.resumeSessionOf(rows, 'alpha').id, 'recent');
  assert.equal(header.resumeSessionOf(rows, 'gamma'), null);
});

// ── 输入区：文案只由「能不能发 + 正在看的项目」决定 ────────────────

test('同步输入区：没有会话时锁死并给出去处', () => {
  const text = compose.composerPlaceholder({ open: false, viewProjectId: '' });
  assert.equal(text, '没有会话时不能发消息：先在顶栏新建一个会话。');
  // 没有会话时就算视图里还留着旧项目，也不该提示「能写」。
  assert.equal(
    compose.composerPlaceholder({ open: false, viewProjectId: 'alpha' }),
    '没有会话时不能发消息：先在顶栏新建一个会话。'
  );
});

test('同步输入区：全局模式说清只读，项目下只提示发送', () => {
  assert.equal(
    compose.composerPlaceholder({ open: true, viewProjectId: '' }),
    '全局：能问，不读项目文件。/ 技能，@@ 方法'
  );
  assert.equal(
    compose.composerPlaceholder({ open: true, viewProjectId: 'alpha' }),
    '说点什么。/ 技能，@@ 方法'
  );
});

// ── 对话流：空态两种、导出头的项目与时间 ──────────────────────────

test('对话流空态分「没有会话」与「会话还没消息」两种', () => {
  const noSessionHint = '还没有会话。点顶栏的「会话」新建一个。';
  assert.equal(
    stream.emptyHint({ currentId: '', count: 0, noSessionHint }),
    noSessionHint
  );
  assert.equal(
    stream.emptyHint({ currentId: '', count: 3, noSessionHint }),
    noSessionHint
  );
  assert.equal(
    stream.emptyHint({ currentId: 's1', count: 0, noSessionHint }),
    '这个会话还没有消息，发第一句开始。'
  );
  assert.equal(stream.emptyHint({ currentId: 's1', count: 1, noSessionHint }), '');
});

test('导出上下文头：项目归属照实写，标题由调用方给', () => {
  assert.deepEqual(
    stream.sessionContext(
      { projectId: 'alpha', createdAt: '2026-01-02T03:04:05.000Z' },
      '今天的会话'
    ),
    {
      project: 'alpha',
      session: '今天的会话',
      time: '2026-01-02T03:04:05.000Z',
      model: '未接入（占位回复）'
    }
  );
  // 全局会话如实写「未选项目」；没有会话时标题是空串。
  assert.deepEqual(stream.sessionContext(null, ''), {
    project: '全局（未选项目）',
    session: '',
    time: '',
    model: '未接入（占位回复）'
  });
});

// ── #111 撤旧壳：启动页只有 shell.html，旧壳文件与开关都不在了 ──────────

test('启动只加载 shell.html：不认 OWNER_AGENT_SHELL / --shell，也没有旧面板兜底', () => {
  const main = fs.readFileSync(path.join(root, 'desktop/main.cjs'), 'utf8');
  assert.match(main, /const SHELL_PAGE = 'shell\.html';/u);
  assert.match(main, /panel\.loadFile\(path\.join\(__dirname, SHELL_PAGE\)\);/u);
  for (const token of ['OWNER_AGENT_SHELL', "'--shell'", 'panelPage', "'panel.html'"]) {
    assert.equal(main.includes(token), false, `main.cjs 仍引用 ${token}`);
  }
  const html = fs.readFileSync(path.join(root, 'desktop/shell.html'), 'utf8');
  assert.equal(html.includes('panel.css'), false);
  assert.equal(html.includes('panel.js'), false);
  assert.equal(html.includes('panel.html'), false);
  // 旧壳三个文件已删除：不是靠开关绕开，而是没有可加载的旧页。
  for (const legacy of ['desktop/panel.html', 'desktop/panel.js', 'desktop/panel.css']) {
    assert.equal(fs.existsSync(path.join(root, legacy)), false, `${legacy} 应该已删除`);
  }
});

// ── #111 旧能力在新壳的最小入口：四条 `/` 命令与两条回复 ──────────────

test('#111 旧能力命令：项目库 / 变化 / 发布分两步 / 监控', () => {
  assert.deepEqual(compose.parseCapabilityCommand('/项目库'), { kind: 'library', confirm: false });
  assert.deepEqual(compose.parseCapabilityCommand('  /变化 '), { kind: 'since', confirm: false });
  assert.deepEqual(compose.parseCapabilityCommand('/监控'), { kind: 'monitor', confirm: false });
  // 发布必须先出草稿；只有命令里再写一次「确认」才真的发布。
  assert.deepEqual(compose.parseCapabilityCommand('/发布'), { kind: 'publish', confirm: false });
  assert.deepEqual(compose.parseCapabilityCommand('/发布 确认'), { kind: 'publish', confirm: true });
  // 认不出的输入不能被吃掉：照常当普通消息。
  assert.equal(compose.parseCapabilityCommand('/项目库 全部'), null);
  assert.equal(compose.parseCapabilityCommand('发布'), null);
});

test('技能显示名去掉来源前缀，只留最后一段', () => {
  assert.equal(compose.skillNameOf('pstack:arena'), 'arena');
  assert.equal(compose.skillNameOf('matt:engineering/ask-matt'), 'ask-matt');
  assert.equal(compose.skillNameOf('domain:software-engineering@1.0.0:skills/reliable-retries'), 'reliable-retries');
  assert.equal(compose.skillNameOf(''), '');
});

test('斜杠面板的内置命令：能单独执行，能被打字同一条命令分派接住', () => {
  const commands = compose.BUILTIN_COMMANDS;
  assert.ok(commands.length >= 6, String(commands.length));
  const ids = commands.map((command) => command.id);
  assert.equal(new Set(ids).size, ids.length, '内置命令 id 不能重复');
  for (const command of commands) {
    assert.ok(command.text.startsWith('/'), command.text);
    assert.ok(command.description.length >= 6, `${command.id} 缺说明`);
  }
  // 这几条必须真的能被命令分派认出来，否则点一行只会发出半句。
  assert.equal(compose.parseCapabilityCommand('/项目库').kind, 'library');
  assert.equal(compose.parseCapabilityCommand('/变化').kind, 'since');
  assert.equal(compose.parseCapabilityCommand('/监控').kind, 'monitor');
  assert.equal(compose.parseCapabilityCommand('/发布').confirm, false);
  assert.equal(compose.parseCapabilityCommand('/发布 确认').confirm, true);
});

test('/提炼经验：回执按结果分型，命令出现在内置命令里', () => {
  assert.ok(compose.BUILTIN_COMMANDS.some((command) => command.text === '/提炼经验'));

  const empty = compose.distillReply({ ok: true, attempted: 0 });
  assert.match(empty.text, /没有待提炼/u);

  const rejected = compose.distillReply({ ok: false, reason: '先选一个项目，再提炼经验' });
  assert.match(rejected.text, /先选一个项目/u);

  const done = compose.distillReply({
    ok: true,
    attempted: 2,
    created: 1,
    inferred: 1,
    failed: [{ recordId: 'r2', reason: '提取器失败' }],
    pending: 0,
    lessons: [{ phenomenon: '重试上限没有写进配置', verificationStatus: 'unverified' }]
  });
  assert.match(done.text, /提炼了 1 条经验/u);
  assert.deepEqual(done.blocks[0].rows[3], ['失败', '1 条']);
  assert.deepEqual(done.blocks[1].rows[0][0], '机制');
  assert.equal(done.blocks[1].title, '重试上限没有写进配置');
  assert.deepEqual(done.blocks[1].actions.map((action) => action.id), ['promote']);
});

test('提炼停止与失败分开表达，准备阶段停止不冒充没有待提炼记录', () => {
  const reply = compose.distillReply({ ok: true, canceled: true, attempted: 1, created: 0, pending: 1, failed: [{ recordId: 'r1', code: 'canceled', reason: '已停止' }] });
  assert.match(reply.text, /已停止提炼/u); assert.equal(new Map(reply.blocks[0].rows).get('失败'), '0 条');
  assert.equal(new Map(reply.blocks[0].rows).has('失败原因'), false); assert.equal(new Map(reply.blocks[0].rows).get('停止记录'), 'r1');
  const preparing = compose.distillReply({ ok: true, canceled: true, attempted: 0, created: 0, pending: 1, failed: [] });
  assert.match(preparing.text, /已停止/u); assert.doesNotMatch(preparing.text, /没有待提炼/u);
});

test('/经验：候选在前、经验在后，空库时给下一步', () => {
  const withData = compose.lessonsReply({
    pending: [{ id: 'p1', title: '重试上限', claim: '重试要有上限' }],
    lessons: [{ id: 'l1', phenomenon: '重试没上限', mechanism: 'm', countermeasure: 'c', verificationStatus: 'unverified' }]
  });
  assert.match(withData.text, /经验 \/ 知识 1 条/u);
  assert.match(withData.text, /待审核候选 1 条/u);
  assert.equal(withData.blocks[0].kind, 'candidate');
  assert.equal(withData.blocks[1].kind, 'lesson');
  assert.deepEqual(withData.blocks[0].actions.map((action) => action.id), ['approve', 'reject', 'cancel-experience']);
  assert.deepEqual(withData.blocks[1].actions.map((action) => action.id), ['promote']);

  const empty = compose.lessonsReply({});
  assert.match(empty.text, /还没有经验/u);
  assert.deepEqual(empty.blocks, []);

  const missing = compose.lessonsReply({ keyword: '缓存' });
  assert.match(missing.text, /没有匹配「缓存」/u);
});

test('/经验 出现在内置命令里', () => {
  assert.ok(compose.BUILTIN_COMMANDS.some((command) => command.text === '/经验'));
});

test('打完整条内置命令后回车：执行这一条，不被面板默认选中项抢走', () => {
  assert.equal(compose.isExactBuiltinCommand('/经验'), true);
  assert.equal(compose.isExactBuiltinCommand('  /发布 确认 '), true);
  assert.equal(compose.isExactBuiltinCommand('/经验 缓存'), false);
  assert.equal(compose.isExactBuiltinCommand('/不存在'), false);
  assert.equal(compose.isExactBuiltinCommand(''), false);

  const open = { slashOpen: true, slashCustomizing: false, itemCount: 2, atOpen: false, key: 'Enter' };
  assert.deepEqual(compose.composerKeyAction({ ...open, exactCommand: true }),
    { action: 'close-and-send', preventDefault: true });
  assert.deepEqual(compose.composerKeyAction({ ...open, exactCommand: false }),
    { action: 'invoke', preventDefault: true });
});

test('#111 项目库回复：计数与三个来源分组都在块里', () => {
  const reply = compose.libraryReply({
    project: { id: 'alpha', name: 'Alpha' },
    counts: { total: 3, verified: 1, observing: 2, profile: 1, diagrams: 0 },
    groups: [
      { key: 'experiences', count: 1, kinds: ['lesson'] },
      { key: 'domainKnowledge', count: 1, kinds: ['knowledge'] },
      { key: 'contributedKnowledge', count: 1, kinds: ['knowledge'] }
    ]
  });
  assert.match(reply.text, /Alpha/u);
  assert.equal(reply.blocks[0].type, 'kv');
  assert.deepEqual(reply.blocks[0].rows[0], ['条目', '3 条']);
  assert.equal(reply.blocks[1].type, 'table');
  assert.deepEqual(reply.blocks[1].rows[0], ['experiences', '1 条', 'lesson']);
});

test('#111 变化窗口：首次查看不写成「没有变化」，算不全要带原因', () => {
  const first = compose.sinceReply({
    status: 'ok',
    empty: false,
    counts: { total: 0 },
    watermark: { known: false },
    blocks: [],
    previousAt: '',
    checkedAt: '2026-01-02T00:00:00.000Z'
  });
  assert.match(first.text, /首次查看/u);
  assert.equal(first.text.includes('没有新变化'), false);

  const unknown = compose.sinceReply({
    status: 'unknown',
    counts: { total: 1 },
    watermark: { known: true },
    blocks: [{ key: 'commits', title: '提交', items: [{ id: 'c1' }] }],
    unknownText: '观察员事件读不到',
    previousAt: '2026-01-01T00:00:00.000Z',
    checkedAt: '2026-01-02T00:00:00.000Z'
  });
  assert.match(unknown.text, /算不全/u);
  assert.ok(unknown.blocks.some((block) => block.type === 'kv' && block.rows[0][1].includes('读不到')));
  assert.ok(unknown.blocks.some((block) => block.type === 'table' && block.rows[0][0] === '提交'));
});

test('变化回复列出真实提交、文件和未知历史，不再只有计数', () => {
  const reply = compose.sinceReply({
    status: 'unknown', watermark: { known: false }, counts: { total: 1 },
    blocks: [{ key: 'dirty', title: '未提交改动', items: [{ title: 'M src/retry.mjs', path: 'src/retry.mjs', status: 'M' }] }],
    unknown: { items: [{ category: 'commits', title: '修复最后一次重试', shortSha: 'a12b34cd', at: '2026-11-26T01:00:00Z' }] }
  });
  const body = JSON.stringify(reply);
  assert.match(body, /src\/retry.mjs/);
  assert.match(body, /修复最后一次重试/);
  assert.match(body, /无法判断新旧/);
});

test('候选审核卡完整展示正文、范围与证据，分页报总数而非隐瞒剩余', () => {
  const reply = compose.lessonsReply({ pendingTotal: 7, pending: [{
    id: 'full', title: '完整内容', content: '第一行\n第二行', scopeLabel: '仅项目：Alpha',
    evidenceText: 'run:1\n成功返回', sourceLabel: '来源经验', verificationLabel: '待验证',
    applicability: ['重试'], exceptions: ['无权限'], facts: ['200'], inferences: ['机制'], unknowns: ['边界未测']
  }] });
  const body = JSON.stringify(reply);
  for (const value of ['第一行', '第二行', '仅项目：Alpha', '成功返回', '无权限', '边界未测']) assert.ok(body.includes(value), value);
  assert.match(reply.text, /共 7 条/);
  assert.match(reply.text, /本次显示 1 条/);
});

test('多张最长正文候选分条保存，正文无损且每条低于块存储上限', () => {
  const content = '多行中文正文\n'.repeat(1000).slice(0, 8000);
  const blocks = Array.from({ length: 20 }, (_, i) => compose.candidateReviewBlock({ id: `p-${i}`, content,
    evidenceText: '证据'.repeat(20000), facts: ['事实'.repeat(20000)] }));
  const parts = compose.replyParts({ text: '共 20 条候选', blocks });
  assert.ok(parts.length > 1);
  assert.equal(parts.flatMap((part) => part.blocks).length, 20);
  for (const part of parts) {
    assert.ok(JSON.stringify(part.blocks).length < 64 * 1024);
    for (const block of part.blocks) assert.equal(block.rows[0][1], content);
  }
});

test('#111 发布回复：草稿要求再确认，发布后给版本与导出', () => {
  const draft = compose.publishReply({
    snapshot: { nextLabel: 'v3', draft: { generatedAt: '2026-01-02T00:00:00.000Z', counts: { total: 4 } } }
  });
  assert.match(draft.text, /\/发布 确认/u);
  assert.deepEqual(draft.blocks[0].rows[0], ['下一版', 'v3']);
  assert.deepEqual(draft.blocks[0].rows[3], ['确认', '/发布 确认']);

  const published = compose.publishReply({
    published: {
      version: 3,
      label: 'v3',
      publishedAt: '2026-01-02T00:00:00.000Z',
      export: { dir: 'D:/owner/exports/alpha/v3' },
      delivery: { status: 'sent', detail: '已发送飞书卡片' }
    }
  });
  assert.match(published.text, /v3/u);
  const rows = published.blocks[0].rows;
  assert.deepEqual(rows[0], ['版本', 'v3']);
  assert.deepEqual(rows[2], ['导出', 'D:/owner/exports/alpha/v3']);
  assert.deepEqual(rows[3], ['投递', '已发送飞书卡片']);
});

// ── 对话接到 Pi 只读会话：壳只调用，模型与工具面在主进程 ──────────────

test('普通消息走 companion.chat.ask，主进程有 chat-ask 通道与 PiChatService', () => {
  const composeSrc = fs.readFileSync(path.join(root, 'desktop/shell-compose.cjs'), 'utf8');
  assert.match(composeSrc, /window\.companion\?\.chat/u, '壳必须从主进程桥取模型接口');
  assert.match(composeSrc, /ask\(\{[\s\S]{0,120}projectId: context\.projectId[\s\S]{0,200}question:/u,
    '提问使用发送时冻结的项目范围，切换项目不改变原问题归属');
  const mainSrc = fs.readFileSync(path.join(root, 'desktop/main.cjs'), 'utf8');
  assert.match(mainSrc, /companion:chat-ask/u, '主进程要有 chat-ask 通道');
  assert.match(mainSrc, /PiChatService/u, '对话后端必须是只读 Pi 会话');
  const preloadSrc = fs.readFileSync(path.join(root, 'desktop/preload.cjs'), 'utf8');
  assert.match(preloadSrc, /chat: Object\.freeze\(\{[\s\S]*?companion:chat-ask/u, 'preload 要暴露 chat.ask');
});

// ── 写范围文案只有一处来源：顶栏的兜底不能和 writeScopeText 走散 ──────────

test('顶栏写范围的兜底文案与 writeScopeText 同源', () => {
  const { writeScopeText } = require('../src/global-write.mjs');
  const source = fs.readFileSync(path.join(root, 'desktop/shell-header.cjs'), 'utf8');
  const glob = writeScopeText({ viewProjectId: '' });
  const project = writeScopeText({ viewProjectId: 'alpha' });
  // 兜底只在 card-scope-host 还没执行时用（模块脚本晚于经典脚本），文案必须与判定模块一致；
  // 否则启动瞬间会出现一句和随后渲染结果不同的写范围，等于对用户说了两种话。
  assert.ok(
    source.includes(`label: viewProjectId ? '${project.label}' : '${glob.label}'`),
    '兜底文案与 writeScopeText 不一致'
  );
});

test('自然同步命令与英文别名都进入真实记忆同步，不落到风险样本',()=>{
 for(const command of ['/记忆同步','/同步','/sync']){assert.deepEqual(compose.parseCapabilityCommand(command),{kind:'memorySync',confirm:false});assert.equal(compose.isExactBuiltinCommand(command),true);}
 assert.ok(compose.BUILTIN_COMMANDS.some(command=>command.id==='记灵感'&&command.insert==='/记灵感 '));
});


test('已有经验回执不推断模型是否已经调用', () => {
  const reply = compose.distillReply({ ok: true, attempted: 1, created: 0, pending: 0, failed: [], lessons: [], skipped: [{ recordId: 'record:late', lessonId: 'first' }] });
  assert.match(reply.text, /未重复写入/u);
  assert.doesNotMatch(reply.text, /未.*调用模型/u);
  assert.ok(reply.blocks[0].rows.some(([key, value]) => key === '跳过已有' && value === '1 条'));
});


test('并发跳过结果仍能直接审阅已有经验，写入数保持为零', () => {
  const saved = { id: 'existing-first', phenomenon: '先完成的经验', mechanism: '', countermeasure: '先完成的对策', verificationStatus: 'inferred', unknowns: ['尚未验证'] };
  const reply = compose.distillReply({ ok: true, attempted: 1, created: 0, pending: 0, failed: [], lessons: [], existingLessons: [saved], skipped: [{ recordId: 'record:late', lessonId: saved.id }] });
  const card = reply.blocks.find(block => block.type === 'review');
  assert.equal(card.lessonId, saved.id); assert.equal(card.title, saved.phenomenon); assert.ok(card.actions.some(action => action.id === 'promote'));
  assert.match(card.note, /已保存经验/u); assert.ok(reply.blocks[0].rows.some(([key, value]) => key === '写入' && value === '0 条经验'));
});

test('经验召回卡保留引用版本，明确展示条件、例外与旧版本未知', () => {
  const item = { id: 'lesson-pinned', kind: 'lesson', title: '并发版本依据', content: '原始正文',
    ref: 'lesson:lesson-pinned@' + 'a'.repeat(64), referenceHash: 'a'.repeat(64),
    applicability: ['仅单进程'], exceptions: ['跨进程需独立互斥'], statusLabel: '推断', reason: '当前项目记录', matchReason: '命中', evidenceRefs: [] };
  const card = compose.lessonsReply({ memory: { items: [item] } }).blocks[0];
  assert.equal(card.expectedReferenceHash, item.referenceHash);
  assert.deepEqual(card.rows.find(row => row[0] === '适用条件'), ['适用条件', '仅单进程']);
  assert.deepEqual(card.rows.find(row => row[0] === '例外 / 边界'), ['例外 / 边界', '跨进程需独立互斥']);
  const legacy = compose.lessonsReply({ memory: { items: [{ ...item, referenceHash: undefined }] } }).blocks[0];
  assert.equal(legacy.expectedReferenceHash, '');
  assert.match(legacy.rows.find(row => row[0] === '引用版本 SHA-256')[1], /未保存版本/u);
});

test('本轮提炼与列表生成的新经验卡传递宿主版本，不被误认作无版本旧卡', () => {
  const lesson = { id: 'fresh-extraction', phenomenon: '同次闭环卡片', referenceHash: 'a'.repeat(64), verificationStatus: 'inferred' };
  const extracted = compose.distillReply({ ok: true, attempted: 1, created: 1, pending: 0, lessons: [lesson], failed: [], skipped: [] }).blocks.find(block => block.type === 'review');
  const listed = compose.lessonsReply({ lessons: [lesson] }).blocks.find(block => block.type === 'review');
  assert.equal(extracted.expectedReferenceHash, lesson.referenceHash); assert.equal(listed.expectedReferenceHash, lesson.referenceHash);
});
