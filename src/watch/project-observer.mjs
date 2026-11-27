// 将只读采集接到桌面生命周期；授权、迟到结果和来源身份的判定集中在这里。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { collectProject, PROJECT_COMMIT_LIMIT } from './collect-project.mjs';
import { runHeartbeat } from './heartbeat-run.mjs';
import { verifyProjectRoot, rootIdentityOf, samePath } from '../project-identity.mjs';

const exec = promisify(execFile);
export const OBSERVATION_INTERVAL_MS = 60_000;
const LEASE_MS = 120_000;
const TABLE = 'watch_project_observations';
const clean = (v, max = 500) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, max);
const targetOf = (project) => ({ type: 'project', projectId: project.id, root: project.root });
const iso = (date) => new Date(date).toISOString();
const parse = (value) => { try { return JSON.parse(value || 'null'); } catch { return null; } };

// 禁用仓库可配置的 fsmonitor，避免一次「只读 status」执行仓库指定的程序。
export async function observationGit({ root, args, signal }) {
  try {
    const { stdout } = await exec('git', [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args,
    ...(args[0] === 'status' ? ['--ignore-submodules=all'] : [])
  ], {
    encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024, windowsHide: true, signal,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
  });
    return stdout;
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
    || typeof value.dirty !== 'boolean' || !Array.isArray(value.commits)
    || value.commits.length > PROJECT_COMMIT_LIMIT) throw new Error('采集结果不符合事实简报约束');
  const commits = value.commits.map((row) => {
    if (!row || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(row.sha)
      || !Number.isFinite(Date.parse(row.at)) || typeof row.subject !== 'string'
      || typeof row.author !== 'string') throw new Error('提交证据不完整，稍后重试');
    return { sha: row.sha, at: iso(row.at), subject: clean(row.subject), author: clean(row.author, 160) };
  });
  const dirtyCount = value.dirtyCount === undefined || value.dirtyCount === null ? (value.dirty ? null : 0) : value.dirtyCount;
  if (dirtyCount !== null && (!Number.isSafeInteger(dirtyCount) || dirtyCount < 0 || (dirtyCount > 0) !== value.dirty)) {
    throw new Error('工作区计数与状态不一致');
  }
  return { schema: 1, at: iso(value.at), branch: clean(value.branch, 200), dirty: value.dirty, dirtyCount, commits };
}

export async function readProjectObservation(project, { now = new Date(), signal, git = observationGit } = {}) {
  const run = ({ args }) => git({ root: project.root, args, signal });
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
  return validateObservation({ schema: 1, at: result.cursor, branch, dirty: working?.dirty, dirtyCount: working?.count, commits });
}

/** SHA 用来识别新出现的提交；发现时间与作者填写的提交时间分开，旧日期提交也不会漏掉。 */
function discoverySnapshot(previous, snapshot) {
  const seen = new Set(previous?.commits.map((row) => row.sha) ?? []);
  const commits = previous ? snapshot.commits.filter((row) => !seen.has(row.sha)).map((row) => ({
    sha: row.sha, at: snapshot.at, label: row.subject
  })) : [];
  const entries = [];
  if (previous && previous.dirty !== snapshot.dirty) entries.push({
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
    const project = this.owner.getProject(id);
    if (!project || project.status === 'archived') throw new Error('项目不存在或已经归档');
    const check = verifyProjectRoot(project);
    if (enabled && !check.ok) throw new Error('项目目录不可用或身份已改变，请核对后重新添加项目');
    const identity = rootIdentityOf(project.root) || '';
    const old = this.row(id);
    // 暂停即使目录丢失也必须可用；恢复时才重新核对目录身份。
    if (!enabled && old) {
      this.db.prepare(`UPDATE ${TABLE} SET enabled=0,generation=generation+1,lease='',lease_until='' WHERE project_id=?`).run(id);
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
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    }
    this.active.get(id)?.controller.abort();
    if (enabled) {
      // 等旧任务退出后再跑新授权，不能复用旧授权的在途任务。
      const pending = this.active.get(id)?.promise ?? Promise.resolve();
      void pending.then(() => this.scan(id)).catch(this.onError);
    }
    return this.status(id);
  }

  status(id) {
    const project = this.owner.getProject(id);
    if (!project) return null;
    const row = this.row(id);
    const enabled = row?.enabled === 1;
    const bound = this.binding(project, row);
    let snapshot = null;
    try { if (bound && row?.snapshot) snapshot = validateObservation(parse(row.snapshot)); } catch { /* 坏快照按未知显示。 */ }
    const heartbeat = this.watch.getHeartbeat(targetOf(project));
    const inFlight = enabled && bound && row.lease && Date.parse(row.lease_until) > this.now().getTime();
    const stale = !!snapshot && this.now().getTime() - Date.parse(snapshot.at) > this.intervalMs * 3;
    const state = !enabled ? (row ? 'paused' : 'off')
      : !bound ? 'unavailable' : inFlight ? 'running' : row.error ? 'error' : snapshot ? (stale ? 'stale' : 'ready') : 'waiting';
    return {
      projectId: id, enabled, state, intervalMs: this.intervalMs,
      lastAttemptAt: bound ? heartbeat?.at ?? '' : '', lastSuccessAt: snapshot?.at ?? '',
      error: state === 'unavailable' ? '目录不可用或身份已改变；请核对项目位置，恢复前不会继续读取。' : clean(row?.error),
      snapshot, queued: bound ? this.watch.status(targetOf(project)).queued : 0,
      coverage: '仅本地 Git：分支、最近 50 条提交标题、工作区有无改动与文件计数。子模块不在本次范围内。',
      unknowns: '研发目标、阻塞原因和完成度尚无可靠证据；提交与会话标题不证明工作完成。'
    };
  }

  list() { return this.owner.listProjects().filter((p) => p.status !== 'archived').map((p) => this.status(p.id)); }

  scan(id) {
    if (this.stopped) return Promise.resolve(null);
    if (this.active.has(id)) return this.active.get(id).promise;
    const controller = new AbortController();
    const task = { controller, promise: null };
    task.promise = this.perform(id, controller.signal).finally(() => { if (this.active.get(id) === task) this.active.delete(id); });
    this.active.set(id, task);
    return task.promise;
  }

  async perform(id, signal) {
    const project = this.owner.getProject(id), row = this.row(id);
    if (!row?.enabled || project?.status === 'archived' || !this.binding(project, row)) return null;
    const at = iso(this.now()), token = `${this.instance}:${randomUUID()}`;
    const lease = this.db.prepare(`UPDATE ${TABLE} SET lease=?,lease_until=?
      WHERE project_id=? AND enabled=1 AND generation=? AND (lease='' OR lease_until<=?)`)
      .run(token, iso(Date.parse(at) + LEASE_MS), id, row.generation, at);
    if (!Number(lease.changes)) return null;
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
      if (signal.aborted || !current?.enabled || current.lease !== token || current.generation !== row.generation
        || currentProject?.status === 'archived' || !this.binding(currentProject, current)) {
        this.db.prepare(`UPDATE ${TABLE} SET lease='',lease_until='' WHERE project_id=? AND lease=?`).run(id, token);
        this.db.exec('COMMIT'); return null;
      }
      if (snapshot) {
        let previous = null;
        try { if (current.snapshot) previous = validateObservation(parse(current.snapshot)); } catch { /* 重新建立坏快照的基线。 */ }
        runHeartbeat({ store: this.watch, target: targetOf(project), at,
          snapshot: discoverySnapshot(previous, snapshot), note: previous ? '事实简报已更新' : '首次采集完成，已建立基线' });
        this.db.prepare(`UPDATE ${TABLE} SET snapshot=?,error='',lease='',lease_until='' WHERE project_id=?`)
          .run(JSON.stringify(snapshot), id);
      } else {
        this.watch.markHeartbeat(targetOf(project), { at, note: '采集失败，保留上次成功结果' });
        this.db.prepare(`UPDATE ${TABLE} SET error=?,lease='',lease_until='' WHERE project_id=?`).run(error, id);
      }
      this.db.exec('COMMIT');
    } catch (reason) {
      this.db.exec('ROLLBACK');
      // 回滚后释放本次租约，磁盘暂时失败也允许立即重试，不假装快照已经成功。
      try {
        this.db.prepare(`UPDATE ${TABLE} SET error=?,lease='',lease_until='' WHERE project_id=? AND lease=?`)
          .run(`保存采集结果失败：${clean(reason?.message || reason, 450)}`, id, token);
      } catch { /* 持久层仍不可写时，租约超时兜底。 */ }
      throw reason;
    }
    return this.status(id);
  }

  async tick() {
    // 一次只跑两个项目，坏项目不会阻止其它项目，磁盘与子进程也不会被十仓库同时占满。
    const ids = this.owner.listProjects().filter((p) => p.status !== 'archived').map((p) => p.id);
    for (let i = 0; i < ids.length && !this.stopped; i += 2) {
      const results = await Promise.allSettled(ids.slice(i, i + 2).map((id) => this.scan(id)));
      for (const result of results) if (result.status === 'rejected') this.onError(result.reason);
    }
  }

  start() {
    if (this.timer !== null) return;
    this.stopped = false;
    const generation = ++this.loopGeneration;
    const loop = async () => {
      try { await this.tick(); } catch (error) { this.onError(error); }
      if (!this.stopped && generation === this.loopGeneration) {
        this.timer = this.timers.setTimeout(loop, this.intervalMs); this.timer?.unref?.();
      }
    };
    // 保留句柄哨兵，避免启动时 tick 尚未结束又重复 start。
    this.timer = -1;
    void loop();
  }

  stop() {
    this.stopped = true;
    this.loopGeneration++;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    for (const [id, task] of this.active) {
      task.controller.abort();
      this.db.prepare(`UPDATE ${TABLE} SET lease='',lease_until='' WHERE project_id=? AND lease LIKE ?`).run(id, `${this.instance}:%`);
    }
  }
}
