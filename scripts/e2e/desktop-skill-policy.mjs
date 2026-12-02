// 真实 Electron/SDK/IPC/SQLite 的技能许可旅程；仅模型输出由本机协议夹具替代。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { OwnerStore } from '../../src/owner-store.mjs';
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { normalizeLesson } from '../../src/knowledge-loop/contracts.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { startApp, waitFor, capture, consoleErrors } from './lib/cdp.mjs';
import { startModelFixture, seedModelFixture } from './lib/model-fixture.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-skill-policy-ui-'));
const shots = path.resolve(process.env.SHOTS_DIR || '.verify/skill-policy'); fs.mkdirSync(shots, { recursive: true });
const executable = process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '';
const projectRoot = path.join(root, 'project'); const local = path.join(projectRoot, 'managed-skills');
const put = (name, text) => { const file = path.join(projectRoot, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
put('README.md', '普通项目文本，不含技能正文。');
const explicitName = 'policy-explicit-long-name-for-chinese-multiline-review';
put(`managed-skills/${explicitName}/SKILL.md`, '---\nname: 中文长名称技能：明确授权后才允许提供方法与适用边界\ndescription: 本机夹具，不能当作实际方法收益。\n---\nSECRET-EXPLICIT-BODY');
put('managed-skills/domain-modeling/SKILL.md', '---\nname: domain-modeling\ndescription: 隐式请求夹具\n---\nSECRET-IMPLICIT-BODY');
const helper = put(`managed-skills/${explicitName}/references/example.md`, 'SECRET-HELPER-BYPASS');
const userData = path.join(root, 'data'); fs.mkdirSync(userData);
const ownerDb = path.join(root, 'owner.sqlite'); const owner = new OwnerStore(ownerDb); const chats = new ChatSessionStore({ db: owner.db });
owner.registerProject({ id: 'policy', name: '技能权限验收：长中文项目名称与跨轮隔离', root: projectRoot, primaryDomain: 'software-engineering' });
const sessionId = chats.createSession({ projectId: 'policy', title: '实际技能权限与来源版本' }).id; chats.markOpened(sessionId);
// 两条推断夹具分别只匹配问题和传输身份，不能把技能名命中冒充相关经验。
const personal = new PersonalKnowledgeStore(path.join(root, 'knowledge.sqlite'));
for (const [id, phenomenon, countermeasure] of [
  ['query', '第一行中文问题', 'RECALL-QUESTION-MATCH'],
  ['transport', explicitName, 'RECALL-TRANSPORT-DISTRACTOR']
]) personal.recordLesson(normalizeLesson({ projectId: 'policy', sourceRecordId: `fixture:${id}`, phenomenon,
  mechanism: '', countermeasure, scope: { layer: 'project', projectId: 'policy', domainIds: [] },
  verificationStatus: 'inferred', evidenceRefs: [], unknowns: ['仅为检索回归夹具，不代表真实经验质量'] }));
const model = await startModelFixture(); const piHome = path.join(root, 'pi'); seedModelFixture(path.join(piHome, 'agent'), model.baseUrl);
fs.writeFileSync(path.join(userData, 'companion.json'), JSON.stringify({ model: 'fixture-local/check', gatewayUrl: 'http://127.0.0.1:1',
  pstackSkills: path.join(root, 'empty-pstack'), mattSkills: path.join(root, 'empty-matt'), chatSkills: ['domain-modeling'] }));
const calls = [
  { name: 'skill', args: { id: explicitName } },
  { name: 'skill', args: { id: 'domain-modeling', reason: '核对当前问题中的技能权限与来源术语' } },
  { name: 'read', args: { path: helper } },
  { name: 'grep', args: { pattern: 'SECRET', path: '.', literal: true } },
  { name: 'skill', args: { id: explicitName, resource: 'references/example.md' } }
];
model.setResponder(({ body, event }) => {
  const start = body.messages.findLastIndex(item => item.role === 'user');
  const done = body.messages.slice(start + 1).filter(item => item.role === 'tool').length;
  const next = calls[done];
  if (next) {
    event({ role: 'assistant', tool_calls: [{ index: 0, id: `policy-${done}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.args) } }] });
    event({}, 'tool_calls');
  } else { event({ role: 'assistant', content: '本机夹具已完成工具调用检查。结果只证明权限与记录路径，不表示真实模型理解或方法收益。' }); event({}, 'stop'); }
});
let app, p, passed = false; const checks = [];
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log('OK ' + label); };
const ev = code => p.evaluate(code);
const click = async selector => {
  const point = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('不可点击');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))throw Error('按钮被遮挡');return{x,y};})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
};
const send = async question => {
  const before = chats.getSession(sessionId).messages.length;
  await click('#input'); await ev("document.querySelector('#input').select()"); await p.send('Input.insertText', { text: question }); await click('#send');
  check('真实工具回合结束', await waitFor(p, `document.querySelector('#send').textContent==='发送'&&document.querySelectorAll('#messages .msg').length>=${before + 2}`, 25000));
  return chats.getSession(sessionId).messages.at(-1);
};
const toolResults = requests => {
  const messages = requests.at(-1).body.messages; const start = messages.findLastIndex(item => item.role === 'user');
  return messages.slice(start + 1).filter(item => item.role === 'tool').map(item => typeof item.content === 'string' ? item.content : JSON.stringify(item.content));
};
const shot = async (name, mode = 'implicit', edge = 'center') => {
  await ev(`(()=>{const node=[...document.querySelectorAll('.msg.agent .block')].findLast(e=>e.querySelector('summary')?.textContent.includes(${JSON.stringify(mode === 'explicit' ? '显式选择' : '隐式请求')}));if(!node)throw Error('缺少实际技能来源卡片');document.getElementById('policy-audit-target')?.removeAttribute('id');node.id='policy-audit-target';node.scrollIntoView({block:${JSON.stringify(edge)}});})()`);
  await capture(p, path.join(shots, name + '.png'));
  check(name + ' 无横向溢出', await ev("document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.block-kv dd')].every(e=>e.scrollWidth<=e.clientWidth+1)"));
};
try {
  app = await startApp({ executable, userData, ownerDb, knowledgeDb: path.join(root, 'knowledge.sqlite'), env: {
    OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: piHome, OWNER_AGENT_LOCAL_SKILLS_DIR: local, OWNER_AGENT_WATCH_DIR: path.join(root, 'watch')
  } }); p = app.panel;
  check('项目输入就绪', await waitFor(p, "!document.querySelector('#input').disabled&&document.querySelector('#projectToggle').dataset.scope==='policy'"));
  let before = model.requests.length; const plain = await send('检查普通提问时的技能权限');
  let results = toolResults(model.requests.slice(before));
  fs.writeFileSync(path.join(shots, 'tool-results.json'), JSON.stringify(results, null, 2));
  check('仅显式技能被真实 SDK 工具拒绝', results[0].includes('仅显式调用') && !results[0].includes('SECRET-EXPLICIT-BODY'));
  check('配置隐式技能可提供正文', results[1].includes('SECRET-IMPLICIT-BODY'));
  check('read 不能读取技能附属资料', !results[2].includes('SECRET-HELPER-BYPASS') && results[2].includes('许可'));
  check('递归 grep 没有绕过正文权限', !results[3].includes('SECRET-EXPLICIT-BODY') && !results[3].includes('SECRET-HELPER-BYPASS'));
  check('未授权时 skill 资料入口同样拒绝', results[4].includes('仅显式调用') && !results[4].includes('SECRET-HELPER-BYPASS'));
  const audit = plain.blocks.filter(item => item.title === '本轮提供的技能');
  check('仅记录实际提供的隐式技能', audit.length === 1 && new Map(audit[0].rows).get('调用方式').includes('隐式请求'));
  check('完整内容版本落入实际 SQLite 消息', /^[a-f\d]{64}$/u.test(new Map(audit[0].rows).get('版本 SHA-256')));
  await shot('01-implicit-light');
  const polluted = await ev(`window.companion.knowledge.recall(${JSON.stringify({projectId:'policy',query:`/skill:${explicitName} 第一行中文问题\n第二行保留条件与例外`})})`);
  check('夹具能实际暴露技能传输身份带来的无关命中', JSON.stringify(polluted).includes('RECALL-TRANSPORT-DISTRACTOR'));
  before = model.requests.length; const explicit = await send(`/${explicitName} 第一行中文问题\n第二行保留条件与例外`);
  const explicitInput = JSON.stringify(model.requests[before].body.messages);
  check('显式技能回合实际提供与问题相关的经验', explicitInput.includes('RECALL-QUESTION-MATCH'));
  check('显式技能传输身份不把无关经验带给模型', !explicitInput.includes('RECALL-TRANSPORT-DISTRACTOR'));
  results = toolResults(model.requests.slice(before));
  check('本轮显式正文由真实 SDK 提供', results[0].includes('SECRET-EXPLICIT-BODY'));
  check('显式也不能裸读附属资料绕过入口', !results[2].includes('SECRET-HELPER-BYPASS'));
  check('显式许可允许经 skill 读取配套文本', results[4].includes('SECRET-HELPER-BYPASS'));
  check('配套文本版本随来源持久保存', explicit.blocks.some(item => item.title === '本轮提供的技能' && new Map(item.rows).has('资料版本 SHA-256')));
  check('显式和隐式分别留痕', explicit.blocks.filter(item => item.title === '本轮提供的技能').length === 2);
  await shot('02-explicit-light', 'explicit');
  check('完整版本默认收起，减少阅读负担', await ev("!document.querySelector('#policy-audit-target details').open"));
  await ev("document.querySelector('#policy-audit-target').closest('.reply-details').id='policy-outer-details'");
  if(!await ev("document.querySelector('#policy-outer-details').open"))await click('#policy-outer-details > summary');
  await click('#policy-audit-target summary');
  check('可展开查看实际版本', await ev("document.querySelector('#policy-audit-target details').open"));
  check('鼠标操作后焦点位于详情标题', await ev("document.hasFocus()&&document.activeElement===document.querySelector('#policy-audit-target summary')"));
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
  check('键盘可收起详情', await ev("!document.querySelector('#policy-audit-target details').open"));
  await click('#policy-audit-target summary');
  await shot('03-explicit-expanded-light', 'explicit', 'start');
  await shot('04-explicit-expanded-bottom', 'explicit', 'end');
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await shot('05-explicit-dark', 'explicit', 'start');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 760, deviceScaleFactor: 1, mobile: false }); await shot('06-narrow-dark', 'explicit', 'start');
  await shot('07-narrow-detail-bottom', 'explicit', 'end');
  await p.send('Emulation.clearDeviceMetricsOverride');
  before = model.requests.length; await send('继续普通提问，本轮没有指定技能');
  const requests = model.requests.slice(before); results = toolResults(requests);
  check('下一轮显式技能重新拒绝', results[0].includes('仅显式调用'));
  check('重建的 SDK 上下文不含旧工具技能全文', !JSON.stringify(requests[0].body.messages).includes('SECRET-EXPLICIT-BODY'));
  check('没有项目文件被改写', fs.readFileSync(helper, 'utf8') === 'SECRET-HELPER-BYPASS');
  await shot('08-grant-revoked');
  check('首个渲染进程没有异常', consoleErrors(p).length === 0);
  const savedCount = chats.getSession(sessionId).messages.filter(item => item.blocks.some(block => block.title === '本轮提供的技能')).length;
  await app.stop(); app = await startApp({ executable, userData, ownerDb, knowledgeDb: path.join(root, 'knowledge.sqlite'), env: { OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: piHome, OWNER_AGENT_LOCAL_SKILLS_DIR: local, OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } }); p = app.panel;
  check('重启后实际来源记录可读', await waitFor(p, "document.querySelector('#messages').textContent.includes('版本 SHA-256')"));
  check('重启未重复追加审计消息', chats.getSession(sessionId).messages.filter(item => item.blocks.some(block => block.title === '本轮提供的技能')).length === savedCount);
  await shot('09-restarted-audit');
  check('重启渲染进程没有异常', consoleErrors(p).length === 0); passed = true;
} catch (error) { if (p) await capture(p, path.join(shots, 'failure.png')).catch(() => {}); throw error; }
finally {
  if (app) await app.stop(); await model.close(); owner.close(); personal.close();
  fs.writeFileSync(path.join(shots, 'result.json'), JSON.stringify({ passed, assertions: checks.length, checks, packaged: Boolean(executable), boundary: 'macOS real Electron/SDK/SQLite; local scripted model only; no semantic or Windows acceptance' }, null, 2));
  if (passed) fs.rmSync(root, { recursive: true, force: true });
}
