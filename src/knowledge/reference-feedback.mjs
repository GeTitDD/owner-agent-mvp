// 完成对话引用的人工反馈：单一追加历史，不把提供、采用和收益混成一个计数。
import { canonical, sha256 } from '../utils.mjs';
import { KnowledgeConflict, KnowledgeValidationError } from '../personal-store.mjs';

const check = (condition, message) => { if (!condition) throw new KnowledgeValidationError(message); };
const text = (value, max, name, required = false) => {
  check(typeof value === 'string' && value.length <= max && (!required || value.trim()), `${name}无效`);
  return value.trim();
};
const digest = value => value === null || typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

export class ReferenceFeedbackStore {
  constructor({ personalStore } = {}) {
    check(Boolean(personalStore?.db), '本机知识库尚未就绪');
    this.db = personalStore.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS knowledge_reference_feedback (
      turn_id TEXT NOT NULL,kind TEXT NOT NULL,item_id TEXT NOT NULL,knowledge_revision INTEGER NOT NULL,
      feedback_revision INTEGER NOT NULL CHECK(feedback_revision>0),created_at TEXT NOT NULL,
      payload TEXT NOT NULL,payload_hash TEXT NOT NULL,
      PRIMARY KEY(turn_id,kind,item_id,knowledge_revision,feedback_revision),
      FOREIGN KEY(turn_id,kind,item_id,knowledge_revision)
        REFERENCES knowledge_chat_references(turn_id,kind,item_id,revision)
    )`);
  }

  // 只核对已提供的回执，不读取当前经验补造历史版本或正文。
  #reference(input) {
    const turnId = text(input.turnId, 200, '对话轮次', true);
    const sessionId = text(input.sessionId, 200, '会话身份', true);
    const projectId = text(input.projectId ?? '', 90, '项目身份');
    const id = text(input.id, 200, '引用身份', true), kind = input.kind;
    check(['knowledge', 'lesson'].includes(kind), '引用类型无效');
    check(kind === 'lesson' ? input.revision === null : Number.isSafeInteger(input.revision) && input.revision > 0, '引用修订无效');
    const referenceHash = input.referenceHash ?? null;
    check(digest(referenceHash), '引用版本摘要无效');
    const row = this.db.prepare(`SELECT * FROM knowledge_chat_references
      WHERE turn_id=? AND kind=? AND item_id=? AND revision=?`).get(turnId, kind, id, input.revision ?? 0);
    check(Boolean(row) && row.session_id === sessionId && row.project_id === projectId
      && (row.reference_hash ?? null) === referenceHash, '未找到同一会话、项目和版本的已提供引用，未保存反馈');
    return { turnId, sessionId, projectId, id, kind, revision: row.revision || null,
      referenceHash: row.reference_hash ?? null, payloadHash: row.payload_hash ?? null, contextHash: row.context_hash };
  }

  #history(reference) {
    return this.db.prepare(`SELECT feedback_revision,created_at,payload,payload_hash FROM knowledge_reference_feedback
      WHERE turn_id=? AND kind=? AND item_id=? AND knowledge_revision=? ORDER BY feedback_revision DESC`)
      .all(reference.turnId, reference.kind, reference.id, reference.revision ?? 0)
      .map(row => ({ ...JSON.parse(row.payload), revision: row.feedback_revision,
        createdAt: row.created_at, feedbackHash: row.payload_hash }));
  }

  listTurn({ turnId, sessionId, projectId = '' } = {}) {
    text(turnId, 200, '对话轮次', true); text(sessionId, 200, '会话身份', true); text(projectId, 90, '项目身份');
    const rows = this.db.prepare(`SELECT item_id,kind,revision,reference_hash FROM knowledge_chat_references
      WHERE turn_id=? AND session_id=? AND project_id=? ORDER BY kind,item_id,revision LIMIT 50`).all(turnId, sessionId, projectId);
    return rows.map(row => this.prepare({ turnId, sessionId, projectId, id: row.item_id, kind: row.kind,
      revision: row.revision || null, referenceHash: row.reference_hash ?? null }));
  }

  prepare(input) {
    const reference = this.#reference(input), history = this.#history(reference);
    return { reference, feedback: history[0] ?? null, expectedRevision: history[0]?.revision ?? 0, history };
  }

  save({ expectedRevision, values = {}, actor = 'local-user', ...identity } = {}) {
    check(Number.isSafeInteger(expectedRevision) && expectedRevision >= 0, '反馈修订无效，请重新打开');
    const adoption = values.adoption ?? 'unknown', observedBenefit = values.observedBenefit ?? 'unknown';
    check(['unknown', 'adopted', 'not_adopted'].includes(adoption), '采用选择无效');
    check(['unknown', 'positive', 'negative'].includes(observedBenefit), '收益选择无效');
    const task = text(values.task ?? '', 2000, '任务说明', adoption === 'adopted');
    const rationale = text(values.rationale ?? '', 2000, '反馈理由');
    check(Array.isArray(values.evidenceRefs ?? []) && (values.evidenceRefs ?? []).length <= 40, '收益依据无效');
    const evidenceRefs = [...new Set((values.evidenceRefs ?? []).map(value => text(value, 500, '收益依据', true)))];
    if (observedBenefit !== 'unknown') {
      check(adoption === 'adopted', '尚未明确采用时，收益必须保持未知');
      check(Boolean(rationale) && evidenceRefs.length > 0, '正面或负面收益需要明确理由和可追溯依据');
    }
    const payload = { contract: 'reference-feedback/v1', adoption, observedBenefit, task, rationale,
      evidenceRefs, actor: text(actor, 80, '反馈人', true), source: 'human-observation' };
    const body = canonical(payload);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const reference = this.#reference(identity), history = this.#history(reference), current = history[0];
      // 重复确认同一个决定只返回已有回执，不重复累计；不同更正必须核对打开时的版本。
      if (current?.feedbackHash === sha256(body)) {
        this.db.exec('COMMIT');
        return { reference, feedback: current, duplicate: true };
      }
      if ((current?.revision ?? 0) !== expectedRevision) throw new KnowledgeConflict('反馈已在另一处更新，未覆盖。请重新打开核对；当前输入保留。');
      const revision = expectedRevision + 1, createdAt = new Date().toISOString();
      this.db.prepare(`INSERT INTO knowledge_reference_feedback
        (turn_id,kind,item_id,knowledge_revision,feedback_revision,created_at,payload,payload_hash) VALUES(?,?,?,?,?,?,?,?)`)
        .run(reference.turnId, reference.kind, reference.id, reference.revision ?? 0, revision, createdAt, body, sha256(body));
      this.db.exec('COMMIT');
      return { reference, feedback: { ...payload, revision, createdAt, feedbackHash: sha256(body) }, duplicate: false };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
