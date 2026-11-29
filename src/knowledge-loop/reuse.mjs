// Knowledge Reuse：复用现有 Domain Context Compiler + workspace overlay，
// 记录本次任务实际选择了哪些知识及其 revision / snapshot。
import { normalizeUsage } from './contracts.mjs';

const workspaceRef = /^workspace:([^:]+):r(\d+)$/u;

export function personalRefsFromPlan(plan) {
  return (plan?.knowledgeRefs ?? []).map((key) => {
    const match = workspaceRef.exec(key);
    const revision = match ? Number(match[2]) : null;
    return match && Number.isSafeInteger(revision) && revision > 0
      ? { key, knowledgeId: match[1], revision } : null;
  }).filter(Boolean);
}

export class KnowledgeReuse {
  constructor({ personalStore, engine, ownerStore = null } = {}) {
    if (!personalStore) throw new Error('personalStore is required');
    if (!engine) throw new Error('engine is required');
    this.personal = personalStore;
    this.engine = engine;
    this.owner = ownerStore;
  }

  /** 检索当前项目可用的知识与适用性，不写入 usage。 */
  retrieve({ snapshot, task, limit = 5 }) {
    return this.engine.retrieve({ snapshot, query: task, limit }).map((rec) => {
      const ref = personalRefsFromPlan({ knowledgeRefs: [rec.key] })[0];
      const unit = ref ? this.personal.get(ref.knowledgeId) : null;
      return {
        ...rec,
        knowledgeId: ref?.knowledgeId ?? null,
        // 引用属于已检索的上下文，不能借当前行把旧正文标成新修订。
        revision: ref?.revision ?? null,
        personal: Boolean(unit)
      };
    });
  }

  /**
   * 编译任务上下文，并为实际进入上下文的个人知识记录 usage。
   * targetRunId 缺省时不写 usage（只用于预览/测试）。
   */
  async compileAsync({ cwd, task, targetRunId = '', maxTokens, sessionId, projectId } = {}) {
    const snapshot = await this.engine.resolve({ cwd, sessionId });
    if (!snapshot) return { snapshot: null, plan: null, usages: [] };
    const plan = this.engine.compile({ snapshot, task, maxTokens });
    if (!targetRunId) return { snapshot, plan, usages: [] };
    const applicability = new Map((plan.applicability ?? []).map((item) => [item.key, item.state]));
    const usages = [];
    for (const ref of personalRefsFromPlan(plan)) {
      const unit = this.personal.get(ref.knowledgeId);
      if (!unit) continue;
      const state = applicability.get(ref.key);
      if (!['applicable', 'needs_verification'].includes(state)) continue;
      const usage = this.personal.addUsage(normalizeUsage({
        knowledgeId: ref.knowledgeId,
        revision: ref.revision,
        targetRunId,
        projectId: projectId ?? snapshot.profile.id,
        retrievalReason: task,
        applicabilityResult: state,
        contextSnapshotId: plan.compilationHash,
        outcomeEvidenceRefs: [],
        observedBenefit: 'unknown',
        unresolvedQuestions: []
      }));
      usages.push(usage);
    }
    return { snapshot, plan, usages };
  }

  /** Pi 扩展使用：从编译结果和 session 记录 usage，不返回项目内容。 */
  recordFromPlan({ plan, task, targetRunId, projectId }) {
    if (!plan || !targetRunId) return [];
    const applicability = new Map((plan.applicability ?? []).map((item) => [item.key, item.state]));
    const usages = [];
    for (const ref of personalRefsFromPlan(plan)) {
      const unit = this.personal.get(ref.knowledgeId);
      if (!unit) continue;
      const state = applicability.get(ref.key);
      if (!['applicable', 'needs_verification'].includes(state)) continue;
      usages.push(this.personal.addUsage(normalizeUsage({
        knowledgeId: ref.knowledgeId,
        revision: ref.revision,
        targetRunId,
        projectId,
        retrievalReason: task,
        applicabilityResult: state,
        contextSnapshotId: plan.compilationHash ?? plan.snapshotId,
        outcomeEvidenceRefs: [],
        observedBenefit: 'unknown',
        unresolvedQuestions: []
      })));
    }
    return usages;
  }
}
