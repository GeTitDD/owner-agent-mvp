// 保守记录成功完成对话中已提供的引用；与任务执行 Usage 分离，不能据此推断采纳或收益。
import { canonical, sha256 } from '../utils.mjs';

export function recordCompletedChatReferences({ personalStore, memory, result, turnId, sessionId, projectId = '' } = {}) {
  if (!result?.ok || result.status !== 'ok') return { status: 'not-recorded', count: 0 };
  const items = memory?.items ?? [];
  if (!items.length) return { status: 'empty', count: 0 };
  try {
    const references = items.map(({ id, kind, revision, payloadHash, referenceHash }) => ({ id, kind, revision: revision ?? null,
      payloadHash: payloadHash ?? null, referenceHash: referenceHash ?? null }));
    const receipt = personalStore.recordChatReferences({ turnId, sessionId, projectId,
      contextHash: sha256(canonical({ text: memory.text, references, activeMemory:memory.activeMemory??null })), items: references });
    return { status: 'recorded', count: receipt.count };
  } catch {
    // 回答已完成，计量故障不能把它改成模型失败；由调用方向人明确报告未保存。
    return { status: 'failed', count: 0, reason: '本轮引用记录未保存；回答仍保留，不计入引用次数。' };
  }
}


const referenceKey = item => canonical([item.kind ?? '', item.id ?? '', item.revision ?? null, item.referenceHash || sha256(canonical(item))]);

/** 普通条目的修订也属于模型依据；只有指针相同不代表先前整段上下文仍可复用。 */
export function memoryContextFingerprint(memory) {
  if (!memory) return '';
  const items = Array.isArray(memory.items) ? memory.items : [];
  return sha256(canonical({ active: memory.activeMemory?.fingerprint ?? '',
    references: items.map(referenceKey).sort(), legacyText: !items.length && memory.text ? sha256(memory.text) : '' }));
}

/** 只比较本轮允许提供的引用与已落库回执，不读新版正文去猜历史回答是否仍然成立。 */
export function chatReferenceTurnIsCurrent({ personalStore, memory, turnId, sessionId, projectId = '' } = {}) {
  if (!personalStore?.db || !turnId || !sessionId) return false;
  const rows = personalStore.db.prepare(`SELECT kind,item_id AS id,revision,reference_hash AS referenceHash
    FROM knowledge_chat_references WHERE turn_id=? AND session_id=? AND project_id=?`).all(turnId, sessionId, projectId);
  if (!rows.length) return false;
  const current = new Set((memory?.items ?? []).filter(item => /^[a-f0-9]{64}$/u.test(item.referenceHash ?? '')).map(referenceKey));
  return rows.every(row => /^[a-f0-9]{64}$/u.test(row.referenceHash ?? '')
    && current.has(referenceKey({ ...row, revision: row.revision || null })));
}
