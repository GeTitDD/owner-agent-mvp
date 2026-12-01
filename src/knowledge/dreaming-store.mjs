// 整理运行与拟议转换属于审计，不通过接受候选立即写入或启用知识。
import { randomUUID } from 'node:crypto';
import { canonical, sha256, requireId } from '../utils.mjs';
import { rejectObviousSecrets } from '../evolution.mjs';
import { assertDreamingSources, parseDreamingResult } from './dreaming-contract.mjs';

const check = (condition, reason) => { if (!condition) throw Error(reason); };
const text = (value, limit, name) => {
  check(typeof value === 'string' && value.trim() && value.length <= limit && !/[\x00-\x1f]/u.test(value), `${name}无效`);
  return value.trim();
};
const digest = value => sha256(canonical(value));
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);
const instant = (value, name) => {
  const result = new Date(value); check(Number.isFinite(result.getTime()), `${name}无效`); return result.toISOString();
};
const selectedMaterial = (material, refs) => {
  const sources = material.sources.filter(row => refs.includes(row.ref));
  const body = { contract: material.contract, policy: material.policy,
    projectIds: [...new Set(sources.map(row => row.projectId))].sort(), sources };
  return { ...body, inputHash: digest(body) };
};

/** 预览与持久化使用同一预算/窗口口径；调用预算是次数，不冒充供应商 token 计费上限。 */
export function normalizeDreamingRequest({ material, model, maxCandidates = 5, timeoutMs = 120000, notBefore, expiresAt, contextKey = '' } = {}, at = new Date()) {
  const now = instant(at, '当前时间'); model = text(model, 200, '模型');
  check(Number.isSafeInteger(maxCandidates) && maxCandidates >= 1 && maxCandidates <= 5, '候选预算应为 1–5 条');
  check(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 120000, '整理超时预算应为 1–120000 毫秒');
  const start = instant(notBefore ?? now, '运行窗口开始');
  const end = instant(expiresAt ?? new Date(new Date(start).getTime() + 600000), '运行窗口结束');
  check(start < end && end > now, '运行窗口已过期或结束早于开始');
  check(new Date(end) - new Date(now) <= 86400000, '单次许可窗口不能超过 24 小时');
  check(typeof contextKey === 'string' && contextKey.length <= 200 && !/[\x00-\x1f]/u.test(contextKey), '整理会话身份无效');
  const request = { material, model, maxCandidates, timeoutMs, maxCalls: 1, notBefore: start, expiresAt: end, contextKey };
  rejectObviousSecrets(request); return request;
}

export class DreamingStore {
  constructor({ personalStore, clock = () => new Date() } = {}) {
    check(personalStore?.db, '本机知识库尚未就绪');
    this.personal = personalStore; this.db = personalStore.db; this.clock = clock;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_dreaming_runs (
        id TEXT PRIMARY KEY,request_json TEXT NOT NULL,request_hash TEXT NOT NULL,created_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','paused','running','succeeded','failed','cancelled','interrupted')),
        started_at TEXT,finished_at TEXT,owner_pid INTEGER,owner_id TEXT,attempt_token TEXT,
        prompt_count INTEGER NOT NULL DEFAULT 0 CHECK(prompt_count IN (0,1)),provided_at TEXT,
        output_hash TEXT,error_code TEXT,error_reason TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS dreaming_one_running ON knowledge_dreaming_runs((1)) WHERE status='running';
      CREATE UNIQUE INDEX IF NOT EXISTS dreaming_one_pending_request ON knowledge_dreaming_runs(request_hash) WHERE status IN ('queued','paused','running');
      CREATE TABLE IF NOT EXISTS knowledge_dreaming_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,run_id TEXT NOT NULL REFERENCES knowledge_dreaming_runs(id),
        at TEXT NOT NULL,event TEXT NOT NULL,payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_dreaming_candidates (
        id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL UNIQUE,run_id TEXT NOT NULL REFERENCES knowledge_dreaming_runs(id),
        created_at TEXT NOT NULL,project_ids TEXT NOT NULL,payload_json TEXT NOT NULL,payload_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_dreaming_run_candidates (
        run_id TEXT NOT NULL REFERENCES knowledge_dreaming_runs(id),candidate_id TEXT NOT NULL REFERENCES knowledge_dreaming_candidates(id),
        PRIMARY KEY(run_id,candidate_id)
      );
      CREATE TABLE IF NOT EXISTS knowledge_dreaming_decisions (
        candidate_id TEXT NOT NULL REFERENCES knowledge_dreaming_candidates(id),revision INTEGER NOT NULL CHECK(revision>0),
        at TEXT NOT NULL,based_on_hash TEXT NOT NULL,payload_json TEXT NOT NULL,payload_hash TEXT NOT NULL,
        PRIMARY KEY(candidate_id,revision)
      );
    `);
  }

  #now() { return instant(this.clock(), '当前时间'); }
  #write(write) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = write(); check(!result?.then, '整理事务不能等待模型'); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  #event(id, event, payload = {}) {
    this.db.prepare('INSERT INTO knowledge_dreaming_events(run_id,at,event,payload_json) VALUES(?,?,?,?)')
      .run(id, this.#now(), event, canonical(payload));
  }
  #running(id, token) {
    const run = this.getRun(id);
    check(run?.status === 'running' && typeof token === 'string' && token && run.attemptToken === token, '整理已停止或执行身份过期，迟到结果未写入');
    return run;
  }

  enqueue({ material, model, maxCandidates = 5, timeoutMs = 120000, notBefore, expiresAt, contextKey = '' } = {}) {
    const createdAt = this.#now();
    const options = normalizeDreamingRequest({ material, model, maxCandidates, timeoutMs, notBefore, expiresAt, contextKey }, createdAt);
    return this.#write(() => {
      const current = assertDreamingSources(this.personal, material);
      const request = { ...options, material: current };
      const requestHash = digest(request);
      const prior = this.db.prepare("SELECT id FROM knowledge_dreaming_runs WHERE request_hash=? AND status IN ('queued','paused','running')").get(requestHash);
      if (prior) return { ...this.getRun(prior.id), duplicate: true };
      const id = randomUUID();
      this.db.prepare("INSERT INTO knowledge_dreaming_runs(id,request_json,request_hash,created_at,status) VALUES(?,?,?,?,'queued')")
        .run(id, canonical(request), requestHash, createdAt);
      this.#event(id, 'queued', { inputHash: material.inputHash, model, maxCalls: 1 });
      return this.getRun(id);
    });
  }
  #projectPrefix(projectId){requireId(projectId,'project id');return`${projectId}:`;}
  runForProject({projectId,id}={}){
    const prefix=this.#projectPrefix(projectId);
    check(this.db.prepare(`SELECT id FROM knowledge_dreaming_runs WHERE id=? AND substr(json_extract(request_json,'$.contextKey'),1,?)=?`).get(String(id??''),prefix.length,prefix),'整理运行不属于当前项目或不存在');
    return this.getRun(id);
  }
  candidateForProject({projectId,id}={}){
    const prefix=this.#projectPrefix(projectId);
    check(this.db.prepare(`SELECT c.candidate_id FROM knowledge_dreaming_run_candidates c JOIN knowledge_dreaming_runs r ON r.id=c.run_id
      WHERE c.candidate_id=? AND substr(json_extract(r.request_json,'$.contextKey'),1,?)=? LIMIT 1`).get(String(id??''),prefix.length,prefix),'整理候选不属于当前项目或不存在');
    return this.candidate(id);
  }
  projectOverview({projectId,includeDecided=false}={}){
    const prefix=this.#projectPrefix(projectId);
    const runIds=this.db.prepare(`SELECT id FROM knowledge_dreaming_runs WHERE substr(json_extract(request_json,'$.contextKey'),1,?)=? ORDER BY created_at DESC,id DESC LIMIT 3`).all(prefix.length,prefix);
    const condition=`EXISTS(SELECT 1 FROM knowledge_dreaming_run_candidates links JOIN knowledge_dreaming_runs runs ON runs.id=links.run_id
      WHERE links.candidate_id=c.id AND substr(json_extract(runs.request_json,'$.contextKey'),1,?)=?)
      ${includeDecided?'':`AND NOT EXISTS(SELECT 1 FROM knowledge_dreaming_decisions d WHERE d.candidate_id=c.id AND d.revision=(SELECT MAX(h.revision) FROM knowledge_dreaming_decisions h WHERE h.candidate_id=c.id)
        AND json_extract(d.payload_json,'$.decision') IN ('accepted','rejected'))`}`;
    const total=this.db.prepare(`SELECT COUNT(*) n FROM knowledge_dreaming_candidates c WHERE ${condition}`).get(prefix.length,prefix).n;
    const ids=this.db.prepare(`SELECT c.id FROM knowledge_dreaming_candidates c WHERE ${condition} ORDER BY c.created_at DESC,c.id LIMIT ?`).all(prefix.length,prefix,includeDecided?20:5);
    return{total,runs:runIds.map(row=>this.getRun(row.id)),candidates:ids.map(row=>this.candidate(row.id))};
  }
  getRun(id) {
    const row = this.db.prepare('SELECT * FROM knowledge_dreaming_runs WHERE id=?').get(id);
    if (!row) return null;
    const request = JSON.parse(row.request_json);
    check(digest(request) === row.request_hash, '整理运行资料摘要不匹配');
    return { id: row.id, request, requestHash: row.request_hash, status: row.status, createdAt: row.created_at,
      startedAt: row.started_at, finishedAt: row.finished_at, ownerPid: row.owner_pid, ownerId: row.owner_id,
      attemptToken: row.attempt_token, promptCount: row.prompt_count, providedAt: row.provided_at,
      outputHash: row.output_hash, errorCode: row.error_code, reason: row.error_reason,
      candidateIds: this.db.prepare('SELECT candidate_id FROM knowledge_dreaming_run_candidates WHERE run_id=? ORDER BY candidate_id').all(id).map(item => item.candidate_id) };
  }
  events(id) {
    return this.db.prepare('SELECT sequence,at,event,payload_json FROM knowledge_dreaming_events WHERE run_id=? ORDER BY sequence').all(id)
      .map(({ payload_json, ...row }) => ({ ...row, payload: JSON.parse(payload_json) }));
  }
  claim(id, { ownerPid = process.pid, ownerId = randomUUID() } = {}) {
    check(Number.isSafeInteger(ownerPid) && ownerPid > 0, '整理执行进程无效'); ownerId = text(ownerId, 200, '整理执行身份');
    return this.#write(() => {
      const run = this.getRun(id); check(run, '整理运行不存在');
      if (run.status !== 'queued') return { claimed: false, reason: run.status, run };
      const now = this.#now();
      if (now < run.request.notBefore) return { claimed: false, reason: 'not-due', run };
      if (now >= run.request.expiresAt) {
        this.#finishState(id, 'failed', 'window-expired', '运行窗口已结束，未发送；请重新预览并确认');
        return { claimed: false, reason: 'window-expired', run: this.getRun(id) };
      }
      if (this.db.prepare("SELECT id FROM knowledge_dreaming_runs WHERE status='running'").get()) return { claimed: false, reason: 'busy', run };
      try { assertDreamingSources(this.personal, run.request.material); }
      catch {
        this.#finishState(id, 'failed', 'source-changed', '来源已变化或不可用；未发送，请重新预览');
        return { claimed: false, reason: 'source-changed', run: this.getRun(id) };
      }
      const token = randomUUID();
      this.db.prepare("UPDATE knowledge_dreaming_runs SET status='running',started_at=?,owner_pid=?,owner_id=?,attempt_token=? WHERE id=?")
        .run(now, ownerPid, ownerId, token, id);
      this.#event(id, 'running', { ownerId });
      return { claimed: true, run: this.getRun(id), token };
    });
  }
  beginPrompt(id, token) {
    return this.#write(() => {
      const run = this.#running(id, token), now = this.#now();
      check(now >= run.request.notBefore && now < run.request.expiresAt, '发送许可窗口已结束，请重新预览');
      check(run.promptCount === 0, '本次模型调用预算已使用，不自动重复发送');
      assertDreamingSources(this.personal, run.request.material);
      this.db.prepare('UPDATE knowledge_dreaming_runs SET prompt_count=1,provided_at=? WHERE id=?').run(now, id);
      this.#event(id, 'prompt-started', { model: run.request.model, inputHash: run.request.material.inputHash });
      return this.getRun(id);
    });
  }
  complete(id, token, raw) {
    return this.#write(() => {
      const run = this.#running(id, token); check(run.promptCount === 1, '没有实际发送记录，不能保存整理结果');
      const material = assertDreamingSources(this.personal, run.request.material);
      const candidates = parseDreamingResult(raw, { material, maxCandidates: run.request.maxCandidates });
      let created = 0;
      for (const candidate of candidates) {
        let row = this.db.prepare('SELECT id FROM knowledge_dreaming_candidates WHERE fingerprint=?').get(candidate.fingerprint);
        if (!row) {
          const candidateId = randomUUID(), body = canonical(candidate);
          const projects = selectedMaterial(material, candidate.sourceRefs).projectIds;
          this.db.prepare('INSERT INTO knowledge_dreaming_candidates(id,fingerprint,run_id,created_at,project_ids,payload_json,payload_hash) VALUES(?,?,?,?,?,?,?)')
            .run(candidateId, candidate.fingerprint, id, this.#now(), canonical(projects), body, sha256(body));
          row = { id: candidateId }; created++;
        }
        this.db.prepare('INSERT INTO knowledge_dreaming_run_candidates(run_id,candidate_id) VALUES(?,?)').run(id, row.id);
      }
      this.db.prepare('UPDATE knowledge_dreaming_runs SET output_hash=? WHERE id=?').run(sha256(raw), id);
      this.#finishState(id, 'succeeded', null, null, { created, reused: candidates.length - created });
      return { ...this.getRun(id), created, reused: candidates.length - created };
    });
  }
  #finishState(id, status, code, reason, payload = {}) {
    this.db.prepare('UPDATE knowledge_dreaming_runs SET status=?,finished_at=?,attempt_token=NULL,error_code=?,error_reason=? WHERE id=?')
      .run(status, this.#now(), code, reason, id);
    this.#event(id, status, { ...payload, code, reason });
  }
  fail(id, token, { code = 'run-failed', reason = '整理失败；原记忆保留，请重新预览后重试' } = {}) {
    code = text(code, 80, '失败类型'); reason = text(reason, 1000, '失败说明'); rejectObviousSecrets(reason);
    return this.#write(() => {
      const run = this.getRun(id); check(run, '整理运行不存在');
      if (run.status !== 'running' || run.attemptToken !== token) return { ...run, changed: false };
      this.#finishState(id, 'failed', code, reason); return { ...this.getRun(id), changed: true };
    });
  }
  cancel(id) {
    return this.#write(() => {
      const run = this.getRun(id); check(run, '整理运行不存在');
      if (terminal.has(run.status)) return { ...run, changed: false };
      this.#finishState(id, 'cancelled', 'user-cancelled', '已停止；迟到结果不会写入，原记忆保留');
      return { ...this.getRun(id), changed: true };
    });
  }
  pause(id) {
    return this.#write(() => {
      const run = this.getRun(id); check(run, '整理运行不存在');
      check(['queued', 'paused'].includes(run.status), '运行中的整理请停止本次；再次发送需要新许可');
      if (run.status === 'queued') {
        this.db.prepare("UPDATE knowledge_dreaming_runs SET status='paused' WHERE id=?").run(id); this.#event(id, 'paused');
      }
      return this.getRun(id);
    });
  }
  resume(id) {
    return this.#write(() => {
      const run = this.getRun(id); check(run?.status === 'paused' && run.promptCount === 0, '只有尚未发送的暂停运行可恢复');
      check(this.#now() < run.request.expiresAt, '发送许可窗口已结束，请重新预览');
      assertDreamingSources(this.personal, run.request.material);
      this.db.prepare("UPDATE knowledge_dreaming_runs SET status='queued' WHERE id=?").run(id); this.#event(id, 'resumed');
      return this.getRun(id);
    });
  }
  recoverInterrupted({ isOwnerAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'ESRCH' ? false : null; } } } = {}) {
    return this.#write(() => {
      const rows = this.db.prepare("SELECT id,owner_pid FROM knowledge_dreaming_runs WHERE status='running'").all();
      const recovered = [];
      for (const row of rows) if (isOwnerAlive(row.owner_pid) === false) {
        this.#finishState(row.id, 'interrupted', 'owner-exited', '上次整理进程已退出；没有自动再次发送，请重新预览'); recovered.push(row.id);
      }
      return recovered;
    });
  }
  queuedRunIds() {
    return this.db.prepare("SELECT id FROM knowledge_dreaming_runs WHERE status='queued' ORDER BY json_extract(request_json,'$.notBefore'),created_at,id LIMIT 100").all().map(row => row.id);
  }
  candidate(id) {
    const row = this.db.prepare('SELECT * FROM knowledge_dreaming_candidates WHERE id=?').get(id); check(row, '整理候选不存在');
    check(sha256(row.payload_json) === row.payload_hash, '整理候选摘要不匹配');
    const initial = JSON.parse(row.payload_json), run = this.getRun(row.run_id);
    const material = selectedMaterial(run.request.material, initial.sourceRefs);
    const history = this.db.prepare('SELECT * FROM knowledge_dreaming_decisions WHERE candidate_id=? ORDER BY revision DESC').all(id).map(item => {
      check(sha256(item.payload_json) === item.payload_hash, '整理决定摘要不匹配');
      return { ...JSON.parse(item.payload_json), revision: item.revision, at: item.at, basedOnHash: item.based_on_hash, decisionHash: item.payload_hash };
    });
    const latest = history[0] ?? null;
    return { id, runId: row.run_id, createdAt: row.created_at, material, initial, draft: latest?.draft ?? initial,
      decision: latest?.decision ?? 'pending', expectedRevision: latest?.revision ?? 0,
      expectedHash: digest({ id, initialHash: row.payload_hash, latestHash: latest?.decisionHash ?? null }), history };
  }
  listCandidates({ projectIds, limit = 5, includeDecided = false } = {}) {
    check(Array.isArray(projectIds) && projectIds.length > 0 && projectIds.length <= 10 && projectIds.every(id => typeof id === 'string' && id), '明确选择候选的项目范围');
    check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, '候选列表上限无效');
    const rows = this.db.prepare(`SELECT c.id FROM knowledge_dreaming_candidates c WHERE
      NOT EXISTS(SELECT 1 FROM json_each(c.project_ids) p WHERE p.value NOT IN (${projectIds.map(() => '?').join(',')}))
      ${includeDecided ? '' : `AND NOT EXISTS(SELECT 1 FROM knowledge_dreaming_decisions d WHERE d.candidate_id=c.id
        AND d.revision=(SELECT MAX(h.revision) FROM knowledge_dreaming_decisions h WHERE h.candidate_id=c.id) AND json_extract(d.payload_json,'$.decision') IN ('accepted','rejected'))`}
      ORDER BY c.created_at DESC,c.id LIMIT ?`).all(...projectIds, limit);
    return rows.map(row => this.candidate(row.id));
  }
  decide({ id, decision, expectedRevision, expectedHash, edits = null, actor = 'local-user' } = {}) {
    check(['accepted', 'rejected', 'deferred'].includes(decision), '整理决定无效');
    check(Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 && typeof expectedHash === 'string' && /^[a-f0-9]{64}$/u.test(expectedHash), '整理审阅版本缺失');
    actor = text(actor, 80, '审阅人');
    return this.#write(() => {
      const current = this.candidate(id); let draft = current.draft;
      if (edits !== null) {
        check(decision === 'accepted' && edits && typeof edits === 'object' && !Array.isArray(edits)
          && Object.keys(edits).every(key => ['title', 'proposal', 'applicability', 'exceptions'].includes(key)), '只能在接受时编辑正文、标题、条件和例外');
        const { fingerprint: _fingerprint, ...body } = { ...draft, ...edits };
        draft = parseDreamingResult(JSON.stringify({ candidates: [body] }), { material: current.material })[0];
      }
      const payload = { contract: 'dreaming-decision/v1', decision, draft, actor, activation: 'not-activated' };
      const body = canonical(payload), latest = current.history[0];
      if (latest?.decisionHash === sha256(body) && latest.basedOnHash === expectedHash && latest.revision === expectedRevision + 1) return { ...current, duplicate: true };
      check(current.expectedRevision === expectedRevision && current.expectedHash === expectedHash, '整理决定已在另一处更新，未覆盖；当前输入保留，请重新打开比较');
      if (decision === 'accepted') assertDreamingSources(this.personal, current.material);
      this.db.prepare('INSERT INTO knowledge_dreaming_decisions(candidate_id,revision,at,based_on_hash,payload_json,payload_hash) VALUES(?,?,?,?,?,?)')
        .run(id, expectedRevision + 1, this.#now(), expectedHash, body, sha256(body));
      return { ...this.candidate(id), duplicate: false };
    });
  }
}
