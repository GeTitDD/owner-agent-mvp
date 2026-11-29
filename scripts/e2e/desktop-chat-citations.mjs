// 文件引用走真实界面、IPC、SDK 与落库；仅本机固定模型回答，不读取个人项目或凭据。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { OwnerStore } from '../../src/owner-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { startApp, waitFor, capture, consoleErrors } from './lib/cdp.mjs';
import { startModelFixture, seedModelFixture } from './lib/model-fixture.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-chat-citations-'));
const shots = path.resolve(process.env.SHOTS_DIR || '.verify/chat-citations-desktop');
fs.mkdirSync(shots, { recursive: true });
const projectRoot = path.join(root, 'project'), userData = path.join(root, 'data');
fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true }); fs.mkdirSync(userData);
const longFile = 'src/long-file-reference-for-recovery-and-parallel-context.mjs';
fs.writeFileSync(path.join(projectRoot, 'src/retry.js'), 'export const attempts = 7;\n');
fs.writeFileSync(path.join(projectRoot, longFile), 'export const value = true;\n');
fs.writeFileSync(path.join(projectRoot, 'README.md'), '# 引用回归\n');
const ownerDb = path.join(root, 'owner.sqlite'), knowledgeDb = path.join(root, 'knowledge.sqlite');
const owner = new OwnerStore(ownerDb), chats = new ChatSessionStore({ db: owner.db });
owner.registerProject({ id: 'citations', name: '文件引用验收：长路径、多行中文与代码成员表达式', root: projectRoot });
const sessionId = chats.createSession({ projectId: 'citations', title: '核对引用路径、行号和缺失提示' }).id;
chats.markOpened(sessionId);
const fixture = await startModelFixture(), piHome = path.join(root, 'pi');
seedModelFixture(path.join(piHome, 'agent'), fixture.baseUrl);
fixture.setResponder(({ event }) => {
  event({ role: 'assistant', content: '结论：先判断 `state.workspace`、`global.fixture.researchCase.case_id`、`workspace.current?.runId` 和 `error.message`，它们是代码成员。\n\n文件依据：`src/retry.js:1`、`README.md`、`' + longFile + ':1`。另一个提到的文件 docs/missing.md 尚不存在。' });
  event({}, 'stop');
});
fs.writeFileSync(path.join(userData, 'companion.json'), JSON.stringify({ model: 'fixture-local/check', gatewayUrl: 'http://127.0.0.1:1', pstackSkills: path.join(root, 'empty'), mattSkills: path.join(root, 'empty') }));
const options = { executable: process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '', userData, ownerDb, knowledgeDb,
  env: { OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: piHome, OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } };
let app, panel, passed = false; const checks = [], screenshots = [];
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log('OK ' + name); };
const ev = code => panel.evaluate(code);
const shot = async name => {
  await ev("[...document.querySelectorAll('#messages .msg.agent *')].find(e=>e.textContent==='文件引用')?.scrollIntoView({block:'center'})");
  await capture(panel, path.join(shots, name + '.png')); screenshots.push(name + '.png');
  check(name + ' 无横向溢出', await ev('document.documentElement.scrollWidth<=innerWidth+1'));
};
const start = async () => { app = await startApp(options); panel = app.panel; check('应用就绪', await waitFor(panel, "!document.querySelector('#input').disabled")); };
try {
  await start();
  await ev("document.querySelector('#input').focus()");
  await panel.send('Input.insertText', { text: '请说明实现并引用文件。' });
  await ev("document.querySelector('#send').click()");
  check('真实 SDK 回复完成', await waitFor(panel, "document.querySelector('#send').textContent==='发送'&&document.querySelector('#messages').innerText.includes('文件引用')", 20000));
  const message = chats.getSession(sessionId).messages.findLast(row => row.role === 'assistant');
  const fileBlock = message.blocks.find(block => block.title === '文件引用');
  check('路径及行号随当前流的引用卡落库', fileBlock?.rows?.[0]?.[1] === 'src/retry.js:1、README.md、' + longFile + ':1');
  check('引用卡按路径和行号显示且没有对象占位', fileBlock.rows[0][1].includes('src/retry.js:1') && fileBlock.rows[0][1].includes('README.md') && !JSON.stringify(fileBlock).includes('[object Object]'));
  check('缺失提示仅含实际文件线索', fileBlock.rows.find(row => row[0] === '未找到')?.[1] === 'docs/missing.md');
  check('代码成员未出现在缺失文件警告', !message.text.includes('请谨慎采信：state.') && !message.text.includes('请谨慎采信：global.') && !message.text.includes('state.workspac、'));
  check('DOM 引用卡正常', await ev("document.querySelector('#messages').innerText.includes('src/retry.js:1')&&!document.querySelector('#messages').innerText.includes('[object Object]')"));
  await shot('01-file-citations');
  await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await panel.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 900, deviceScaleFactor: 1, mobile: false });
  await shot('02-dark-narrow-citations');
  check('长路径全部保存在可换行卡片中', await ev(`document.querySelector('#messages').innerText.includes(${JSON.stringify(longFile)})`));
  check('渲染无异常', consoleErrors(panel).length === 0);
  await app.stop(); app = null; await start();
  check('重启恢复路径与行号且不重调模型', await waitFor(panel, "document.querySelector('#messages').innerText.includes('src/retry.js:1')&&!document.querySelector('#messages').innerText.includes('[object Object]')") && fixture.requests.length === 1);
  await shot('03-restarted-citations');
  passed = true;
} catch (error) { if (panel) await capture(panel, path.join(shots, 'failure.png')).catch(() => {}); throw error; }
finally {
  if (app) { fs.writeFileSync(path.join(shots, 'electron.txt'), app.log.join('')); await app.stop(); }
  fs.writeFileSync(path.join(shots, 'result.json'), JSON.stringify({ passed, assertions: checks.length, checks, screenshots, packaged: Boolean(options.executable), providerCalls: 0, loopbackRequests: fixture.requests.length }, null, 2));
  await fixture.close(); owner.close(); if (passed) fs.rmSync(root, { recursive: true, force: true });
}
