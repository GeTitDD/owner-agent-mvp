// 单次精确发送许可 → 持久排队 → 独立无工具 SDK 会话；后台等待不持 SQLite 锁。
import { randomUUID } from 'node:crypto';
import { DefaultPiSessionFactory } from '../pi-session-factory.mjs';
import { canonical, sha256 } from '../utils.mjs';
import { dreamingMaterial, buildDreamingPrompt } from './dreaming-contract.mjs';
import { normalizeDreamingRequest } from './dreaming-store.mjs';

const check = (condition, message) => { if (!condition) throw Error(message); };
const failure = (code, message) => Object.assign(Error(message), { dreamingCode: code });
const contextOf = value => { check(typeof value === 'string' && value.trim() && value.length <= 200, '发送许可的会话身份无效'); return value; };

export class DreamingRunner {
  constructor({ store, cwd, getModel, factory = DefaultPiSessionFactory, clock = () => new Date(), timers = { setTimeout, clearTimeout }, validateRequest = () => {} } = {}) {
    check(store?.personal && cwd && typeof getModel === 'function', '整理运行器缺少存储、应用自有目录或模型读取器');
    this.store = store; this.cwd = cwd; this.getModel = getModel; this.factory = factory; this.clock = clock; this.timers = timers;
    this.ownerId = randomUUID(); this.grants = new Map(); this.active = new Map(); this.disposed = false;
    this.validateRequest = validateRequest;
    this.timer = null; this.scheduling = false; this.pumping = null;
  }
  #now() { const now = new Date(this.clock()); check(Number.isFinite(now.getTime()), '整理时钟无效'); return now; }
  #available() { check(!this.disposed, '整理运行器已释放'); }
  preview({ projectIds, sourceIds, contextKey, maxCandidates = 5, timeoutMs = 120000, notBefore, expiresAt } = {}) {
    this.#available(); contextKey = contextOf(contextKey); const now = this.#now();
    const model = this.getModel(); check(typeof model === 'string' && model.trim(), '尚未配置模型，请先在设置中选择模型');
    const material = dreamingMaterial({ personalStore: this.store.personal, projectIds, sourceIds });
    const request = normalizeDreamingRequest({ material, model, maxCandidates, timeoutMs, notBefore, expiresAt, contextKey }, now);
    for (const [key, grant] of this.grants) if (grant.confirmBy <= now.getTime()) this.grants.delete(key);
    check(this.grants.size < 64, '待确认预览过多，请先取消旧预览');
    const token = randomUUID(), confirmBy = Math.min(now.getTime() + 600000, new Date(request.expiresAt).getTime());
    this.grants.set(token, { request, contextKey, confirmBy });
    // 渲染器只能拿副本，不能通过改预览对象改宿主已核对的来源或预算。
    return structuredClone({ token, request, confirmBy: new Date(confirmBy).toISOString(), requestHash: sha256(canonical(request)) });
  }
  cancelPreview({ token, contextKey } = {}) {
    contextKey = contextOf(contextKey); const grant = this.grants.get(token);
    check(!grant || grant.contextKey === contextKey, '发送许可不属于当前会话');
    return { cancelled: this.grants.delete(token) };
  }
  confirm({ token, contextKey, confirmed } = {}) {
    this.#available(); contextKey = contextOf(contextKey); check(confirmed === true, '先明确确认本次发送范围');
    const grant = this.grants.get(token); check(grant && grant.contextKey === contextKey, '发送许可无效或不属于当前会话，请重新预览');
    this.grants.delete(token);
    check(this.#now().getTime() < grant.confirmBy, '发送预览已过期，请重新核对');
    check(this.getModel() === grant.request.model, '模型在预览后已变化，请重新预览');
    return this.store.enqueue(grant.request);
  }
  run(id) {
    this.#available();
    if (this.active.has(id)) return this.active.get(id).promise;
    const claim = this.store.claim(id, { ownerId: this.ownerId });
    if (!claim.claimed) return Promise.resolve({ ...claim.run, skippedReason: claim.reason });
    const controller = new AbortController();
    const promise = Promise.resolve().then(() => this.#drive(claim.run, claim.token, controller)).finally(() => { this.active.delete(id); });
    this.active.set(id, { controller, promise });
    return promise;
  }
  async #drive(run, token, controller) {
    let session = null, ended = false, stage = 'prepare'; const disposed = new WeakSet();
    const clean = target => {
      if (!target || disposed.has(target)) return; disposed.add(target);
      try { void Promise.resolve(target.abort?.()).catch(() => {}); } catch { /* 继续释放 */ }
      try { target.dispose?.(); } catch { /* 释放异常不覆盖已落盘结果 */ }
    };
    const abort = () => {
      try { void Promise.resolve(session?.abort?.()).catch(() => {}); } catch { /* 继续完成停止 */ }
    };
    let rejectStopped;
    const stopped = new Promise((_, reject) => { rejectStopped = reject; });
    const onAbort = () => { abort(); rejectStopped(controller.signal.reason ?? failure('cancelled', '已停止整理')); };
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const timer = this.timers.setTimeout(() => controller.abort(failure('timeout', '整理超时；未完成内容未写入，请重新预览')), run.request.timeoutMs);
    try {
      check(!this.disposed && !controller.signal.aborted, '整理已停止');
      check(this.getModel() === run.request.model, '模型已变化，请重新预览');
      this.validateRequest(run.request);
      stage = 'create';
      const creating = Promise.resolve(this.factory.create({ cwd: this.cwd, model: run.request.model, signal: controller.signal, singleCall: true }));
      void creating.then(late => { if (ended || controller.signal.aborted || this.disposed) clean(late); }).catch(() => {});
      session = await Promise.race([creating, stopped]);
      const assertTools = () => { const tools = session.activeTools?.(); check(Array.isArray(tools) && tools.length === 0, '整理无工具边界校验失败'); };
      stage = 'guard'; assertTools();
      check(session.singleCall === true, '模型适配器没有确认单次调用边界，未发送');
      check(typeof session.model === 'string' && session.model === run.request.model, '实际模型身份与发送许可不符，未发送');
      check(!this.disposed && !controller.signal.aborted, '整理已停止');
      check(this.getModel() === run.request.model, '模型在准备期间已变化，请重新预览');
      this.validateRequest(run.request);
      this.store.beginPrompt(run.id, token);
      stage = 'prompt';
      await Promise.race([session.prompt(buildDreamingPrompt(run.request.material, { maxCandidates: run.request.maxCandidates })), stopped]);
      stage = 'result'; check(!this.disposed && !controller.signal.aborted, '整理已停止'); assertTools();
      this.validateRequest(run.request);
      return this.store.complete(run.id, token, session.getLastText());
    } catch (error) {
      // 不把提供商错误中的任意响应正文或凭据写入审计；宿主校验错误可以给出可执行提示。
      const code = error.dreamingCode ?? (stage === 'create' || stage === 'prompt' ? 'model-failed' : 'validation-failed');
      const reason = error.dreamingCode || !['create', 'prompt'].includes(stage)
        ? String(error.message).slice(0, 1000) : '模型调用失败；没有保存候选，原记忆保留，请重新预览后重试';
      return this.store.fail(run.id, token, { code, reason });
    } finally {
      ended = true; this.timers.clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort); clean(session);
    }
  }
  cancel(id) {
    const result = this.store.cancel(id);
    this.active.get(id)?.controller.abort(failure('cancelled', '已停止整理；迟到结果不会写入'));
    return result;
  }
  pause(id) { return this.store.pause(id); }
  resume(id) { this.#available(); return this.store.resume(id); }
  pump() {
    this.#available();
    if (this.pumping) return this.pumping;
    this.pumping = (async () => {
      const results = [];
      for (const id of this.store.queuedRunIds()) {
        if (this.disposed) break;
        const result = await this.run(id); results.push(result);
        if (result.skippedReason === 'busy') break;
      }
      return results;
    })().finally(() => { this.pumping = null; });
    return this.pumping;
  }
  start({ pollMs = 1000, onError = () => {} } = {}) {
    this.#available(); check(Number.isSafeInteger(pollMs) && pollMs >= 100 && pollMs <= 60000, '后台检查间隔无效');
    if (this.scheduling) return;
    this.store.recoverInterrupted(); this.scheduling = true;
    const tick = async () => {
      this.timer = null;
      if (!this.scheduling || this.disposed) return;
      try { await this.pump(); } catch (error) { try { onError(error); } catch { /* 观察者不打断后续检查 */ } }
      finally {
        if (this.scheduling && !this.disposed) {
          this.timer = this.timers.setTimeout(tick, pollMs); this.timer?.unref?.();
        }
      }
    };
    this.timer = this.timers.setTimeout(tick, 0); this.timer?.unref?.();
  }
  stopScheduling() { this.scheduling = false; if (this.timer !== null) this.timers.clearTimeout(this.timer); this.timer = null; }
  dispose() {
    if (this.disposed) return; this.disposed = true; this.stopScheduling(); this.grants.clear();
    for (const [id, active] of this.active) {
      try { this.store.cancel(id); } finally { active.controller.abort(failure('cancelled', '应用停止整理；再次发送需重新确认')); }
    }
  }
}
