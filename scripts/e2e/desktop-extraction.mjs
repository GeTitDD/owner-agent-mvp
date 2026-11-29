// 真实 Electron、SDK、IPC 与 SQLite；三项目都是临时夹具，不是阶段 4 的真实语义评测。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { OwnerStore } from '../../src/owner-store.mjs';
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { normalizeLesson } from '../../src/knowledge-loop/contracts.mjs';
import { listExecutionRecords } from '../../src/knowledge-loop/execution-records.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { createPassingProject } from '../knowledge-loop/fixtures.mjs';
import { startApp, waitFor, capture, consoleErrors } from './lib/cdp.mjs';
import { startModelFixture, seedModelFixture } from './lib/model-fixture.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-extraction-ui-'));
const shots = path.resolve(process.env.SHOTS_DIR || '.verify/extraction'); fs.mkdirSync(shots, { recursive: true });
const userData = path.join(root, 'data'); fs.mkdirSync(userData);
const ownerDb = path.join(root, 'owner.sqlite'), knowledgeDb = path.join(root, 'knowledge.sqlite');
const owner = new OwnerStore(ownerDb), personal = new PersonalKnowledgeStore(knowledgeDb), chats = new ChatSessionStore({ db: owner.db });
const seeded = {};
for (const id of ['a', 'b', 'c', 'd']) seeded[id] = createPassingProject({ store: owner, root: path.join(root, 'project-' + id), projectId: id,
  name: `提炼流程验收 ${id}：长中文项目名称与适用条件、例外和来源版本` });
const session = chats.createSession({ projectId: 'a', title: '声明式提炼与重试' }).id; chats.markOpened(session);
const model = await startModelFixture(); const piHome = path.join(root, 'pi'); seedModelFixture(path.join(piHome, 'agent'), model.baseUrl);
const config = { model: '', projectId: 'a', gatewayUrl: 'http://127.0.0.1:1', pstackSkills: path.join(root, 'empty-pstack'), mattSkills: path.join(root, 'empty-matt') };
const writeConfig = () => fs.writeFileSync(path.join(userData, 'companion.json'), JSON.stringify(config)); writeConfig();
let mode = 'valid'; let release = null;
model.setResponder(async ({ body, event, isClosed }) => {
  const message = body.messages.findLast(item => item.role === 'user');
  const prompt = typeof message.content === 'string' ? message.content : message.content.map(item => item.text || '').join('\n');
  const input = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"record":')));
  const scenario = mode;
  if (scenario === 'slow' || scenario === 'source-change') await new Promise(resolve => { release = resolve; });
  if (isClosed()) return;
  const output = { phenomenon: '重试逻辑变更需要边界核对', mechanism: '', countermeasure: '变更后复跑边界测试，核对真实运行结果再决定是否沿用',
    applicability: ['可重复的有界重试逻辑变更'], exceptions: ['非幂等写入不能直接套用重试策略'], evidenceRefs: [input.evidence[0].ref],
    facts: [`本项目记录的测试状态为 ${input.record.testStatus}`], inferences: [], unknowns: ['机制与实际复用收益尚未独立验证'] };
  if (scenario === 'forged') output.evidenceRefs = ['sandbox:another-project-secret'];
  const text = scenario === 'malformed' ? '说明\n```json\n' + JSON.stringify(output) + '\n```' : JSON.stringify(output);
  event({ role: 'assistant', content: text }); event({}, 'stop');
});
const options = { executable: process.env.OWNER_AGENT_PACKAGED_EXECUTABLE || '', userData, ownerDb, knowledgeDb,
  env: { OWNER_AGENT_CHAT_FAKE: '0', OWNER_AGENT_PI_HOME: piHome, OWNER_AGENT_WATCH_DIR: path.join(root, 'watch') } };
let app, p, passed = false; const checks = []; const screenshots = [];
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log('OK ' + name); };
const ev = code => p.evaluate(code);
const click = async selector => {
  const point = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||!e.getClientRects().length)throw Error('不可点击 '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))throw Error('被遮挡');return{x,y};})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
};
const fill = async (text, selector = '#input') => { await click(selector); await ev(`document.querySelector(${JSON.stringify(selector)}).select()`); await p.send('Input.insertText', { text }); };
const ready = () => waitFor(p, "!document.querySelector('#input').disabled");
const start = async () => { app = await startApp(options); p = app.panel; check('应用输入就绪', await ready()); };
const scope = async id => { await click('#projectToggle'); await click(`#projectList .project-name[data-project="${id}"]`); check('进入项目 ' + (id || '全局'), await waitFor(p, `document.querySelector('#projectToggle').dataset.scope===${JSON.stringify(id || 'global')}&&!document.querySelector('#input').disabled`)); };
const begin = async () => {
  const before = await ev("document.querySelectorAll('#messages .msg').length"); await fill('/提炼经验 1'); await click('#send'); return before;
};
const finished = before => waitFor(p, `document.querySelector('#send').textContent==='发送'&&document.querySelectorAll('#messages .msg').length>=${before + 2}`, 20000);
const send = async () => { const before = await begin(); check('本轮提炼完成或明确失败', await finished(before)); };
const shot = async (name, selector = '.msg.agent:last-child', edge = 'start') => {
  await ev(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:${JSON.stringify(edge)}})`);
  await capture(p, path.join(shots, name + '.png')); screenshots.push(name + '.png');
  check(name + ' 无横向溢出', await ev("document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.block-kv dd')].every(e=>e.scrollWidth<=e.clientWidth+1)"));
};
const noLessons = () => personal.listLessons().length === 0;
const waitGate = async () => { const deadline=Date.now()+10000; while(!release&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20)); check('实际模型响应处于等待中', typeof release==='function'); };
try {
  await start();
  await scope(''); await send();
  check('全局不能借配置中的旧项目回退写入', await ev("document.querySelector('#messages').textContent.includes('明确选择')") && noLessons() && model.requests.length === 0);
  await shot('01-global-rejected'); await scope('a'); await send();
  check('未配置模型不创建请求或草稿', await ev("document.querySelector('#messages').textContent.includes('尚未配置模型')") && noLessons() && model.requests.length === 0);
  check('失败后命令可直接重试', await ev("document.querySelector('#input').value==='/提炼经验 1'")); await shot('02-no-model');
  await app.stop(); config.model = 'fixture-local/check'; writeConfig(); await start();
  mode = 'malformed'; await send();
  check('带说明与围栏的输出明确失败，不写半截经验', noLessons() && await ev("document.querySelector('#messages').textContent.includes('唯一 JSON')")); await shot('03-malformed-output');
  mode = 'forged'; await send();
  check('伪造证据编号被拒绝，仍可重试', noLessons() && await ev("document.querySelector('#messages').textContent.includes('未展示')")); await shot('04-forged-reference');
  mode = 'slow'; let before = await begin();
  check('加载时显示实际方法、项目和停止入口', await waitFor(p, "document.querySelector('.is-streaming')?.textContent.includes('正在使用')&&document.querySelector('#send').textContent==='停止'"));
  await waitGate();
  const count = model.requests.length;
  const busy = await ev("window.companion.knowledge.distill({projectId:'a',turnId:'parallel-check'})");
  check('同项目并行调用不新增模型请求', busy.ok === false && model.requests.length === count);
  await shot('05-loading-method', '.is-streaming');
  await scope('b'); await fill('项目 b 的独立草稿，不能进入项目 a 的提炼');
  check('提炼时切换项目不显示另一项目的进度正文', !await ev("document.querySelector('#messages').textContent.includes('正在使用')"));
  await shot('05b-other-project-draft'); await scope('a');
  check('回到原项目仍能停止且没有串入另一项目草稿', await ev("document.querySelector('#send').textContent==='停止'&&!document.querySelector('#input').value.includes('项目 b')"));
  await fill('停止后仍要保留的多行新草稿\n第二行'); await click('#send');
  check('停止后回到可操作状态', await finished(before)); release(); release = null;
  check('停止不写迟到结果，保留新草稿', noLessons() && await ev("document.querySelector('#input').value.includes('第二行')&&document.querySelector('#messages').textContent.includes('已停止提炼')")); await shot('06-canceled-keeps-draft');
  await scope('b'); check('另一项目草稿在停止后仍完整恢复', await ev("document.querySelector('#input').value==='项目 b 的独立草稿，不能进入项目 a 的提炼'")); await scope('a');
  mode = 'source-change'; before = await begin();
  check('第二轮实际模型请求已开始', await waitFor(p, "document.querySelector('.is-streaming')?.textContent.includes('正在使用')"));
  await waitGate();
  owner.db.prepare('UPDATE owner_sandbox_runs SET test_status=? WHERE id=?').run('fail', seeded.a.runId); release(); release = null;
  check('来源变化的请求收尾', await finished(before));
  check('旧结果没有覆盖变化后的证据', noLessons() && await ev("document.querySelector('#messages').textContent.includes('证据已变化')")); await shot('07-stale-source');
  owner.db.prepare('UPDATE owner_sandbox_runs SET test_status=? WHERE id=?').run('pass', seeded.a.runId);
  mode = 'valid'; await send();
  const a = personal.listLessons({ projectId: 'a' })[0];
  check('真实提炼链写入完整项目草稿和方法收据', a && a.extractions?.[0]?.skill.id === 'pstack:principle-prove-it-works' && a.scope.projectId === 'a' && a.verificationStatus === 'unverified');
  check('条件与例外没有丢失', a.applicability[0].includes('有界重试') && a.exceptions[0].includes('非幂等'));
  check('没有自动成为正式知识', personal.list().length === 0);
  await shot('08-success-lesson', '.msg.agent:last-child [data-block="review"]');
  await ev("(()=>{const e=[...document.querySelectorAll('.msg.agent .block')].findLast(e=>e.textContent.includes('本次实际提炼来源')&&e.querySelector('summary'));e.id='extraction-source';})()");
  await click('#extraction-source summary'); await shot('09-source-version', '#extraction-source');
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await shot('10-source-dark', '#extraction-source');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 820, deviceScaleFactor: 1, mobile: false }); await shot('11-narrow-source', '#extraction-source');
  await p.send('Emulation.clearDeviceMetricsOverride'); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await click('.msg.agent:last-child [data-review-action="promote"]');
  check('审阅表单保留模型给出的适用与例外', await waitFor(p, "document.querySelector('[data-experience-field=applicability]')?.value.includes('有界重试')&&document.querySelector('[data-experience-field=exceptions]')?.value.includes('非幂等')"));
  await shot('12-review-boundaries', '[data-experience-field="applicability"]');
  await click('[data-review-action="cancel-experience"]');
  check('取消审阅不写正式知识', personal.list().length === 0);
  const previousRequests = model.requests.length; await send();
  check('重复命令无重复模型请求或重复入库', model.requests.length === previousRequests && personal.listLessons({ projectId: 'a' }).length === 1);
  for (const id of ['b', 'c']) { await scope(id); await send(); check('项目 ' + id + ' 独立保存经验', personal.listLessons({ projectId: id }).length === 1); }
  const all = personal.listLessons();
  check('相同现象按三个夹具项目分别成行', all.length === 3 && new Set(all.map(item => item.id)).size === 3 && all.every(item => item.extractions.every(receipt => receipt.projectId === item.projectId)));
  await scope('d'); mode = 'slow'; const peerBefore = await begin(); await waitGate();
  check('并发保存时真实模型请求仍在途', await ev("document.querySelector('#send').textContent==='停止'"));
  await shot('12b-peer-loading', '.is-streaming');
  const peerCalls = model.requests.length;
  const peerRecord = listExecutionRecords({ ownerStore: owner, projectId: 'd' }).records[0];
  assert.ok(peerRecord, '项目 D 必须有真实投影的执行记录');
  // 当前脚本与 Electron 主进程不同；仅在临时验收数据库模拟另一轮先完成的保存。
  const peerWinner = personal.recordLessonOrDispute(normalizeLesson({ projectId: 'd', sourceRecordId: peerRecord.id,
    phenomenon: '重试逻辑变更需要边界核对', mechanism: '', countermeasure: '另一进程先保存的对策',
    applicability: ['先完成版本的条件'], exceptions: ['迟到解释不能覆盖首个结果'],
    scope: { layer: 'project', projectId: 'd', domainIds: [] }, verificationStatus: 'inferred', evidenceRefs: [],
    unknowns: ['跨进程回执夹具，机制与收益未验证'], extractor: 'fixture-peer-writer' }));
  check('另一进程能在模型等待时保存同一来源', personal.getLesson(peerWinner.id).countermeasure === '另一进程先保存的对策');
  release(); release = null; mode = 'valid';
  check('迟到提炼按已有结果收尾', await finished(peerBefore));
  check('迟到结果不重复写入或覆盖首个内容', personal.getLesson(peerWinner.id).payloadHash === peerWinner.payloadHash && personal.listLessons({ projectId: 'd' }).length === 1);
  check('回执显示跳过且不否认实际模型调用', model.requests.length === peerCalls && await ev("document.querySelector('#messages .msg.agent:last-child').innerText.includes('跳过已有')&&!document.querySelector('#messages .msg.agent:last-child').innerText.includes('未再次调用模型')"));
  await shot('12c-peer-first-result');
  check('跳过后直接提供正确的已有经验审阅入口', await ev("document.querySelector('#messages .msg.agent:last-child [data-block=review]')?.textContent.includes('另一进程先保存的对策')&&!!document.querySelector('#messages .msg.agent:last-child [data-review-action=promote]')"));
  await shot('12d-peer-existing-lesson', '.msg.agent:last-child [data-block=review]');
  await click('.msg.agent:last-child [data-review-action=promote]');
  check('已有经验无需重新提炼即可打开审阅', await waitFor(p, "document.querySelector('[data-experience-field=applicability]')?.value.includes('先完成版本的条件')"));
  await shot('12e-peer-review', '[data-experience-field=applicability]');
  await click('[data-review-action=cancel-experience]'); check('取消已有经验审阅不写正式知识', personal.list().length === 0);
  await scope('c');
  check('实际 SDK 请求没有任何工具，记录间不混入历史', model.requests.every(item => !item.body.tools?.length && item.body.messages.filter(message => message.role === 'user').length === 1));
  check('渲染无异常', consoleErrors(p).length === 0);
  await app.stop(); await start();
  check('重启保留实际方法与输入版本记录', await waitFor(p, "document.querySelector('#messages').textContent.includes('本次实际提炼来源')"));
  check('重启后 SQLite 来源版本未丢失', personal.listLessons().filter(item => item.projectId !== 'd').every(item => /^[a-f0-9]{64}$/u.test(item.extractions[0].inputHash)) && personal.getLesson(peerWinner.id).sourceRecordId === peerRecord.id && personal.getLesson(peerWinner.id).payloadHash === peerWinner.payloadHash);
  await shot('13-restarted-provenance'); check('重启渲染无异常', consoleErrors(p).length === 0); passed = true;
} catch (error) { if (p) await capture(p, path.join(shots, 'failure.png')).catch(() => {}); throw error; }
finally {
  release?.(); if (app) await app.stop(); await model.close(); owner.close(); personal.close();
  fs.writeFileSync(path.join(shots, 'result.json'), JSON.stringify({ passed, assertions: checks.length, checks, screenshots,
    packaged: Boolean(options.executable), modelCalls: 'loopback protocol fixture only', projectScope: 'three extraction fixture projects plus one cross-process receipt fixture; not real semantic acceptance' }, null, 2));
  if (passed) fs.rmSync(root, { recursive: true, force: true });
}
