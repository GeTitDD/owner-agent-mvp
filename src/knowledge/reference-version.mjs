// 召回与审阅共用实际提供版本；状态、边界和旧灵感正文都不能借当前行静默替换。
import { canonical, sha256 } from '../utils.mjs';
import { lessonContent } from './lesson-content.mjs';
import { decisionStatusOf } from '../memory/decision-status.mjs';

export function memoryReferenceVersion({ row, kind, ownerStore } = {}) {
  const isLesson = kind === 'lesson';
  const shared = isLesson ? row.scope?.layer === 'domain' : row.scope === 'domain';
  const sourceRef = row.sourceRef || (isLesson ? `record:${row.sourceRecordId}` : '');
  // 整理正文的固定尾段是现有持久化权威；仅解析精确格式，不从自由文本猜测条件。
  const boundaries=!isLesson&&sourceRef.startsWith('dreaming:')&&typeof row.content==='string'
    ? /\n\n适用条件：([^\n]+)\n例外 \/ 边界：([^\n]+)\n待核对：([^\n]+)$/u.exec(row.content.trim()):null;
  const projection = {
    contract: 'memory-reference/v1', id: row.id, kind: isLesson ? 'lesson' : 'knowledge',
    revision: isLesson ? null : row.revision,
    payloadHash: isLesson && /^[a-f0-9]{64}$/u.test(row.payloadHash) ? row.payloadHash : null,
    title: isLesson ? row.phenomenon : row.title,
    content: isLesson ? lessonContent(row, { ownerStore }) : (typeof row.content === 'string' ? row.content.trim() : ''),
    status: (row.kind === 'decision' ? decisionStatusOf(row) : row.verificationStatus) ?? null,
    scope: shared ? 'domain' : 'project', projectId: (isLesson ? row.scope?.projectId || row.projectId : row.projectId) || null,
    domains: isLesson ? row.scope?.domainIds ?? [] : row.domains ?? [], sourceRef,
    evidenceRefs: [...new Set([...(row.evidenceRefs ?? []), ...(row.evidence ?? []).map(item => item.ref)])],
    applicability: Array.isArray(row.applicability) ? row.applicability : boundaries?[boundaries[1]]:[],
    exceptions: Array.isArray(row.exceptions) ? row.exceptions : boundaries?[boundaries[2]]:[],
    unknowns: Array.isArray(row.unknowns) ? row.unknowns : boundaries?[boundaries[3]]:[]
  };
  return { ...projection, referenceHash: sha256(canonical(projection)) };
}
