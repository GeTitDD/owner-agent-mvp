// 将只读采集接到桌面生命周期；授权、迟到结果和来源身份的判定集中在这里。
import { randomUUID } from 'node:crypto';
import { runReadOnlyGit } from '../readonly-git.mjs';
import { collectProject, PROJECT_COMMIT_LIMIT } from './collect-project.mjs';
import { runHeartbeat } from './heartbeat-run.mjs';
import { verifyProjectRoot, rootIdentityOf, samePath } from '../project-identity.mjs';
import { ObservationHistory, observationCoverage, COVERAGE_LABELS } from './observation-history.mjs';

export const OBSERVATION_INTERVAL_MS = 60_000;
const LEASE_MS = 120_000;
const TABLE = 'watch_project_observations';
const clean = (v, max = 500) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, max);
const targetOf = (project) => ({ type: 'project', projectId: project.id, root: project.root });
const iso = (date) => new Date(date).toISOString();
const parse = (value) => { try { return JSON.parse(value || 'null'); } catch { return null; } };

// 禁用仓库可配置的 fsmonitor，避免一次「只读 status」执行仓库指定的程序。
export async function observationGit({ root, args, signal, onPolicy }) {
  try {
    return await runReadOnlyGit({ root, signal, onPolicy, timeout: 10_000,
      args: [...args, ...(args[0] === 'status' ? ['--ignore-submodules=all'] : [])] });
  } catch (error) {
    const raw = `${error?.stderr ?? ''} ${error?.message ?? ''}`;
    const message = error?.code === 'ENOENT' ? '本机没有找到 Git，请安装 Git 后重试。'
      : /not a git repository/iu.test(raw) ? '项目目录不是 Git 仓库。请核对项目位置，或初始化仓库后重试。'
        : error?.killed ? 'Git 检查超时，已保留上次资料；可以重试。'
          : /maxBuffer/iu.test(raw) ? '工作区状态过大，本次未完整读取；可手动检查仓库后重试。'
            : 'Git 检查未完成，请核对读取权限与本机 Git 后重试。';
    throw Object.assign(new Error(message, { cause: error }), { code: error?.code });
  }
}

/** 来源文本只保留为有界资料；缺字段即拒绝，不把坏输出解释成「没有变化」。 */
export function validateObservation(value) {
  if (!value || value.schema !== 1 || !Number.isFinite(Date.parse(value.at))
    || typeof value.branch !== 'string' || value.branch.length > 200
    || (typeof value.dirty !== 'boolean' && !(value.dirty === null && value.workingTreeReason === 'custom-filters')) || !Array.isArray(value.commits)
    || value.commits.length > PROJECT_COMMIT_LIMIT) throw new Error('采集结果不符合事实简报约束');
  const commits = value.commits.map((row) => {
    if (!row || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(row.sha)
      || !Number.isFinite(Date.parse(row.at)) || typeof row.subject !== 'string'
      || typeof row.author !== 'string') throw new Error('提交证据不完整，稍后重试');
    return { sha: row.sha, at: iso(row.at), subject: clean(row.subject), author: clean(row.author, 160) };
  });
  const dirtyCount = value.dirtyCount === undefined || value.dirtyCount === null ? (value.dirty === false ? 0 : null) : value.dirtyCount;
  if (dirtyCount !== null && (!Number.isSafeInteger(dirtyCount) || dirtyCount < 0 || (dirtyCount > 0) !== value.dirty)) {
    throw new Error('工作区计数与状态不一致');
  }
  if (value.coverage !== undefined && !Object.hasOwn(COVERAGE_LABELS, value.coverage)) throw new Error('观察覆盖状态不合法');
  if (value.coverageNotice && (!['branch-change', 'window-shift'].includes(value.coverageNotice.kind)
    || !/^[a-f0-9-]{36}:[a-f0-9-]{36}$/u.test(value.coverageNotice.id)
    || !Number.isFinite(Date.parse(value.coverageNotice.at)))) throw new Error('覆盖提醒缺少可核对的来源');
  return { schema: 1, at: iso(value.at), branch: clean(value.branch, 200), dirty: value.dirty, dirtyCount, commits,
    ...(value.dirty === null ? { workingTreeReason: 'custom-filters' } : {}),
    ...(value.coverageNotice ? { coverageNotice: { kind: value.coverageNotice.kind,
      id: value.coverageNotice.id, at: iso(value.coverageNotice.at) } } : {}),
    ...(value.coverage ? { coverage: value.coverage } : {}) };
}

export async function readProjectObservation(project, { now = new Date(), signal, git = observationGit } = {}) {
  let workingTreeLimited = false;
  const run = ({ args }) => git({ root: project.root, args, signal,
    onPolicy: (policy) => { workingTreeLimited ||= policy.workingTreeLimited; } });
  const top = String(await run({ args: ['rev-parse', '--show-toplevel'] })).trim();
  if (!samePath(top, project.root)) throw new Error('登记目录不是仓库根目录，请重新核对观察位置');
  const result = await collectProject(targetOf(project), { now, deps: { git: run }, includeCount: true });
  if (result.status !== 'ok') throw new Error(result.error?.message || '未能读取项目 Git 状态');
  const commits = result.items.filter((row) => row.kind === 'commit');
  const working = result.items.find((row) => row.kind === 'workingTree');
  let branch;
  try { branch = String(await run({ args: ['symbolic-ref', '-q', '--short', 'HEAD'] })).trim(); }
  catch (error) { if (error.code !== 1) throw error; branch = '游离 HEAD'; }
  // 采集中切了分支时拒绝混合快照，下一次自动重试。
  if (commits.length) {
    const head = String(await run({ args: ['rev-parse', '--verify', 'HEAD'] })).trim();
    if (head !== commits[0].sha) throw new Error('采集期间 HEAD 发生变化，下一轮重试');
  }
  return validateObservation({ schema: 1, at: result.cursor, branch, dirty: workingTreeLimited ? null : working?.dirty,
    dirtyCount: workingTreeLimited ? null : working?.count, commits,
    ...(workingTreeLimited ? { workingTreeReason: 'custom-filters' } : {}) });
}

/** SHA 用来识别新出现的提交；发现时间与作者填写的提交时间分开，旧日期提交也不会漏掉。 */
function discoverySnapshot(previous, snapshot) {
  const seen = new Set(previous?.commits.map((row) => row.sha) ?? []);
  const commits = previous ? snapshot.commits.filter((row) => !seen.has(row.sha)).map((row) => ({
    sha: row.sha, at: snapshot.at, label: row.subject
  })) : [];
  const entries = [];
  if (previous && snapshot.dirty !== null && previous.dirty !== null && previous.dirty !== snapshot.dirty) entries.push({
    id: 'working-tree', status: 'modified', at: snapshot.at,
    label: snapshot.dirty ? '工作区出现未提交改动' : '工作区恢复干净'
  });
  if (previous && previous.branch !== snapshot.branch) entries.push({
    id: 'branch', status: 'modified', at: snapshot.at, label: `分支：${snapshot.branch}`
  });
  return { at: snapshot.at, commits, entries };
}

export class ProjectObserver {
  constructor({ ownerStore, watchStore, collect = readProjectObservation, now = () => new Date(),
    timers = globalThis, intervalMs = OBSERVATION_INTERVAL_MS, onError = () => {} }) {
    this.owner = ownerStore; this.watch = watchStore; this.db = watchStore.db;
    this.collect = collect; this.now = now; this.timers = timers;
    this.intervalMs = Math.max(30_000, intervalMs); this.onError = onError;
    this.active = new Map(); this.stopped = false; this.timer = null;
    this.instance = randomUUID();
    this.loopGeneration = 0;
    this.suspended = false;
    this.resuming = false;
    this.freeSlots = 2;
    this.slotWaiters = [];
    this.localDenials = new Set();
    this.pauseWarnings = new Map();
    this.history = new ObservationHistory(this.db);
    this.db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      project_id TEXT PRIMARY KEY, root TEXT NOT NULL, identity TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 1,
      lease TEXT NOT NULL DEFAULT '', lease_until TEXT NOT NULL DEFAULT '',
      snapshot TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT ''
    )`);
  }

  row(id) { return this.db.prepare(`SELECT * FROM ${TABLE} WHERE project_id=?`).get(id); }

  binding(project, row) {
    return !!project && !!row && project.root === row.root && rootIdentityOf(project.root) === row.identity
      && verifyProjectRoot(project).ok;
  }

  configure(id, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('开启或暂停必须明确指定');
    if (!enabled) {
      // 撤销意图先在内存生效；磁盘故障不能使本进程继续沿用旧授权。
      this.localDenials.add(id); this.active.get(id)?.controller.abort();
      this.pauseWarnings.set(id, '本次运行已暂停，但暂停状态尚未保存；重启前请重试，避免恢复旧授权。');
    }
    const project = this.owner.getProject(id);
    if (!project || project.status === 'archived') throw new Error('项目不存在或已经归档');
    const check = verifyProjectRoot(project);
    if (enabled && !check.ok) throw new Error('项目目录不可用或身份已改变，请核对后重新添加项目');
    const identity = rootIdentityOf(project.root) || '';
    const old = this.row(id);
    // 暂停即使目录丢失也必须可用；恢复时才重新核对目录身份。
    if (!enabled && old) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.prepare(`UPDATE ${TABLE} SET enabled=0,generation=generation+1,lease='',lease_until='' WHERE project_id=?`).run(id);
        this.history.append({ projectId: id, event: 'consent', outcome: 'paused', at: this.now() });
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    } else {
      const keep = this.binding(project, old);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.prepare(`INSERT INTO ${TABLE}(project_id,root,identity,enabled) VALUES(?,?,?,?)
          ON CONFLICT(project_id) DO UPDATE SET root=excluded.root,identity=excluded.identity,
            enabled=excluded.enabled,generation=generation+1,lease='',lease_until='',
            snapshot=?,error=''`).run(id, project.root, identity, enabled ? 1 : 0, keep ? old.snapshot : '');
        if (!keep) {
          this.watch.clearChanges(targetOf(project));
          this.db.prepare('DELETE FROM watch_watermarks WHERE target_key=?').run(`project:${id}`);
          this.db.prepare('DELETE FROM watch_heartbeats WHERE target_key=?').run(`project:${id}`);
        }
        this.history.append({ projectId: id, event: 'consent', outcome: enabled ? 'enabled' : 'paused', at: this.now() });
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    }
    if (enabled) this.localDenials.delete(id);
    this.pauseWarnings.delete(id);
    this.active.get(id)?.controller.abort();
    if (enabled) {
      // 等旧任务退出后再跑新授权，不能复用旧授权的在途任务。
      const pending = this.active.get(id)?.promise ?? Promise.resolve();
      void pending.then(() => this.scan(id, { trigger: 'consent' })).catch(this.onError);
    }
    return this.status(id);
  }

  status(id) {
    const project = this.owner.getProject(id);
    if (!project) return null;
    const row = this.row(id);
    const enabled = row?.enabled === 1 && !this.localDenials.has(id);
    const bound = this.binding(project, row);
    let snapshot = null;
    try { if (bound && row?.snapshot) snapshot = validateObservation(parse(row.snapshot)); } catch { /* 坏快照按未知显示。 */ }
    const heartbeat = this.watch.getHeartbeat(targetOf(project));
    const inFlight = enabled && bound && row.lease && Date.parse(row.lease_until) > this.now().getTime();
    const stale = !!snapshot && this.now().getTime() - Date.parse(snapshot.at) > this.intervalMs * 3;
    const queued = this.active.has(id) && !this.active.get(id).claimed;
    const state = !enabled ? (row ? 'paused' : 'off')
      : this.suspended ? 'suspended' : this.resuming ? 'resuming' : !bound ? 'unavailable' : inFlight ? 'running' : queued ? 'queued'
        : row.error ? 'error' : snapshot ? (stale ? 'stale' : 'ready') : 'waiting';
    return {
      projectId: id, enabled, state, intervalMs: this.intervalMs,
      lastAttemptAt: bound ? heartbeat?.at ?? '' : '', lastSuccessAt: snapshot?.at ?? '',
      error: this.pauseWarnings.get(id) || (state === 'unavailable' ? '目录不可用或身份已改变；请核对项目位置，恢复前不会继续读取。' : clean(row?.error)),
      pauseNotPersisted: this.pauseWarnings.has(id),
      snapshot, queued: bound ? this.watch.status(targetOf(project)).queued : 0,
      history: this.history.recent(id), statistics: this.history.summary(id),
      coverageKind: snapshot?.coverage || 'baseline', coverageLabel: snapshot ? COVERAGE_LABELS[snapshot.coverage || 'baseline'] : '',
      coverageNotice: snapshot?.coverageNotice ? { ...snapshot.coverageNotice, label: COVERAGE_LABELS[snapshot.coverageNotice.kind] } : null,
      coverage: '仅本地 Git：分支、最近 50 条提交标题、工作区有无改动与文件计数。子模块不在本次范围内。',
      unknowns: '研发目标、阻塞原因和完成度尚无可靠证据；提交与会话标题不证明工作完成。'
    };
  }

  list() { return this.owner.listProjects().filter((p) => p.status !== 'archived').map((p) => this.status(p.id)); }

  acknowledgeCoverage(id, noticeId) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const project = this.owner.getProject(id), row = this.row(id);
      if (!this.binding(project, row)) throw new Error('项目位置不可用，不能核对这份覆盖提醒');
      const snapshot = validateObservation(parse(row.snapshot));
      if (!snapshot.coverageNotice || snapshot.coverageNotice.id !== noticeId) throw new Error('覆盖提醒已经变化，请刷新后重新核对');
      delete snapshot.coverageNotice;
      this.db.prepare(`UPDATE ${TABLE} SET snapshot=? WHERE project_id=?`).run(JSON.stringify(snapshot), id);
      this.history.append({ runId: noticeId, projectId: id, event: 'coverage-ack', outcome: 'acknowledged', at: this.now(),
        reason: '人已核对覆盖变化；不宣告缺失历史已经补齐' });
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return this.status(id);
  }

  acquireSlot(signal) {
    if (signal.aborted || this.stopped) return Promise.resolve(false);
    if (this.freeSlots > 0) { this.freeSlots--; return Promise.resolve(true); }
    return new Promise((resolve) => {
      const waiter = { signal, resolve, cancel: null };
      waiter.cancel = () => {
        this.slotWaiters = this.slotWaiters.filter((item) => item !== waiter); resolve(false);
      };
      signal.addEventListener('abort', waiter.cancel, { once: true }); this.slotWaiters.push(waiter);
    });
  }

  releaseSlot() {
    const waiter = this.slotWaiters.shift();
    if (waiter) {
      waiter.signal.removeEventListener('abort', waiter.cancel);
      waiter.resolve(true);
    } else this.freeSlots++;
  }

  scan(id, { trigger = 'manual' } = {}) {
    if (this.stopped || this.localDenials.has(id)) return Promise.resolve(null);
    if (this.active.has(id)) return this.active.get(id).promise;
    const controller = new AbortController();
    const task = { controller, promise: null, token: `${this.instance}:${randomUUID()}`, startedAt: '', trigger };
    this.active.set(id, task);
    let acquired = false;
    task.promise = this.acquireSlot(controller.signal).then((ok) => {
      acquired = ok;
      if (!ok || controller.signal.aborted || this.stopped) return null;
      task.startedAt = iso(this.now()); return this.perform(id, task);
    }).finally(() => {
      if (acquired) this.releaseSlot();
      if (this.active.get(id) === task) this.active.delete(id);
    });
    return task.promise;
  }

  async perform(id, task) {
    const { controller, token, trigger } = task, signal = controller.signal;
    const project = this.owner.getProject(id), row = this.row(id);
    if (!row?.enabled || this.localDenials.has(id) || project?.status === 'archived' || !this.binding(project, row)) return null;
    const at = task.startedAt;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const lease = this.db.prepare(`UPDATE ${TABLE} SET lease=?,lease_until=?
      WHERE project_id=? AND enabled=1 AND generation=? AND (lease='' OR lease_until<=?)`)
      .run(token, iso(Date.parse(at) + LEASE_MS), id, row.generation, at);
      if (!Number(lease.changes)) { this.db.exec('COMMIT'); return null; }
      this.history.append({ runId: token, projectId: id, event: 'started', outcome: 'running', at, trigger });
      this.db.exec('COMMIT');
      task.claimed = true;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    let snapshot = null, error = '';
    try {
      snapshot = validateObservation(await this.collect(project, { now: new Date(at), signal }));
      if (snapshot.at !== at) throw new Error('采集快照时刻不匹配，请重试');
    }
    catch (reason) { snapshot = null; error = clean(reason?.message || reason) || '采集失败，请稍后重试'; }
    if (this.stopped) return null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.row(id), currentProject = this.owner.getProject(id);
      if (signal.aborted || this.localDenials.has(id) || !current?.enabled || current.lease !== token || current.generation !== row.generation
        || currentProject?.status === 'archived' || !this.binding(currentProject, current)) {
        this.db.prepare(`UPDATE ${TABLE} SET lease='',lease_until='' WHERE project_id=? AND lease=?`).run(id, token);
        this.history.append({ runId: token, projectId: id, event: 'finished', outcome: 'discarded', at: this.now(), startedAt: at,
          trigger, reason: '授权、项目位置或运行状态已改变，未保存迟到结果' });
        this.db.exec('COMMIT'); return null;
      }
      if (snapshot) {
        let previous = null;
        try { if (current.snapshot) previous = validateObservation(parse(current.snapshot)); } catch { /* 重新建立坏快照的基线。 */ }
        snapshot.coverage = observationCoverage(previous, snapshot);
        snapshot.coverageNotice = ['branch-change', 'window-shift'].includes(snapshot.coverage)
          ? { kind: snapshot.coverage, id: token, at }
          : previous?.coverageNotice;
        const result = runHeartbeat({ store: this.watch, target: targetOf(project), at,
          snapshot: discoverySnapshot(previous, snapshot), note: previous ? '事实简报已更新' : '首次采集完成，已建立基线' });
        this.db.prepare(`UPDATE ${TABLE} SET snapshot=?,error='',lease='',lease_until='' WHERE project_id=?`)
          .run(JSON.stringify(snapshot), id);
        this.history.append({ runId: token, projectId: id, event: 'finished', outcome: 'success', at: this.now(), startedAt: at,
          trigger, changes: result.queued.length, coverage: snapshot.coverage });
      } else {
        this.watch.markHeartbeat(targetOf(project), { at, note: '采集失败，保留上次成功结果' });
        this.db.prepare(`UPDATE ${TABLE} SET error=?,lease='',lease_until='' WHERE project_id=?`).run(error, id);
        this.history.append({ runId: token, projectId: id, event: 'finished', outcome: 'error', at: this.now(), startedAt: at,
          trigger, reason: error });
      }
      this.db.exec('COMMIT');
    } catch (reason) {
      this.db.exec('ROLLBACK');
      // 回滚后释放本次租约，磁盘暂时失败也允许立即重试，不假装快照已经成功。
      try {
        this.db.prepare(`UPDATE ${TABLE} SET error=?,lease='',lease_until='' WHERE project_id=? AND lease=?`)
          .run(`保存采集结果失败：${clean(reason?.message || reason, 450)}`, id, token);
        this.history.append({ runId: token, projectId: id, event: 'finished', outcome: 'error', at: this.now(), startedAt: at,
          trigger, reason: '保存采集结果失败；快照与水位已回滚' });
      } catch { /* 持久层仍不可写时，租约超时兜底。 */ }
      throw reason;
    }
    return this.status(id);
  }

  async tick({ trigger = 'scheduled' } = {}) {
    // 两条通道各自取下一项；一条慢查询不能让另一条已经空闲的通道等待整批。
    const ids = this.owner.listProjects().filter((p) => p.status !== 'archived').map((p) => p.id);
    const consume = async () => {
      while (ids.length && !this.stopped) {
        const id = ids.shift();
        try { await this.scan(id, { trigger }); } catch (error) { this.onError(error); }
      }
    };
    await Promise.all([consume(), consume()]);
  }

  start({ trigger = 'startup' } = {}) {
    if (this.timer !== null) return;
    this.stopped = false;
    this.resuming = false;
    const generation = ++this.loopGeneration;
    const loop = async () => {
      const started = this.now().getTime();
      try { await this.tick({ trigger }); } catch (error) { this.onError(error); }
      trigger = 'scheduled';
      if (!this.stopped && generation === this.loopGeneration) {
        const delay = Math.max(100, this.intervalMs - Math.max(0, this.now().getTime() - started));
        this.timer = this.timers.setTimeout(loop, delay); this.timer?.unref?.();
      }
    };
    // 保留句柄哨兵，避免启动时 tick 尚未结束又重复 start。
    this.timer = -1;
    void loop();
  }

  suspend() {
    if (this.suspended) return;
    this.suspended = true;
    this.resuming = false;
    this.stop('系统休眠，检查已取消');
    try { this.history.append({ event: 'suspend', outcome: 'suspended', at: this.now() }); }
    catch (error) { this.onError(error); }
  }

  resume() {
    if (!this.suspended) return;
    this.suspended = false;
    this.resuming = true;
    try { this.history.append({ event: 'resume', outcome: 'resumed', at: this.now() }); }
    catch (error) { this.onError(error); }
    const generation = this.loopGeneration;
    // 等已取消的源查询退出，避免首轮补查只是复用旧的在途 Promise。
    return Promise.allSettled([...this.active.values()].map((task) => task.promise)).then(() => {
      if (!this.suspended && this.stopped && generation === this.loopGeneration) this.start({ trigger: 'resume' });
    });
  }

  stop(reason = '应用退出，检查已取消') {
    this.stopped = true;
    this.loopGeneration++;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    // 先全部取消再尝试落盘，避免第一条写入失败阻止后续项目停止。
    for (const task of this.active.values()) task.controller.abort();
    for (const [id, task] of this.active) {
      try {
        this.db.prepare(`UPDATE ${TABLE} SET lease='',lease_until='' WHERE project_id=? AND lease=?`).run(id, task.token);
        if (task.claimed) this.history.append({ runId: task.token, projectId: id, event: 'finished', outcome: 'discarded',
          at: this.now(), startedAt: task.startedAt, trigger: task.trigger, reason });
      } catch (error) { this.onError(error); }
    }
  }
}
