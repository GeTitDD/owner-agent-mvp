// 持续真实观察只写隔离验收目录。跨日证据来自真实时钟，不提供加速或伪造完成入口。
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { OwnerStore } from '../../src/owner-store.mjs';
import { WatchStateStore } from '../../src/watch/store.mjs';
import { ProjectObserver } from '../../src/watch/project-observer.mjs';

const script = fileURLToPath(import.meta.url), args = process.argv.slice(2);
const implementationFiles = ['src/readonly-git.mjs', 'src/watch/project-observer.mjs', 'src/watch/observation-history.mjs',
  'src/watch/collect-project.mjs', 'src/watch/store.mjs', 'scripts/acceptance/observation-soak.mjs'];
const implementationHash = createHash('sha256');
for (const file of implementationFiles) {
  implementationHash.update(file); implementationHash.update(fs.readFileSync(path.resolve(import.meta.dirname, '../..', file)));
}
const implementationFingerprint = implementationHash.digest('hex');
const value = (key) => args[args.indexOf(key) + 1];
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const atomic = (file, data) => {
  const temporary = `${file}.${process.pid}.tmp`; fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
};

function verifiedProcess(info) {
  if (!info || !Number.isSafeInteger(info.pid) || info.pid <= 0 || !/^[a-f0-9-]{36}$/u.test(info.runId)) return false;
  try {
    process.kill(info.pid, 0);
    const command = process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId = ${info.pid}').CommandLine`], { encoding: 'utf8', timeout: 5000 })
      : execFileSync('ps', ['-p', String(info.pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000 });
    return command.includes('observation-soak.mjs') && command.includes(info.runId);
  } catch { return false; }
}

async function main() {
  if (!args.includes('--state') || !value('--state')) throw new Error('必须指定隔离验收目录 --state');
  const state = path.resolve(value('--state'));
  const infoFile = path.join(state, 'process.json'), reportFile = path.join(state, 'report.json');
  const info = read(infoFile), running = verifiedProcess(info);
  if (args.includes('--status')) {
    console.log(JSON.stringify({ process: { running, pid: info?.pid ?? null, runId: info?.runId ?? '' }, report: read(reportFile) }, null, 2));
    return;
  }
  if (args.includes('--stop')) {
    if (!running) throw new Error('没有核实到该验收进程，不发送停止请求');
    atomic(path.join(state, 'stop.json'), { runId: info.runId, requestedAt: new Date().toISOString() });
    console.log(JSON.stringify({ status: 'stop-requested', pid: info.pid, runId: info.runId })); return;
  }
  const projects = [...new Set(args.flatMap((arg, index) => arg === '--project' ? [fs.realpathSync(args[index + 1])] : []))];
  if (!projects.length) throw new Error('必须逐个指定 --project 本机项目目录');
  for (const root of projects) {
    const relative = path.relative(root, state);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('验收存储必须位于所有被观察项目目录之外');
    }
  }
  if (running) throw new Error('这个验收目录已有核实存活的进程，不重复启动');
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  if (args.includes('--start')) {
    const runId = randomUUID(), log = fs.openSync(path.join(state, 'service.log'), 'a', 0o600);
    const child = spawn(process.execPath, [script, '--state', state, '--run-id', runId,
      ...(args.includes('--recover-stale-lock') ? ['--recover-stale-lock'] : []),
      ...projects.flatMap((root) => ['--project', root])], { detached: true, stdio: ['ignore', log, log] });
    child.unref(); fs.closeSync(log);
    console.log(JSON.stringify({ status: 'spawned-await-verification', pid: child.pid, runId })); return;
  }
  const runId = args.includes('--run-id') ? value('--run-id') : randomUUID();
  if (!/^[a-f0-9-]{36}$/u.test(runId)) throw new Error('验收运行标识不合法');
  const lock = path.join(state, 'running.lock');
  if (fs.existsSync(lock)) {
    const stale = read(lock); if (verifiedProcess(stale)) throw new Error('已有存活验收进程');
    if (!args.includes('--recover-stale-lock')) throw new Error('存在旧锁；须核实旧进程已结束，再显式 --recover-stale-lock 恢复');
    fs.unlinkSync(lock);
  }
  const startedAt = new Date().toISOString(), identity = { pid: process.pid, runId, startedAt, implementationFingerprint };
  fs.writeFileSync(lock, JSON.stringify(identity), { flag: 'wx', mode: 0o600 }); atomic(infoFile, identity);
  const owner = new OwnerStore(path.join(state, 'owner.sqlite'));
  const watch = new WatchStateStore({ dir: path.join(state, 'watch') });
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch,
    onError: (error) => console.error('观察运行错误：' + String(error?.message ?? error).slice(0, 300)) });
  let ending = false, timer, lastCount = -1;
  const report = (status = 'running') => {
    const rows = observer.list();
    const output = { runId, pid: process.pid, startedAt, reportedAt: new Date().toISOString(), status,
      implementationFingerprint, platform: process.platform, nodeVersion: process.version,
      intervalMs: 60000, clock: 'real-wall-clock', modelCalls: 0, networkCalls: 0,
      scope: '仅显式指定目录的本地 Git 元数据，不修改项目或执行项目程序；隔离验收存储',
      gates: { threeWorkdays: 'pending-evidence-review', twentyKnownChanges: 'pending-expectation-review',
        windowsOrPackaged: 'not-proven-by-this-recorder', humanRecovery: 'not-proven-by-this-recorder' },
      projects: rows.map((row) => ({ id: row.projectId, name: owner.getProject(row.projectId)?.name,
        state: row.state, lastSuccessAt: row.lastSuccessAt, statistics: row.statistics,
        coverageKind: row.coverageKind, history: row.history })) };
    atomic(reportFile, output);
    const count = rows.reduce((total, row) => total + row.statistics.checks, 0);
    if (count !== lastCount) { console.log(JSON.stringify({ at: output.reportedAt, checks: count, states: rows.map((row) => row.state) })); lastCount = count; }
    return output;
  };
  const finish = () => {
    if (ending) return; ending = true; clearInterval(timer); observer.stop();
    const output = report('stopped'); fs.appendFileSync(path.join(state, 'runs.jsonl'), JSON.stringify(output) + '\n', { mode: 0o600 });
    if (read(lock)?.runId === runId) fs.unlinkSync(lock);
    watch.close(); owner.close();
  };
  process.once('SIGINT', finish); process.once('SIGTERM', finish);
  try {
    for (const [index, root] of projects.entries()) {
      if (ending) return;
      const existing = owner.getProjectByRoot(root);
      const project = existing || owner.registerProject({ id: `real-${index + 1}`, name: path.basename(root), root });
      observer.configure(project.id, true); await observer.scan(project.id);
    }
    atomic(path.join(state, 'scope.json'), { authorizedFrom: '用户要求本机真实项目实验，并持续推进全部阶段',
      selectedAt: startedAt, roots: projects, source: 'local-git-metadata', modelExternalization: false });
    if (args.includes('--once')) { finish(); return; }
    observer.start(); report();
    timer = setInterval(() => {
      if (read(path.join(state, 'stop.json'))?.runId === runId) { finish(); return; }
      report();
    }, 5000);
  } catch (error) { finish(); throw error; }
}

main().catch((error) => { console.error(String(error?.message ?? error)); process.exitCode = 1; });
