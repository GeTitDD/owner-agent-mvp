// 召回与审阅共用实际提供版本；状态、边界和旧灵感正文都不能借当前行静默替换。
import { canonical, sha256 } from '../utils.mjs';
import { lessonContent } from './lesson-content.mjs';
import { decisionStatusOf } from '../memory/decision-status.mjs';

export function memoryReferenceVersion({ row, kind, ownerStore } = {}) {
  const isLesson = kind === 'lesson';
  const shared = isLesson ? row.scope?.layer === 'domain' : row.scope === 'domain';
  const sourceRef = row.sourceRef || (isLesson ? `record:${row.sourceRecordId}` : '');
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
    applicability: Array.isArray(row.applicability) ? row.applicability : [],
    exceptions: Array.isArray(row.exceptions) ? row.exceptions : [],
    unknowns: Array.isArray(row.unknowns) ? row.unknowns : []
  };
  return { ...projection, referenceHash: sha256(canonical(projection)) };
}
