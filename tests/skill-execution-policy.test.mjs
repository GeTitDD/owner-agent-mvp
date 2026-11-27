// 权限由真实宿主代码执行；不调用模型，不靠提示词断言代替工具边界。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createSkillTurn } from '../src/knowledge/skill-policy.mjs';
import { chatSkillRegistry } from '../src/knowledge/chat-catalog.mjs';
import { createChatProjectTools } from '../src/chat-project-tools.mjs';
import { PiChatService, createChatSessionFactory, createSkillTool, CHAT_TOOLS } from '../src/pi-chat.mjs';

const fixture = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-skill-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, content) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); return file; };
  const skills = ['implicit', 'explicit'].map(id => ({ id: `matt:${id}`, aliases: [id], origin: 'matt', path: put(`project/skills/${id}/SKILL.md`, `---\nname: ${id}\n---\nSECRET-${id}`) }));
  const project = { id: 'demo', root: path.join(root, 'project') };
  put('project/src/app.js', 'export const known = 42;\n第二行中文\n');
  put('project/skills/explicit/references/helper.md', 'SECRET-helper');
  put('outside.txt', 'SECRET-outside');
  return { root, put, project, skills };
};

test('未建立本轮许可时失败关闭；隐式集合外必须明确选择', async t => {
  const f = fixture(t);
  assert.equal((await createSkillTool({ skills: f.skills }).execute('a', { id: 'implicit', reason: '核对当前问题的领域术语' })).isError, true);
  const turn = createSkillTurn({ skills: f.skills, implicitIds: ['implicit'] });
  const tool = createSkillTool({ getTurn: () => turn });
  assert.equal((await tool.execute('b', { id: 'implicit', reason: '核对当前问题的领域术语' })).content[0].text, 'SECRET-implicit');
  const denied = await tool.execute('c', { id: 'explicit' });
  assert.equal(denied.isError, true); assert.match(denied.content[0].text, /仅显式调用/u);
  assert.equal(turn.records().length, 1); assert.equal(turn.records()[0].mode, 'implicit');
});

test('实际提供记录包含字节版本、来源与方式，重复读取不虚增；结束或取消即撤销', async t => {
  const f = fixture(t); const controller = new AbortController();
  const turn = createSkillTurn({ skills: f.skills, explicitId: 'explicit', signal: controller.signal });
  const tool = createSkillTool({ getTurn: () => turn });
  await tool.execute('a', { id: 'explicit' }); await tool.execute('b', { id: 'matt:explicit' });
  const [record] = turn.records(); assert.equal(turn.records().length, 1);
  assert.equal(record.version, createHash('sha256').update(fs.readFileSync(f.skills[1].path)).digest('hex'));
  assert.equal(record.source, 'matt'); assert.equal(record.mode, 'explicit');
  controller.abort(); assert.equal((await tool.execute('c', { id: 'explicit' })).isError, true);
  turn.close(); assert.throws(() => turn.provide('explicit'), /撤销/u);
});

test('同轮移除来源、修改正文或换路径均拒绝，不把刷新后的新正文冒充旧版本', async t => {
  const f = fixture(t); let skills = f.skills;
  const turn = createSkillTurn({ skills: () => skills, explicitId: 'explicit' });
  const tool = createSkillTool({ getTurn: () => turn });
  fs.writeFileSync(f.skills[1].path, 'MODIFIED');
  assert.equal((await tool.execute('a', { id: 'explicit' })).isError, true);
  skills = [f.skills[0]]; assert.equal((await tool.execute('b', { id: 'explicit' })).isError, true);
  skills = [f.skills[0], { ...f.skills[1], path: f.put('project/other/SKILL.md', 'MODIFIED') }];
  assert.equal((await tool.execute('c', { id: 'explicit' })).isError, true);
  assert.equal(turn.records().length, 0);
});

test('隐式请求必须提供选择理由；配套文本经同一许可并保留独立内容版本', t => {
  const f = fixture(t); const turn = createSkillTurn({ skills: f.skills, implicitIds: ['implicit'], explicitId: 'explicit' });
  assert.throws(() => turn.provide('implicit'), /reason/u);
  const provided = turn.provide('explicit', { resource: 'references/helper.md' });
  assert.equal(provided.body, 'SECRET-helper'); assert.equal(provided.resource, 'references/helper.md');
  assert.match(provided.resourceVersion, /^[a-f\d]{64}$/u);
  assert.equal(turn.records()[0].resourceVersion, provided.resourceVersion);
  for (const resource of ['../../domain-modeling/SKILL.md', '../../implicit/SKILL.md', path.join(f.root, 'outside.txt')]) assert.throws(() => turn.provide('explicit', { resource }));
  fs.symlinkSync(path.join(f.root, 'outside.txt'), path.join(path.dirname(f.skills[1].path), 'outside-link.md'));
  assert.throws(() => turn.provide('explicit', { resource: 'outside-link.md' }), /符号链接/u);
  turn.close(); assert.throws(() => turn.provide('explicit', { resource: 'references/helper.md' }), /撤销/u);
});

test('明确技能只授权一个来源，不授予其它显式技能或含糊别名', async t => {
  const f = fixture(t); const other = { ...f.skills[0], id: 'plugin:explicit', aliases: ['explicit'] };
  const turn = createSkillTurn({ skills: [...f.skills, other], explicitId: 'matt:explicit' });
  assert.equal(turn.provide('matt:explicit').body, 'SECRET-explicit');
  assert.throws(() => turn.provide('plugin:explicit'), /仅显式/u);
  assert.throws(() => turn.provide('explicit'), /没有这个/u);
});

test('Skill 的仅显式声明优先于隐式配置，目录和执行器使用同一声明', t => {
  const f = fixture(t);
  fs.writeFileSync(f.skills[0].path, '\uFEFF---\r\nname: implicit\r\ndisable-model-invocation: true\r\n---\r\n正文');
  const registry = chatSkillRegistry(f.skills); assert.equal(registry.skills[0].explicitOnly, true);
  const turn = createSkillTurn({ skills: registry.skills, implicitIds: ['matt:implicit'] });
  assert.throws(() => turn.provide('matt:implicit', { reason: '模型认为有用' }), /仅显式/u);
  assert.equal(createSkillTurn({ skills: registry.skills, explicitId: 'matt:implicit' }).provide('matt:implicit').body, '正文');
});

test('agents/openai.yaml 的调用限制同样执行；同轮更改声明要求重新选择', t => {
  const f = fixture(t); const file = f.put('project/skills/implicit/agents/openai.yaml', 'policy:\n  allow_implicit_invocation: false\n');
  assert.equal(chatSkillRegistry(f.skills).skills[0].explicitOnly, true);
  const turn = createSkillTurn({ skills: f.skills, implicitIds: ['implicit'] });
  assert.throws(() => turn.provide('implicit', { reason: '有用' }), /仅显式/u);
  fs.writeFileSync(file, 'policy:\n  allow_implicit_invocation: true\n');
  assert.throws(() => turn.provide('implicit', { reason: '有用' }), /已变化/u);
  const fresh = createSkillTurn({ skills: f.skills, implicitIds: ['implicit'] });
  assert.equal(fresh.provide('implicit', { reason: '有用' }).body, 'SECRET-implicit');
});

test('直接路径、绝对路径、递归 grep/find/ls 均不能绕过技能许可', async t => {
  const f = fixture(t); const turn = createSkillTurn({ skills: f.skills });
  const tools = Object.fromEntries(createChatProjectTools({ cwd: f.project.root, protectedPaths: () => turn.protectedPaths, check: turn.check }).map(tool => [tool.name, tool]));
  const run = (name, params) => tools[name].execute('test', params);
  for (const file of ['../outside.txt', path.join(f.root, 'outside.txt'), 'skills/explicit/SKILL.md', 'skills/explicit/references/helper.md', '//server/share', '~/.pi/agent/auth.json']) {
    const result = await run('read', { path: file }); assert.equal(result.isError, true, file); assert.doesNotMatch(JSON.stringify(result), /SECRET/u);
  }
  const read = await run('read', { path: 'src/app.js', offset: 2, limit: 1 }); assert.match(read.content[0].text, /2: 第二行中文/u);
  for (const name of ['grep', 'find', 'ls']) {
    const result = await run(name, { path: '.', pattern: name === 'find' ? '**/*' : 'SECRET', literal: true });
    assert.equal(result.isError, undefined, JSON.stringify(result)); assert.doesNotMatch(JSON.stringify(result), /SECRET-/u);
    const direct = await run(name, { path: 'skills/explicit', pattern: '*' }); assert.equal(direct.isError, true);
  }
  const search = await run('grep', { pattern: 'known\\s*=', path: 'src', context: 1 });
  assert.match(search.content[0].text, /src\/app.js:1: export const known = 42/u);
  const found = await run('find', { pattern: '**/*.js' }); assert.match(found.content[0].text, /src\/app.js/u);
});

test('技能的符号链接、目录别名、硬链接与普通外部链接均不可泄露正文', async t => {
  const f = fixture(t);
  fs.symlinkSync(f.skills[1].path, path.join(f.project.root, 'alias.md'));
  fs.symlinkSync(path.dirname(f.skills[1].path), path.join(f.project.root, 'alias-dir'), 'dir');
  fs.symlinkSync(path.join(f.root, 'outside.txt'), path.join(f.project.root, 'outside-link.txt'));
  fs.linkSync(f.skills[1].path, path.join(f.project.root, 'hard.md'));
  const tools = createChatProjectTools({ cwd: f.project.root, protectedPaths: () => f.skills.map(item => item.path) });
  const read = tools.find(item => item.name === 'read');
  for (const file of ['alias.md', 'alias-dir/references/helper.md', 'outside-link.txt', 'hard.md']) assert.equal((await read.execute('a', { path: file })).isError, true, file);
  const searched = await tools.find(item => item.name === 'grep').execute('b', { pattern: 'SECRET', literal: true });
  assert.doesNotMatch(JSON.stringify(searched), /SECRET-/u);
});

test('新增加的受管目录在下一工具调用即受保护，旧许可结束后文件工具也拒绝', async t => {
  const f = fixture(t); const turn = createSkillTurn({ skills: f.skills }); let extra = [];
  const read = createChatProjectTools({ cwd: f.project.root, check: turn.check, protectedPaths: () => [...turn.protectedPaths, ...extra] })[0];
  f.put('project/new/helper.md', 'NEW-CONTENT'); assert.match((await read.execute('a', { path: 'new/helper.md' })).content[0].text, /NEW-CONTENT/u);
  extra = [f.put('project/new/SKILL.md', 'NEW-SKILL')];
  assert.equal((await read.execute('b', { path: 'new/helper.md' })).isError, true);
  turn.close(); assert.equal((await read.execute('c', { path: 'src/app.js' })).isError, true);
});

test('文件过大、设备或 FIFO 不读取；搜索结果与文本分页明确标记截断', async t => {
  const f = fixture(t); f.put('project/big.txt', 'a'.repeat(2 * 1024 * 1024 + 1));
  f.put('project/lines.txt', 'matching\n'.repeat(300));
  const tools = Object.fromEntries(createChatProjectTools({ cwd: f.project.root }).map(tool => [tool.name, tool]));
  assert.equal((await tools.read.execute('a', { path: 'big.txt' })).isError, true);
  assert.match((await tools.read.execute('b', { path: 'lines.txt', limit: 2 })).content[0].text, /已截断/u);
  const search = await tools.grep.execute('c', { pattern: 'matching', literal: true, limit: 2 }); assert.equal(search.details.truncated, true);
  const controller = new AbortController(); controller.abort(); assert.equal((await tools.grep.execute('d', { pattern: 'matching' }, controller.signal)).isError, true);
});

test('恶意正则在独立线程超时终止，不挂住应用', async t => {
  const f = fixture(t); f.put('project/attack.txt', 'a'.repeat(20000) + '!');
  const grep = createChatProjectTools({ cwd: f.project.root }).find(tool => tool.name === 'grep');
  const result = await grep.execute('a', { path: 'attack.txt', pattern: '(a+)+$' });
  assert.equal(result.isError, true); assert.match(result.content[0].text, /超时/u);
});

test('递归搜索遵守根目录与嵌套忽略规则；缩小到子目录仍继承父规则', async t => {
  const f = fixture(t);
  f.put('project/.gitignore', '*.secret\ncache/\n'); f.put('project/src/.gitignore', 'private.txt\n!visible.secret\n');
  f.put('project/src/hidden.secret', 'HIDDEN-CREDENTIAL'); f.put('project/src/private.txt', 'HIDDEN-CREDENTIAL');
  f.put('project/src/visible.secret', 'VISIBLE-EXCEPTION'); f.put('project/cache/token.txt', 'HIDDEN-CREDENTIAL');
  const tools = createChatProjectTools({ cwd: f.project.root }); const find = tools.find(tool => tool.name === 'find'); const grep = tools.find(tool => tool.name === 'grep');
  for (const dir of ['.', 'src']) {
    const files = await find.execute('a', { path: dir, pattern: '**/*' });
    assert.doesNotMatch(JSON.stringify(files), /hidden\.secret|private\.txt|token\.txt/u);
    assert.match(JSON.stringify(files), /visible\.secret/u);
    const results = await grep.execute('b', { path: dir, pattern: 'HIDDEN-CREDENTIAL', literal: true });
    assert.doesNotMatch(JSON.stringify(results), /HIDDEN-CREDENTIAL/u);
  }
  fs.symlinkSync(path.join(f.root, 'outside.txt'), path.join(f.project.root, 'src', '.ignore'));
  const blocked = await grep.execute('c', { path: 'src', pattern: 'VISIBLE', literal: true });
  assert.doesNotMatch(JSON.stringify(blocked), /VISIBLE-EXCEPTION/u); assert.match(JSON.stringify(blocked), /截断/u);
});

test('生产 SDK 的 read 仍支持图片和文本；同一真实实现拒绝越界及技能路径', async t => {
  const f = fixture(t); const sdk = await import('@earendil-works/pi-coding-agent');
  f.put('project/pixel.png', fs.readFileSync(new URL('../desktop/tray.png', import.meta.url)));
  const read = createChatProjectTools({ cwd: f.project.root, sdk, protectedPaths: () => f.skills.map(item => item.path) })[0];
  const picture = await read.execute('a', { path: 'pixel.png' }); assert.ok(picture.content.some(item => item.type === 'image'), JSON.stringify(picture));
  const text = await read.execute('b', { path: 'src/app.js' }); assert.match(text.content[0].text, /known/u);
  assert.equal((await read.execute('c', { path: '../outside.txt' })).isError, true);
  assert.equal((await read.execute('d', { path: 'skills/explicit/references/helper.md' })).isError, true);
});

test('真实服务连续提问：显式许可不遗留，版本/隐式集合变化重建，稳定策略复用会话', async t => {
  const f = fixture(t); let created = 0; let disposed = 0; let turn;
  const service = new PiChatService({ model: 'fixture/local', skills: f.skills, implicitSkillIds: ['implicit'], sessionFactory: { async create() {
    created++; return { activeTools: () => [...CHAT_TOOLS], beginTurn: value => { turn = value; }, endTurn: () => {},
      prompt: async () => {}, getLastText: () => '回答', dispose: () => { disposed++; } };
  } } }); t.after(() => service.disposeAll());
  const ask = question => service.ask({ project: f.project, question, sessionId: 'one' });
  const explicit = await ask('/skill:explicit 检查'); assert.equal(explicit.skillUses[0].mode, 'explicit'); assert.equal(created, 1);
  const plain = await ask('继续'); assert.equal(plain.ok, true); assert.equal(created, 2); assert.equal(disposed, 1);
  assert.throws(() => turn.provide('explicit'), /撤销/u);
  await ask('再问'); assert.equal(created, 2);
  fs.writeFileSync(f.skills[0].path, 'CHANGED'); await ask('更新后'); assert.equal(created, 3);
  service.implicitIds = []; await ask('取消隐式'); assert.equal(created, 4);
});

test('工厂为原工具名注册受控实现；结束后不允许裸 SDK 工具访问', async t => {
  const f = fixture(t); let options;
  const sdk = { DefaultResourceLoader: class { async reload() {} }, SessionManager: { inMemory: () => ({}) },
    createAgentSession: async input => { options = input; return { session: { getActiveToolNames: () => [...CHAT_TOOLS], dispose() {} } }; } };
  const factory = createChatSessionFactory({ skills: f.skills, loadSdk: async () => sdk });
  const session = await factory.create({ cwd: f.project.root }); t.after(() => session.dispose());
  assert.deepEqual(options.customTools.map(tool => tool.name).sort(), [...CHAT_TOOLS].sort());
  const read = options.customTools.find(tool => tool.name === 'read');
  assert.equal((await read.execute('a', { path: 'src/app.js' })).isError, true);
  const turn = createSkillTurn({ skills: f.skills }); session.beginTurn(turn);
  assert.match((await read.execute('b', { path: 'src/app.js' })).content[0].text, /known/u);
  session.endTurn(); assert.equal((await read.execute('c', { path: 'src/app.js' })).isError, true);
});

test('界面失败回执也保留宿主技能审计，不把失败当正确执行', () => {
  const compose = createRequire(import.meta.url)('../desktop/shell-compose.cjs');
  const reply = compose.modelFailureReply({ answer: '失败', skillUses: [{ id: 'matt:test', source: 'matt', mode: 'explicit', reason: '本轮明确选择', version: 'a'.repeat(64) }] });
  const block = reply.blocks.find(item => item.title === '本轮提供的技能');
  assert.ok(block); assert.match(block.note, /不代表模型已正确执行/u); assert.equal(new Map(block.rows).get('版本 SHA-256'), 'a'.repeat(64));
});
