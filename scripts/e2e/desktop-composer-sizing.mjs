// 输入区实际布局回归：空占位、多行草稿、技能切换和窄窗，不发送模型请求。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { OwnerStore } from '../../src/owner-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { startApp, waitFor, capture } from './lib/cdp.mjs';

const repo = path.resolve(import.meta.dirname, '../..');
const shots = path.resolve(process.env.SHOTS_DIR || path.join(repo, '.verify/composer-sizing'));
fs.mkdirSync(shots, { recursive: true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-composer-sizing-'));
const userData = path.join(root, 'data'); fs.mkdirSync(userData);
fs.writeFileSync(path.join(userData, 'companion.json'), JSON.stringify({ model: '', gatewayUrl: 'http://127.0.0.1:1' }));
const projectRoot = path.join(root, '中文项目'); fs.mkdirSync(projectRoot);
execFileSync('git', ['init', '--quiet'], { cwd: projectRoot });
const ownerDb = path.join(root, 'owner.sqlite'), owner = new OwnerStore(ownerDb);
owner.registerProject({ id: 'sizing', root: projectRoot, name: '中文长项目名称：窄窗口输入布局验收', primaryDomain: 'software-engineering' });
const chats = new ChatSessionStore({ db: owner.db });
const project = chats.createSession({ projectId: 'sizing', title: '项目独立草稿' });
const global = chats.createSession({ title: '全局独立草稿' }); chats.markOpened(global.id);
const checks = [], metrics = []; let app, panel, passed = false;
const check = (name, condition) => { assert(condition, name); checks.push(name); console.log(`OK ${name}`); };
const evaluate = (code) => panel.evaluate(code);
const click = async (selector) => {
  const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('控件不可用');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('控件不可见');return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await panel.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
};
const measure = () => evaluate(`(()=>{const e=document.querySelector('#input');return {value:e.value,placeholder:e.placeholder,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,height:e.getBoundingClientRect().height,scrollTop:e.scrollTop,selection:[e.selectionStart,e.selectionEnd],focused:document.activeElement===e,width:innerWidth};})()`);
const fits = async (name) => {
  check(name, await waitFor(panel, `(()=>{const e=document.querySelector('#input');return e.clientHeight>0&&e.scrollHeight<=e.clientHeight+1;})()`, 10000));
  metrics.push({ name, ...await measure() });
};
const width = async (value) => {
  await panel.send('Emulation.setDeviceMetricsOverride', { width: value, height: 800, deviceScaleFactor: 1, mobile: false });
  check(`窗口宽度 ${value}`, await waitFor(panel, `innerWidth===${value}`));
};
const fill = async (value) => {
  await evaluate(`(()=>{const e=document.querySelector('#input');e.value=${JSON.stringify(value)};e.dispatchEvent(new InputEvent('input',{bubbles:true}));e.focus();})()`);
};
const select = async (id) => {
  if (await evaluate('document.querySelector("#sessionPopover").hidden')) await click('#sessionToggle');
  await click(`.session-row[data-id="${id}"] [data-act="switch"]`);
  check('切换后的会话与输入已就绪', await waitFor(panel, `document.querySelector('.session-row[data-id="${id}"]')?.dataset.current==='true'&&!document.querySelector('#input').disabled`));
  if (!await evaluate('document.querySelector("#sessionPopover").hidden')) await click('#sessionToggle');
};
try {
  app = await startApp({ executable: process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '', userData, ownerDb,
    knowledgeDb: path.join(root, 'knowledge.sqlite'), showPanel: true,
    env: { OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: path.join(root, 'pi'), OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } });
  panel = app.panel;
  // 离屏产物也按前台输入处理，避免后台窗口节流让 resize 事件晚于检查期限。
  await panel.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  check('无模型启动且输入可用', await waitFor(panel, 'document.querySelector("#input")&&!document.querySelector("#input").disabled'));
  await width(640); await fits('宽窗全局占位完整');
  await width(360); await fits('窄窗全局占位完整');
  await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await capture(panel, path.join(shots, '01-global-dark-360.png'));
  await width(640);
  check('宽窗不保留窄窗空行', await waitFor(panel, 'document.querySelector("#input").getBoundingClientRect().height<=38', 10000));
  await fits('放宽后占位完整且输入框收回');
  await width(360);
  const shortDraft = '第一行中文🙂\n第二行保留理由\n第三行待判断';
  await fill(shortDraft); await fits('三行中文草稿完整');
  await evaluate('document.querySelector("#input").setSelectionRange(3,9)');
  const before = await measure(); await width(640); await fits('缩放保留中文草稿');
  const after = await measure(); check('缩放不改正文、选区或焦点', before.value === after.value && JSON.stringify(before.selection) === JSON.stringify(after.selection) && after.focused);
  await select(project.id); await fits('项目空占位完整');
  await fill('项目独立草稿\n不要与全局混淆'); await fits('项目多行草稿完整');
  await select(global.id); check('切回全局恢复原草稿', await waitFor(panel, `document.querySelector('#input').value===${JSON.stringify(shortDraft)}`));
  await width(360); await fits('全局恢复后按窄窗撑高');
  const longDraft = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 行中文草稿`).join('\n');
  await fill(longDraft); const long = await measure();
  check('长草稿保持高度上限与内部滚动', long.height <= 84 && long.scrollHeight > long.clientHeight && long.value === longDraft);
  await capture(panel, path.join(shots, '02-long-draft-dark-360.png'));
  await fill('/'); check('技能菜单可用', await waitFor(panel, 'document.querySelector("#skillList .slash-item[data-kind=skill]")&&!document.querySelector("#skillPanel").hidden'));
  await click('#skillList .slash-item[data-kind=skill]');
  check('技能选择改变占位但不发送', await waitFor(panel, '!document.querySelector("#skillChip").hidden&&document.querySelector("#input").value===""'));
  await fits('技能短占位完整');
  check('技能短占位不保留长占位空行', await waitFor(panel, 'document.querySelector("#input").getBoundingClientRect().height<=38', 10000));
  await click('#skillChipClear'); await fits('取消技能恢复全局长占位并撑高');
  await select(project.id); check('项目草稿未被全局或技能覆盖', await waitFor(panel, 'document.querySelector("#input").value==="项目独立草稿\\n不要与全局混淆"')); await fits('项目草稿窄窗恢复完整');
  await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await capture(panel, path.join(shots, '03-project-light-360.png'));
  check('页面无横向溢出', await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));
  check('无渲染异常', !panel.events.some(event => event.method === 'Runtime.exceptionThrown'));
  passed = true;
} catch (error) { if (panel) { metrics.push({ failure: String(error), ...await measure() }); await capture(panel, path.join(shots, 'failure.png')); } throw error; }
finally {
  if (app) { await app.stop(); fs.writeFileSync(path.join(shots, 'electron.txt'), app.log.join('')); }
  owner.close();
  fs.writeFileSync(path.join(shots, 'result.json'), JSON.stringify({ passed, checks, metrics, modelConfigured: false, modelRequests: 0, packagedExecutable: process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '', fixtureBoundary: '独立临时项目/会话；不调用模型，真实 Electron、IPC 与 SQLite；不代表操作系统输入法或 Windows 人工验收。' }, null, 2) + '\n');
}
