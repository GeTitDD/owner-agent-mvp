// 长来源的真实布局回归：缓存原文必须先恢复，再恢复会话阅读位置。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { OwnerStore } from '../../src/owner-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { DevelopmentThreadStore } from '../../src/development-threads.mjs';
import { startApp, waitFor, capture, sleep } from './lib/cdp.mjs';

const repo = path.resolve(import.meta.dirname, '../..');
const shots = path.resolve(process.env.SHOTS_DIR || path.join(repo, '.verify/thread-reading'));
fs.mkdirSync(shots, { recursive: true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-thread-reading-'));
const userData = path.join(root, 'data'), projectRoot = path.join(root, '中文项目');
fs.mkdirSync(userData); fs.mkdirSync(projectRoot); execFileSync('git', ['init', '--quiet'], { cwd: projectRoot });
fs.writeFileSync(path.join(userData, 'companion.json'), JSON.stringify({ model: '', gatewayUrl: 'http://127.0.0.1:1' }));
const ownerDb = path.join(root, 'owner.sqlite'), owner = new OwnerStore(ownerDb);
owner.registerProject({ id: 'reading', name: '长来源阅读恢复', root: projectRoot, primaryDomain: 'software-engineering' });
const chats = new ChatSessionStore({ db: owner.db }), threads = new DevelopmentThreadStore({ db: owner.db, chats });
const thread = threads.create({ projectId: 'reading', title: '长原文的独立工作线', goal: '工程夹具：核对完整原文与阅读位置，不能当人类恢复结果。' });
const sessionId = thread.sessions[0].id, away = chats.createSession({ projectId: 'reading', title: '另一条独立会话' });
const body = Array.from({ length: 45 }, (_, index) => `第${index + 1}段：这是明确标注的工程夹具。保留来源、修订与适用条件；不要把本次布局检查当成真实语义收益或人工隔日恢复。`).join('\n\n');
chats.appendMessage({ sessionId, role: 'user', text: '工程夹具：请保留以下工作记录，供来源定位。' });
chats.appendMessage({ sessionId, role: 'assistant', text: body });
const sourceSeq = chats.getSession(sessionId).messages.findLast(message => message.role === 'assistant').seq;
chats.markOpened(sessionId);
const selector = `.thread-source[data-thread-source="${sourceSeq}"]`, checks = [], readings = [];
let app, panel, passed = false;
const evaluate = code => panel.evaluate(code);
const check = (label, value) => { assert(value, label); checks.push(label); console.log(`OK ${label}`); };
const select = async id => {
  await evaluate('document.querySelector("#sessionPopover").hidden&&document.querySelector("#sessionToggle").click()');
  await evaluate(`document.querySelector('.session-row[data-id="${id}"] [data-act="switch"]').click()`);
  check('会话切换就绪', await waitFor(panel, `document.querySelector('.session-row[data-id="${id}"]')?.dataset.current==='true'&&!document.querySelector('#input').disabled`));
  await evaluate('!document.querySelector("#sessionPopover").hidden&&document.querySelector("#sessionToggle").click()');
};
const anchor = `(()=>{const block=document.querySelector(${JSON.stringify(selector + ' blockquote')}),node=block.firstChild,index=node.textContent.indexOf('第26段');if(index<0)throw Error('尚无完整阅读锚');const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+4);const t=document.querySelector('#thread');return {range,t};})()`;
const measure = () => evaluate(`(()=>{const {range,t}=${anchor};return {scroll:t.scrollTop,offset:range.getBoundingClientRect().top-t.getBoundingClientRect().top,sourceOpen:document.querySelector(${JSON.stringify(selector)}).open,draft:document.querySelector('#input').value};})()`);
try {
  app = await startApp({ executable: process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '', userData, ownerDb,
    knowledgeDb: path.join(root, 'knowledge.sqlite'), showPanel: true,
    env: { OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: path.join(root, 'pi'), OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } });
  panel = app.panel; await panel.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (process.env.READING_VIEWPORT_WIDTH) {
    await panel.send('Emulation.setDeviceMetricsOverride', { width: Number(process.env.READING_VIEWPORT_WIDTH), height: 800, deviceScaleFactor: 1, mobile: false });
    await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  }
  check('输入就绪', await waitFor(panel, 'document.querySelector("#input")&&!document.querySelector("#input").disabled'));
  await evaluate(`(()=>{const e=document.querySelector('#input');e.value='/线程';e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#send').click();})()`);
  check('本地线程卡片就绪', await waitFor(panel, `document.querySelector('[data-thread-select="${thread.id}"]')&&!document.querySelector('#input').disabled`));
  await evaluate(`document.querySelector('[data-thread-select="${thread.id}"]').click()`);
  check('线程简报就绪', await waitFor(panel, `document.querySelector(${JSON.stringify(selector)})&&!document.querySelector('[data-thread-action=refresh]').disabled`));
  check('展开前只有有界节选', await evaluate(`!document.querySelector(${JSON.stringify(selector + ' blockquote')}).textContent.includes('第45段')`));
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).open=true`);
  check('明确展开后读取完整来源', await waitFor(panel, `document.querySelector(${JSON.stringify(selector + ' blockquote')})?.textContent.includes('第45段')`));
  await evaluate(`(()=>{const e=document.querySelector('#input');e.value='独立草稿：保留原文与当前位置';e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  check('草稿完成本地保存', await waitFor(panel, 'document.querySelector("#draftStatus").textContent.includes("已保存")'));
  await evaluate(`(()=>{const {range,t}=${anchor};t.scrollTop+=range.getBoundingClientRect().top-t.getBoundingClientRect().top-100;})()`); await sleep(100);
  const before = await measure(); readings.push({ phase: 'before', ...before }); await capture(panel, path.join(shots, '01-before.png'));
  await select(away.id); await select(sessionId);
  check('返回后原文仍展开且完整', await waitFor(panel, `document.querySelector(${JSON.stringify(selector)})?.open&&document.querySelector(${JSON.stringify(selector + ' blockquote')})?.textContent.includes('第45段')`)); await sleep(150);
  const after = await measure(); readings.push({ phase: 'after', ...after }); await capture(panel, path.join(shots, '02-after.png'));
  check(`长来源阅读位置保持，偏移 ${after.offset - before.offset}px`, Math.abs(after.offset - before.offset) < 3);
  check('草稿没有被另一会话覆盖', after.draft === before.draft);
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).open=false`); await sleep(50);
  await select(away.id); await select(sessionId);
  check('主动收起的来源不会自动展开', await waitFor(panel, `document.querySelector(${JSON.stringify(selector)})&&!document.querySelector(${JSON.stringify(selector)}).open`));
  check('收起后仍只渲染节选', await evaluate(`!document.querySelector(${JSON.stringify(selector + ' blockquote')}).textContent.includes('第45段')`));
  check('无渲染异常', !panel.events.some(event => event.method === 'Runtime.exceptionThrown'));
  passed = true;
} finally {
  if (app) { await app.stop(); fs.writeFileSync(path.join(shots, 'electron.txt'), app.log.join('')); }
  owner.close(); fs.writeFileSync(path.join(shots, 'result.json'), JSON.stringify({ passed, checks, readings, modelRequests: 0,
    viewportWidth: process.env.READING_VIEWPORT_WIDTH ? Number(process.env.READING_VIEWPORT_WIDTH) : 'native',
    boundary: '合成工程夹具、实际 Electron/IPC/SQLite；不代表人工质量、跨日或跨重启阅读状态。' }, null, 2) + '\n');
}
