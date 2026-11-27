// 验证真实产物中的观察模块、SQLite、Git 与中文路径；不把无界面冒烟当成完整视觉验收。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

const repo = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2);
const external = args.includes('--external'), mode = external ? 'thread-external' : 'observer';
const appIndex = args.indexOf('--app');
const executable = appIndex >= 0 ? path.resolve(args[appIndex + 1])
  : process.platform === 'darwin' ? path.join(repo, 'dist-companion/mac-arm64/Owner Companion.app/Contents/MacOS/Owner Companion')
    : path.join(repo, 'dist-companion/win-unpacked/Owner Companion.exe');
if (!fs.existsSync(executable)) throw new Error('缺少打包产物，请先构建或通过 --app 指定实际程序');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-packaged-observer-'));
const userData = path.join(root, 'data'), output = path.join(root, 'result.json'); fs.mkdirSync(userData);
const child = spawn(executable, [`--self-test=${mode}`, `--self-test-out=${output}`, `--user-data-dir=${userData}`],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let error = '', spawnError = null;
child.stderr.on('data', (chunk) => { error = (error + String(chunk)).slice(-5000); });
child.once('error', (reason) => { spawnError = reason; });
const deadline = Date.now() + 120000;
while (!fs.existsSync(output) && !spawnError && child.exitCode === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
try { if (child.exitCode === null) child.kill(); } catch { /* best effort */ }
const result = fs.existsSync(output) ? JSON.parse(fs.readFileSync(output, 'utf8')) : { ok: false, error: spawnError?.message || error || '未生成结果' };
const asar = process.platform === 'darwin' ? path.resolve(path.dirname(executable), '../Resources/app.asar') : path.join(path.dirname(executable), 'resources/app.asar');
const passed = result.ok === true && result.packaged === true && result.modelCalls === 0
  && (external ? ['previewNoBody', 'readAfterConsent', 'exactOriginal', 'pauseBlocksRead', 'fileUnchanged', 'pointersOnly']
    : ['emptyReady', 'realChangeDetected', 'auditRecorded', 'noIndexWrite']).every((key) => result.checks?.[key] === true);
const evidence = { passed, platform: process.platform, architecture: process.arch, result,
  artifactHash: fs.existsSync(asar) ? createHash('sha256').update(fs.readFileSync(asar)).digest('hex') : '',
  coverage: '真实打包模块与原生运行时冒烟；不覆盖打包窗口交互、真实休眠或 Windows 人工使用' };
const destination = path.join(repo, '.verify', external ? 'packaged-thread-external' : 'packaged-observer'); fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, `${process.platform}.json`), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
fs.rmSync(root, { recursive: true, force: true });
if (!passed) process.exitCode = 1;
