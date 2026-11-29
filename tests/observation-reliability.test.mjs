// 用真实来源副作用和可控慢查询验证非侵入与调度公平，不靠真实超时等待。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { OwnerStore } from '../src/owner-store.mjs';
import { WatchStateStore } from '../src/watch/store.mjs';
import { ProjectObserver, readProjectObservation } from '../src/watch/project-observer.mjs';
import { observationCoverage } from '../src/watch/observation-history.mjs';
import { readOnlyGitEnv, runReadOnlyGit, runReadOnlyGitSync } from '../src/readonly-git.mjs';
import { readWorkingTreeChanges } from '../src/observer/probe.mjs';
import { collectProject } from '../src/watch/collect-project.mjs';

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const fact = (now) => ({ schema: 1, at: now.toISOString(), branch: 'main', dirty: false, commits: [] });
const shellQuote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-reliability-'));
  const owner = new OwnerStore(path.join(root, 'owner.sqlite'));
  const watch = new WatchStateStore({ dir: path.join(root, 'watch') });
  for (const id of ['alpha', 'beta', 'gamma']) {
    fs.mkdirSync(path.join(root, id)); owner.registerProject({ id, name: id, root: path.join(root, id) });
  }
  t.after(() => { watch.close(); owner.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, owner, watch };
}

test('真实 Git status 不执行仓库配置的 clean 过滤器', async (t) => {
  const { root, owner } = fixture(t), project = owner.getProject('alpha');
  const git = (args) => execFileSync('git', ['-C', project.root, ...args], { encoding: 'utf8' });
  git(['init', '--quiet']);
  fs.writeFileSync(path.join(project.root, 'tracked.txt'), 'before\n');
  fs.writeFileSync(path.join(project.root, '.gitattributes'), '*.txt filter=untrusted\n');
  git(['add', '.']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'baseline']);
  const marker = path.join(root, 'filter-executed'), filter = path.join(root, 'filter.cjs');
  fs.writeFileSync(filter, `require('node:fs').writeFileSync(${JSON.stringify(marker)},'executed');process.stdin.pipe(process.stdout);`);
  const quote = process.platform === 'win32' ? (text) => JSON.stringify(text.replaceAll('\\', '/')) : shellQuote;
  git(['config', 'filter.untrusted.clean', `${quote(process.execPath)} ${quote(filter)}`]);
  fs.writeFileSync(path.join(project.root, 'tracked.txt'), 'after!\n');
  const result = await readProjectObservation(project);
  assert.equal(fs.existsSync(marker), false, '只读观察不应执行来源配置的过滤器');
  assert.equal(result.dirty, null, '不执行过滤器时，不能把过滤器项目的文件状态冒充完整 Git 语义');
  assert.equal(result.workingTreeReason, 'custom-filters');
  assert.equal(readWorkingTreeChanges({ root: project.root }), null);
  const collected = await collectProject({ type: 'project', projectId: project.id, root: project.root });
  assert.equal(collected.items.find((row) => row.kind === 'workingTree').dirty, null);
  assert.equal(fs.existsSync(marker), false);
  const processMarker = path.join(root, 'process-filter-executed'), processProgram = path.join(root, 'process-filter.cjs');
  fs.writeFileSync(processProgram, `require('node:fs').writeFileSync(${JSON.stringify(processMarker)},'executed');process.exit(1);`);
  git(['config', 'filter.untrusted.process', `${quote(process.execPath)} ${quote(processProgram)}`]);
  git(['config', 'filter.untrusted.required', 'true']);
  try { git(['status', '--porcelain']); } catch { /* 阳性对照：夹具过滤器按设计失败。 */ }
  assert.equal(fs.existsSync(processMarker), true, '先证明真实 Git 确实会执行 process 夹具');
  fs.rmSync(processMarker);
  assert.equal((await readProjectObservation(project)).dirty, null);
  assert.equal(fs.existsSync(processMarker), false, '受控观察禁用 process 过滤器而不是静默失败');
  // 仅配置一个未被属性使用的过滤器，不应使普通文件状态变成未知。
  fs.writeFileSync(path.join(project.root, '.gitattributes'), '*.unused filter=untrusted\n');
  assert.equal((await readProjectObservation(project)).dirty, true);
});

test('配置在安全检查后变化也不能执行新的过滤器', async (t) => {
  const { root, owner } = fixture(t), project = owner.getProject('alpha');
  const git = (args) => execFileSync('git', ['-C', project.root, ...args], { encoding: 'utf8' });
  git(['init', '--quiet']);
  fs.writeFileSync(path.join(project.root, '.gitattributes'), '*.txt filter=late\n');
  fs.writeFileSync(path.join(project.root, 'tracked.txt'), 'before\n');
  git(['add', '.']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'baseline']);
  const marker = path.join(root, 'late-executed'), program = path.join(root, 'late.cjs');
  fs.writeFileSync(program, `require('node:fs').writeFileSync(${JSON.stringify(marker)},'executed');process.stdin.pipe(process.stdout);`);
  fs.writeFileSync(path.join(project.root, 'tracked.txt'), 'after!\n');
  const quote = process.platform === 'win32' ? (text) => JSON.stringify(text.replaceAll('\\', '/')) : shellQuote;
  for (const run of [runReadOnlyGit, runReadOnlyGitSync]) {
    try { git(['config', '--remove-section', 'filter.late']); } catch { /* 首轮尚无过滤器。 */ }
    let limited = false;
    await run({ root: project.root, args: ['status', '--porcelain=v1'], onPolicy: policy => {
      limited = policy.workingTreeLimited;
      git(['config', 'filter.late.clean', `${quote(process.execPath)} ${quote(program)}`]);
    } });
    assert.equal(fs.existsSync(marker), false, '来源配置变化不能越过只读边界');
    assert.equal(limited, true, '已使用命名过滤器的属性保持未知，不依赖可变配置的读取时机');
  }
});

test('私有状态视图保留暂存、忽略与工作副本语义且不写来源索引', async (t) => {
  const { root, owner } = fixture(t), project = owner.getProject('alpha');
  const git = (args, cwd = project.root) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  git(['init', '--quiet']);
  fs.writeFileSync(path.join(project.root, 'tracked.txt'), 'before\n');
  fs.writeFileSync(path.join(project.root, '.gitignore'), 'ignored.txt\n');
  git(['add', '.']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'baseline']);
  const linked = path.join(root, 'linked'); git(['worktree', 'add', '--quiet', '-b', 'linked', linked]);
  for (const cwd of [project.root, linked]) {
    fs.writeFileSync(path.join(cwd, 'tracked.txt'), 'after!\n');
    fs.writeFileSync(path.join(cwd, 'staged.txt'), 'staged\n'); git(['add', 'staged.txt'], cwd);
    fs.writeFileSync(path.join(cwd, 'ignored.txt'), 'ignored\n');
    fs.writeFileSync(path.join(cwd, 'untracked.txt'), 'new\n');
    const args = ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=all'];
    const expected = git(['--no-optional-locks', ...args], cwd);
    const index = git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], cwd).trim();
    const before = fs.readFileSync(index);
    assert.match(expected, /A  staged.txt/u); assert.match(expected, / M tracked.txt/u);
    assert.match(expected, /\?\? untracked.txt/u); assert.doesNotMatch(expected, /ignored.txt/u);
    for (const run of [runReadOnlyGit, runReadOnlyGitSync]) {
      assert.equal(await run({ root: cwd, args }), expected);
      assert.deepEqual(fs.readFileSync(index), before);
    }
  }
});

test('带签名头的真实提交也不触发仓库指定的签名验证程序', { skip: process.platform === 'win32' }, async (t) => {
  const { root, owner } = fixture(t), project = owner.getProject('alpha');
  const git = (args, options = {}) => execFileSync('git', ['-C', project.root, ...args], { encoding: 'utf8', ...options });
  git(['init', '--quiet']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '--quiet', '-m', 'baseline']);
  const parent = git(['rev-parse', 'HEAD']).trim(), tree = git(['rev-parse', 'HEAD^{tree}']).trim();
  const object = `tree ${tree}\nparent ${parent}\nauthor Fixture <fixture@example.invalid> 1795740000 +0000\ncommitter Fixture <fixture@example.invalid> 1795740000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n Zml4dHVyZQ==\n -----END PGP SIGNATURE-----\n\nsigned-header-fixture\n`;
  const head = git(['hash-object', '-t', 'commit', '-w', '--stdin'], { input: object }).trim(); git(['update-ref', 'HEAD', head]);
  const marker = path.join(root, 'signature-program-executed'), program = path.join(root, 'verify-signature');
  fs.writeFileSync(program, `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)},'executed');process.exit(1);\n`, { mode: 0o755 });
  git(['config', 'gpg.format', 'openpgp']); git(['config', 'gpg.program', program]); git(['config', 'log.showSignature', 'true']);
  git(['log', '-1', '--format=%H']); assert.equal(fs.existsSync(marker), true, '阳性对照必须实际运行验证夹具');
  fs.rmSync(marker);
  const result = await readProjectObservation(project);
  assert.equal(result.commits[0].sha, head); assert.equal(fs.existsSync(marker), false);
});

test('只读执行器拒绝写入命令、输出文件和可写 symbolic-ref，隔离外层 Git 来源覆盖', async () => {
  for (const args of [['checkout', 'main'], ['log', '--output=/tmp/never-write'], ['symbolic-ref', 'HEAD', 'refs/heads/new']]) {
    assert.throws(() => runReadOnlyGitSync({ root: '.', args }), /只读 Git/);
    await assert.rejects(runReadOnlyGit({ root: '.', args }), /只读 Git/);
  }
  const env = readOnlyGitEnv({ PATH: 'keep', GIT_DIR: 'wrong', git_index_file: 'wrong', GIT_CONFIG_PARAMETERS: 'wrong' });
  assert.equal(env.PATH, 'keep'); assert.equal(env.GIT_DIR, undefined); assert.equal(env.git_index_file, undefined);
  assert.equal(env.GIT_CONFIG_PARAMETERS, undefined); assert.equal(env.GIT_OPTIONAL_LOCKS, '0');
});

test('窗口覆盖区分基线、连续、分支变化与窗口/历史断点', () => {
  const a = 'a'.repeat(40), b = 'b'.repeat(40);
  const previous = { branch: 'main', commits: [{ sha: a }] };
  assert.equal(observationCoverage(null, previous), 'baseline');
  assert.equal(observationCoverage(previous, { branch: 'main', commits: [{ sha: b }, { sha: a }] }), 'continuous');
  assert.equal(observationCoverage(previous, { branch: 'feature', commits: [{ sha: a }] }), 'branch-change');
  assert.equal(observationCoverage(previous, { branch: 'main', commits: [{ sha: b }] }), 'window-shift');
});

test('休眠取消结果，唤醒立即补查且不重用已取消任务', async (t) => {
  const { owner, watch } = fixture(t); const gate = deferred(); let slow = false, calls = 0;
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch, collect: async (_p, { now }) => {
    calls++; if (slow) await gate.promise; return fact(now);
  } });
  t.after(() => observer.stop());
  observer.configure('alpha', true); await observer.scan('alpha');
  const first = observer.status('alpha').lastSuccessAt;
  slow = true; const pending = observer.scan('alpha'); await new Promise((r) => setImmediate(r)); observer.suspend();
  assert.equal(observer.status('alpha').state, 'suspended');
  assert.equal(observer.status('alpha').statistics.discarded, 1);
  const resumed = observer.resume(); slow = false; gate.resolve(); await pending; await resumed;
  await new Promise((r) => setImmediate(r));
  assert.ok(calls >= 3); assert.equal(observer.status('alpha').state, 'ready');
  const recent = observer.status('alpha').history;
  assert.equal(recent[0].trigger, 'resume'); assert.equal(recent[0].outcome, 'success');
  assert.equal(recent.find((row) => row.outcome === 'discarded').reason, '系统休眠，检查已取消');
  assert.ok(first);
});

test('快照写失败时没有成功审计，失败后重试可恢复；授权审计失败不产生半份授权', async (t) => {
  const { owner, watch } = fixture(t);
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch, collect: async (_p, { now }) => fact(now) });
  t.after(() => observer.stop());
  watch.db.exec(`CREATE TRIGGER reject_consent BEFORE INSERT ON watch_observation_history WHEN NEW.event='consent'
    BEGIN SELECT RAISE(ABORT,'consent unavailable'); END`);
  assert.throws(() => observer.configure('alpha', true), /consent unavailable/);
  assert.equal(observer.status('alpha').enabled, false);
  watch.db.exec('DROP TRIGGER reject_consent');
  observer.configure('alpha', true); await observer.scan('alpha');
  const before = observer.status('alpha').statistics.successes;
  watch.db.exec(`CREATE TRIGGER reject_snapshot BEFORE UPDATE OF snapshot ON watch_project_observations
    BEGIN SELECT RAISE(ABORT,'snapshot unavailable'); END`);
  await assert.rejects(observer.scan('alpha'), /snapshot unavailable/);
  assert.equal(observer.status('alpha').statistics.successes, before);
  assert.equal(observer.status('alpha').history[0].outcome, 'error');
  watch.db.exec('DROP TRIGGER reject_snapshot'); await observer.scan('alpha');
  assert.equal(observer.status('alpha').history[0].outcome, 'success');
});

test('暂停无法落盘时也立即中止本进程采集，不沿用旧授权继续读取', async (t) => {
  const { owner, watch } = fixture(t), gate = deferred(); let signal, calls = 0;
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch,
    collect: async (_p, input) => { signal = input.signal; calls++; await gate.promise; return fact(input.now); } });
  observer.configure('alpha', true); const pending = observer.scan('alpha'); await new Promise((r) => setImmediate(r));
  watch.db.exec(`CREATE TRIGGER deny_pause BEFORE UPDATE OF enabled ON watch_project_observations WHEN NEW.enabled=0
    BEGIN SELECT RAISE(ABORT,'pause unavailable'); END`);
  try {
    assert.throws(() => observer.configure('alpha', false));
    assert.equal(signal.aborted, true); assert.equal(observer.status('alpha').enabled, false);
    gate.resolve(); await pending; await observer.scan('alpha'); assert.equal(calls, 1);
  } finally { gate.resolve(); await pending; watch.db.exec('DROP TRIGGER deny_pause'); observer.stop(); }
});

test('停止时即使租约写入失败也必须取消所有在途采集', async (t) => {
  const { owner, watch } = fixture(t), gate = deferred(), signals = [];
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch,
    collect: async (_p, input) => { signals.push(input.signal); await gate.promise; return fact(input.now); } });
  for (const id of ['alpha', 'beta']) observer.configure(id, true);
  await new Promise((r) => setImmediate(r));
  const pending = [...observer.active.values()].map((task) => task.promise);
  watch.db.exec(`CREATE TRIGGER deny_release BEFORE UPDATE OF lease ON watch_project_observations WHEN NEW.lease=''
    BEGIN SELECT RAISE(ABORT,'lease unavailable'); END`);
  try { observer.stop(); assert.ok(signals.every((signal) => signal.aborted)); }
  finally { gate.resolve(); await Promise.allSettled(pending); watch.db.exec('DROP TRIGGER deny_release'); }
});

test('A 很慢时 B 完成后 C 立即获得观察机会', async (t) => {
  const { owner, watch } = fixture(t); let slow = false; const gate = deferred(), calls = [];
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch, collect: async (p, { now }) => {
    calls.push(p.id); if (slow && p.id === 'alpha') await gate.promise; return fact(now);
  } });
  t.after(() => observer.stop());
  for (const id of ['alpha', 'beta', 'gamma']) { observer.configure(id, true); await observer.scan(id); }
  calls.length = 0; slow = true;
  // 固定顺序，使失败信号只取决于批次屏障，不取决于项目更新时间。
  const list = owner.listProjects.bind(owner); owner.listProjects = () => list().sort((a, b) => a.id.localeCompare(b.id));
  const running = observer.tick(); await new Promise((r) => setImmediate(r));
  try { assert.ok(calls.includes('gamma'), '空闲的第二条采集通道不应等待 Alpha'); }
  finally { gate.resolve(); await running; }
});

test('同时开启和手动检查也共用两条采集通道', async (t) => {
  const { owner, watch } = fixture(t), gate = deferred(); let active = 0, peak = 0;
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch, collect: async (_p, { now }) => {
    active++; peak = Math.max(peak, active); await gate.promise; active--; return fact(now);
  } });
  t.after(() => observer.stop());
  for (const id of ['alpha', 'beta', 'gamma']) observer.configure(id, true);
  await new Promise((r) => setImmediate(r));
  try {
    assert.equal(peak, 2); assert.equal(observer.status('gamma').state, 'queued');
    observer.configure('gamma', false);
  } finally { gate.resolve(); await Promise.all([...observer.active.values()].map((task) => task.promise)); }
  assert.equal(peak, 2); assert.equal(observer.status('gamma').statistics.checks, 0);
});

test('覆盖提醒跨普通轮次保留；核对不改已读，旧提醒不能覆盖新提醒', async (t) => {
  const { owner, watch } = fixture(t); let branch = 'main';
  const observer = new ProjectObserver({ ownerStore: owner, watchStore: watch,
    collect: async (_p, { now }) => ({ ...fact(now), branch }) });
  t.after(() => observer.stop());
  observer.configure('alpha', true); await observer.scan('alpha');
  branch = 'feature-a'; await observer.scan('alpha');
  const notice = observer.status('alpha').coverageNotice;
  assert.equal(notice.kind, 'branch-change'); await observer.scan('alpha');
  assert.equal(observer.status('alpha').coverageKind, 'continuous');
  assert.equal(observer.status('alpha').coverageNotice.id, notice.id);
  branch = 'feature-b'; await observer.scan('alpha');
  assert.throws(() => observer.acknowledgeCoverage('alpha', notice.id), /已经变化/);
  const current = observer.status('alpha').coverageNotice;
  observer.acknowledgeCoverage('alpha', current.id);
  assert.equal(observer.status('alpha').coverageNotice, null);
  assert.equal(observer.status('beta').statistics.checks, 0);
});
