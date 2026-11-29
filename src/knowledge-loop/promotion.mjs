// 经验提升为知识候选（#61）：一条经验 → 一条待审候选，走既有 personal_proposals 审核流。
//
// 边界：
// - 只写候选队列，不写 knowledge_lessons。提升不改经验的状态（单一状态列，P0-2），
//   也不动 disputed / superseded 这类既有裁决——那些字段只有裁决入口能改。
// - 候选 payload 由 contracts.candidateToProposal 产出，与自动提炼共用 knowledge-candidate/v1，
//   不另造形状；来源经验记在 meta.sourceLessonIds，知识浏览已按它把候选归属回项目。
// - 同现象经验累积到 3 条时只返回提议信号，不自动提升、不自动合并：由人决定提哪一条。
//   「3 条」按经验行数算（ADR-0007 的「同类经验 3 条」），不拿执行记录数兜底（P0-5）。
// 本模块不联网、不调真实模型、不引入依赖；测试用 PersonalKnowledgeStore(':memory:')。
import { lessonContent } from '../knowledge/lesson-content.mjs';
import { memoryReferenceVersion } from '../knowledge/reference-version.mjs';
import { flatText } from '../utils.mjs';
import { snapshotLessonEvidence } from '../knowledge/source-evidence.mjs';
import { lessonStatusOf } from '../lesson-status.mjs';
import { CANDIDATE_CONTRACT, candidateToProposal } from './contracts.mjs';

/** 同一现象第 3 条经验出现时界面主动提议（ADR-0007）；「第 3 条」按经验条数计。 */
export const PROMOTION_THRESHOLD = 3;

const flat = (value) => flatText(value);

/** 冲突/分组用的文本规范化：优先复用 store 的 #57 实现，保证两处判定同一把尺子。 */
const textKeyOf = (personalStore, value) => (
  typeof personalStore?.lessonConflictText === 'function'
    ? personalStore.lessonConflictText(value)
    : flat(value).toLowerCase()
);

/** 有效状态：只读那一列（P0-2），状态归一只有 src/lesson-status.mjs 一处实现。 */
const statusOf = (lesson) => lessonStatusOf(lesson);

const lessonProjectId = (lesson) => lesson?.scope?.projectId ?? lesson?.projectId ?? null;

const lessonDomainIds = (lesson) => (
  Array.isArray(lesson?.scope?.domainIds) ? lesson.scope.domainIds.map(String) : []
);

/**
 * 候选引用的证据：证据行的 ref 与 payload 上的 evidenceRefs 合起来去重，不发明新引用。
 * 候选契约对 evidenceRefs 的上限是 40；经验经 #55 反复累加可能超过，候选侧按先来后到截断，
 * 完整证据仍留在经验行里，不因提升而丢。
 */
const lessonEvidenceRefs = (lesson) => {
  const rows = Array.isArray(lesson?.evidence) ? lesson.evidence : [];
  return [...new Set([
    ...rows.map((row) => row?.ref).filter(Boolean),
    ...(Array.isArray(lesson?.evidenceRefs) ? lesson.evidenceRefs : [])
  ])].slice(0, 40);
};

/**
 * 经验 → 候选草稿：现象进标题，现象 / 机制 / 对策合成正文。
 * 只做映射，不写库；候选类型固定 pattern（落库是 claim），层跟着经验的作用域层走。
 * 经验本身永远不是「已验证」，所以候选的 verificationStatus 由契约给成 unverified。
 */
export function lessonToCandidateDraft(lesson, { ownerStore } = {}) {
  if (!lesson || typeof lesson !== 'object' || Array.isArray(lesson)) throw new Error('lesson is required');
  const phenomenon = flat(lesson.phenomenon);
  if (!phenomenon) throw new Error('Lesson phenomenon is required');
  const mechanism = flat(lesson.mechanism);
  const countermeasure = flat(lesson.countermeasure);
  const claim = lessonContent(lesson, { ownerStore });
  return {
    title: phenomenon,
    claim,
    kind: 'pattern',
    proposedLayer: lesson.scope?.layer === 'domain' ? 'domain' : 'project',
    evidenceRefs: lessonEvidenceRefs(lesson),
    applicability: Array.isArray(lesson.applicability) ? lesson.applicability : [],
    exceptions: Array.isArray(lesson.exceptions) ? lesson.exceptions : [],
    facts: Array.isArray(lesson.facts) ? lesson.facts : [],
    inferences: Array.isArray(lesson.inferences) ? lesson.inferences : [],
    unknowns: Array.isArray(lesson.unknowns) ? lesson.unknowns : []
  };
}

/** 这条经验已有的候选：一经验一候选（拒绝后可重提，已接受的不再重复提交）。 */
const candidateFor = (personalStore, lessonId, status) => {
  if (typeof personalStore.proposals !== 'function') return null;
  return personalStore.proposals(status).find((row) => (
    row?.meta?.contract === CANDIDATE_CONTRACT
    && (row.meta?.sourceLessonIds ?? []).includes(lessonId)
  )) ?? null;
};

/**
 * 一键把一条经验提为知识候选。
 *
 * @param {object} input
 * @param {object} input.personalStore PersonalKnowledgeStore
 * @param {string} input.lessonId 经验 ID
 * @param {string} [input.actor] 操作者标识，默认本地用户
 * @param {string} [input.note] 候选备注
 * @param {string} [input.playbook] 候选 meta 里的 playbook，默认 edae（与自动提炼一致）
 * @param {string[]} [input.steps] 候选 meta 里的步骤，默认空
 * @returns {{created: boolean, reason: 'pending'|'approved'|null, lesson: object,
 *   proposal: object, payload: object, meta: object}}
 *   已有待审候选时 created 为 false 并原样返回那条候选；已被接受过的不再重复提交。
 */
export function promoteLessonToCandidate({
  personalStore, lessonId, ownerStore, actor = 'local-user', note = '', playbook = 'edae', steps = [], expectedReferenceHash = ''
} = {}) {
  if (!personalStore || typeof personalStore.submitProposal !== 'function'
    || typeof personalStore.getLesson !== 'function') {
    throw new Error('personalStore is required');
  }
  const id = flat(lessonId);
  if (!id) throw new Error('lessonId is required');
  const lesson = personalStore.getLesson(id);
  if (!lesson) throw new Error('Lesson not found');
  if (lesson.syncArchivedAt || statusOf(lesson) === 'superseded') throw new Error('经验已归档或被取代，请重新检索后审阅。');
  const version = memoryReferenceVersion({ row: lesson, kind: 'lesson', ownerStore });
  if (expectedReferenceHash && version.referenceHash !== expectedReferenceHash) throw new Error('经验在这张卡片生成后已变化，请重新检索后审阅。原卡片与输入保留。');

  const pending = candidateFor(personalStore, lesson.id, 'pending');
  if (pending) {
    return {
      created: false, reason: 'pending', lesson,
      proposal: pending, payload: pending.payload, meta: pending.meta
    };
  }
  // 已接受的候选已经落成知识：同一条经验不再造第二条候选。被拒的不拦，人可以改完再提。
  const approved = candidateFor(personalStore, lesson.id, 'approved');
  if (approved) {
    return {
      created: false, reason: 'approved', lesson,
      proposal: approved, payload: approved.payload, meta: approved.meta
    };
  }

  const draft = lessonToCandidateDraft(lesson, { ownerStore });
  const layer = draft.proposedLayer;
  // 直接复用现有候选契约：层 / 作用域 / 项目 / 域 / tags / sourceRef 都由它统一决定。
  const mapped = candidateToProposal({
    draft,
    projectId: layer === 'project' ? lessonProjectId(lesson) : null,
    domainIds: lessonDomainIds(lesson),
    // 经验不是 experience/v1：不用经验 ID 冒充来源经验，来源单独记 sourceLessonIds。
    sourceExperienceIds: [],
    harvestRunId: `lesson:${lesson.id}`,
    playbook,
    steps
  });
  const meta = { ...mapped.meta, sourceEvidence: snapshotLessonEvidence(lesson,mapped.payload.evidenceRefs,{ownerStore}), sourceLessonIds: [lesson.id], sourceLessonHash: lesson.payloadHash ?? null, sourceLessonStatus: lesson.verificationStatus, sourceReferenceHash: version.referenceHash, sourceProjectId: lessonProjectId(lesson) };
  const proposal = personalStore.submitProposal({
    targetId: null,
    payload: mapped.payload,
    actor,
    note: flat(note) || `从经验 ${lesson.id} 提升为知识候选`,
    meta
  });
  return { created: true, lesson, proposal, payload: proposal.payload, meta: proposal.meta };
}

/**
 * 同现象经验的提议信号（只读，不提升）。
 *
 * 「同类经验 3 条」按**经验行数**计（P0-5）：一条经验合并了 3 条执行记录也只算 1 条。
 * 记录数只作为信息回传（recordCount），不参与是否提议的判断——ADR-0007 写的是
 * 「同一类现象积到第 3 次」，指的是经验条数，不是执行次数。
 *
 * @param {object} input
 * @param {object} input.personalStore PersonalKnowledgeStore
 * @param {string} [input.projectId] 只看某个项目（含升域后仍登记它来源的经验）；空串看全部
 * @param {number} [input.threshold] 提议阈值，默认 3
 * @returns {{threshold: number, signals: object[]}}
 */
export function lessonPromotionSignals({
  personalStore, projectId = '', threshold = PROMOTION_THRESHOLD
} = {}) {
  if (!personalStore || typeof personalStore.listLessons !== 'function') {
    throw new Error('personalStore is required');
  }
  if (!Number.isSafeInteger(threshold) || threshold < 2) {
    throw new Error('threshold must be an integer of at least 2');
  }
  const project = flat(projectId);
  const scoped = Boolean(project) && typeof personalStore.listLessonsForProject === 'function';
  const lessons = scoped
    ? personalStore.listLessonsForProject(project, { limit: 500 })
    : personalStore.listLessons({ limit: 1000 })
      // 老库没有 listLessonsForProject 时至少按行上的项目过滤，不把别的项目混进来。
      .filter((lesson) => !project || lessonProjectId(lesson) === project);

  const groups = new Map();
  for (const lesson of lessons) {
    // 裁决输掉的经验不再当建议，也不参与「同类经验」计数。
    if (statusOf(lesson) === 'superseded') continue;
    const key = textKeyOf(personalStore, lesson.phenomenon);
    if (!key) continue;
    const group = groups.get(key) ?? {
      phenomenon: flat(lesson.phenomenon), lessons: [], records: new Set(), domains: new Set()
    };
    group.lessons.push(lesson);
    for (const recordId of personalStore.lessonSupport(lesson.id)?.recordIds ?? []) {
      group.records.add(recordId);
    }
    for (const domainId of lessonDomainIds(lesson)) group.domains.add(domainId);
    groups.set(key, group);
  }

  const candidatesFor = (status) => (typeof personalStore.proposals === 'function'
    ? personalStore.proposals(status).filter((row) => row?.meta?.contract === CANDIDATE_CONTRACT)
    : []);
  const pending = candidatesFor('pending');
  const approved = candidatesFor('approved');
  const signals = [];
  for (const group of groups.values()) {
    const lessonIds = group.lessons.map((lesson) => lesson.id);
    // 只按经验条数计（P0-5）：记录数不再兜底，一条经验带 3 条记录也只是一条经验。
    const occurrences = group.lessons.length;
    if (occurrences < threshold) continue;
    const matchesGroup = (row) => (row.meta?.sourceLessonIds ?? []).some((id) => lessonIds.includes(id));
    const pendingProposal = pending.find(matchesGroup) ?? null;
    const promotedProposal = approved.find(matchesGroup) ?? null;
    signals.push({
      phenomenon: group.phenomenon,
      occurrences,
      lessonCount: group.lessons.length,
      recordCount: group.records.size,
      threshold,
      lessonIds,
      scopeLayers: [...new Set(group.lessons.map((lesson) => (
        lesson.scope?.layer === 'domain' ? 'domain' : 'project'
      )))],
      projectIds: [...new Set(group.lessons.map(lessonProjectId).filter(Boolean))],
      domainIds: [...group.domains],
      pendingProposalId: pendingProposal?.id ?? null,
      promotedProposalId: promotedProposal?.id ?? null
    });
  }
  // 先攒得多的，再按现象短句排；同一份数据每次顺序一致。
  signals.sort((a, b) => b.occurrences - a.occurrences || a.phenomenon.localeCompare(b.phenomenon));
  return { threshold, signals };
}
