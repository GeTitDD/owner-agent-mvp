// 召回与审阅共用实际提供版本；状态、边界和旧灵感正文都不能借当前行静默替换。
import { canonical, sha256 } from '../utils.mjs';
import { lessonContent } from './lesson-content.mjs';
import { readReviewedSourceNotes } from './reviewed-source.mjs';
import { decisionStatusOf } from '../memory/decision-status.mjs';

// 审阅已经把人工确认的边界保存在正文尾段；只读这个固定段，不回查可能已变化的来源。
const reviewedBoundaries = (sourceRef, content) => {
  if (!/^knowledge-loop:lesson:[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(sourceRef) || typeof content !== 'string') return null;
  const marker = '\n\n适用条件：';
  const start = content.lastIndexOf(marker);
  if (start < 0) return null;
  const fields = content.slice(start + marker.length).trim().split('\n例外 / 边界：');
  // 多行值原样保留；同段存在重复分隔行时不能猜测哪一处是人工字段。
  if (fields.length !== 2 || fields.some(value => !value.trim())) return null;
  return { applicability: [fields[0].trim()], exceptions: [fields[1].trim()] };
};

export function memoryReferenceVersion({ row, kind, ownerStore } = {}) {
  const isLesson = kind === 'lesson';
  const shared = isLesson ? row.scope?.layer === 'domain' : row.scope === 'domain';
  const sourceRef = row.sourceRef || (isLesson ? `record:${row.sourceRecordId}` : '');
  // 整理正文的固定尾段是现有持久化权威；仅解析精确格式，不从自由文本猜测条件。
  const boundaries=!isLesson&&sourceRef.startsWith('dreaming:')&&typeof row.content==='string'
    ? /\n\n适用条件：([^\n]+)\n例外 \/ 边界：([^\n]+)\n待核对：([^\n]+)$/u.exec(row.content.trim()):null;
  const reviewed = !isLesson ? reviewedBoundaries(sourceRef, row.content) : null;
  const sourceNotes = !isLesson && sourceRef.startsWith('knowledge-loop:') ? readReviewedSourceNotes(row.content) : null;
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
    applicability: Array.isArray(row.applicability) ? row.applicability : boundaries?[boundaries[1]]:reviewed?.applicability??[],
    exceptions: Array.isArray(row.exceptions) ? row.exceptions : boundaries?[boundaries[2]]:reviewed?.exceptions??[],
    unknowns: Array.isArray(row.unknowns) ? row.unknowns : boundaries?[boundaries[3]]:sourceNotes?.unknowns??[]
  };
  return { ...projection, referenceHash: sha256(canonical(projection)) };
}
