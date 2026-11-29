// 用真实产物和真实一分钟周期走主路径；与加速的失败/休眠夹具验收互补。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { OwnerStore } from '../../src/owner-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { MemoryWatermarkStore } from '../../src/memory/watermark.mjs';
import { startApp, waitFor, capture, consoleErrors } from './lib/cdp.mjs';

const repo = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2);
const appIndex = args.indexOf('--app');
const executable = appIndex >= 0 ? path.resolve(args[appIndex + 1]) : process.platform === 'darwin'
  ? path.join(repo, 'dist-companion/mac-arm64/Owner Companion.app/Contents/MacOS/Owner Companion')
  : path.join(repo, 'dist-companion/win-unpacked/Owner Companion.exe');
if (!fs.existsSync(executable)) throw new Error('缺少真实产物，请先构建或指定 --app');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'owner-packaged-ui-')));
const source = path.join(root, 'project'), userData = path.join(root, 'data'); fs.mkdirSync(source); fs.mkdirSync(userData);
const shots = path.resolve(process.env.SHOTS_DIR || path.join(repo, '.verify', 'packaged-observer-ui', process.platform));
fs.mkdirSync(shots, { recursive: true }); fs.rmSync(path.join(shots, 'failure.png'), { force: true });
const git = (args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' });
const commit = (title) => git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '--quiet', '-m', title]);
git(['init', '--quiet']); commit('打包观察基线');
const ownerDb = path.join(root, 'owner.sqlite'), knowledgeDb = path.join(root, 'knowledge.sqlite');
const owner = new OwnerStore(ownerDb), chats = new ChatSessionStore({ db: owner.db }), human = new MemoryWatermarkStore({ db: owner.db });
owner.registerProject({ id: 'packaged', name: '打包应用：中文长名称项目与真实分钟调度', root: source });
const session = chats.createSession({ title: '全局定位' }); chats.markOpened(session.id);
chats.saveDraft({ id: session.id, text: '真实打包主路径保留未发送草稿', projectId: '' });
const OLD = '2026-01-01T00:00:00.000Z'; human.put('packaged', OLD);
const options = { executable, userData, ownerDb, knowledgeDb, showPanel: true,
  env: { OWNER_AGENT_CHAT_FAKE: '1', OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } };
const area = '[data-observation-project="packaged"]', checks = []; let app, p, passed = false, latencyMs = null;
const check = (label, condition) => { assert.ok(condition, label); checks.push(label); console.log('OK ' + label); };
const click = async (selector) => {
  assert.ok(await waitFor(p, `!!document.querySelector(${JSON.stringify(selector)})&&!document.querySelector(${JSON.stringify(selector)}).disabled`), '等待可操作按钮');
  const point = await p.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
};
const state = (value) => waitFor(p, `document.querySelector('${area}')?.dataset.state===${JSON.stringify(value)}`);
const shot = async (name) => {
  await p.evaluate(`document.querySelector('${area}')?.scrollIntoView({block:'center'})`);
  await capture(p, path.join(shots, name + '.png'));
  check(name + ' 无横向溢出', await p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'));
};
try {
  app = await startApp(options); p = app.panel;
  await p.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  check('产物显示明确的逐项目观察入口', await state('off')); await shot('01-before-consent');
  await click(`${area} [data-observe-action="enable"]`); check('产物首次观察成功', await state('ready'));
  const producedAt = Date.now(); commit('真实一分钟周期自动观察的新提交');
  check('没有加速时钟也能自动读到新提交', await waitFor(p, `document.querySelector('${area}').textContent.includes('真实一分钟周期自动观察的新提交')`, 125000));
  latencyMs = Date.now() - producedAt; check('真实小仓库更新延迟在两分钟内', latencyMs <= 120000); await shot('02-real-minute-update');
  fs.renameSync(path.join(source, '.git'), path.join(source, '.git-held'));
  await click(`${area} [data-observe-action="retry"]`); check('产物失败时说明原因并保留成功资料', await state('error'));
  check('失败后旧成功简报仍在', await p.evaluate(`document.querySelector('${area}').textContent.includes('真实一分钟周期自动观察的新提交')`));
  await shot('03-error-preserves-facts'); fs.renameSync(path.join(source, '.git-held'), path.join(source, '.git'));
  await click(`${area} [data-observe-action="retry"]`); check('产物可从真实 Git 故障中恢复', await state('ready'));
  await click(`${area} [data-observe-action="pause"]`); check('产物可暂停', await state('paused')); await shot('04-paused');
  check('全过程未改人的已读水位或草稿', human.get('packaged').at === OLD && chats.getDraft({ id: session.id }).text === '真实打包主路径保留未发送草稿');
  check('产物渲染控制台无异常', consoleErrors(p).length === 0);
  await app.stop(); app = await startApp(options); p = app.panel;
  await p.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  check('产物重启保留暂停和成功资料', await state('paused') && await p.evaluate(`document.querySelector('${area}').textContent.includes('真实一分钟周期自动观察的新提交')`));
  await shot('05-restarted'); check('项目没有应用新增文件', git(['status', '--porcelain']) === ''); passed = true;
} catch (error) { if (p) await capture(p, path.join(shots, 'failure.png')).catch(() => {}); throw error; }
finally {
  if (app) { fs.writeFileSync(path.join(shots, 'electron.log'), app.log.join('')); await app.stop(); }
  fs.writeFileSync(path.join(shots, 'acceptance.json'), JSON.stringify({ passed, checks, platform: process.platform,
    scheduler: '真实 60000ms 周期；未注入调度、Git、数据库或 IPC 替身', latencyMs,
    coverage: '真实产物主路径；不代替真实系统休眠、Windows 人工使用或三工作日验证',
    screenshots: fs.readdirSync(shots).filter((name) => name.endsWith('.png')) }, null, 2)); owner.close();
  console.log('Evidence ' + shots);
}
