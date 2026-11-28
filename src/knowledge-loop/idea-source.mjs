// 同一份人工原文的归属、版本与节选投影；提炼预览和旧证据核对共用，不读取外部文件。
import { canonical, sha256, flatText, requireId } from '../utils.mjs';
import { sourceComparisons } from './technical-quotes.mjs';

export const MANUAL_SOURCE_NOTICE = '人工记录，未经独立运行核对；事实与已证实机制必须为空，观察和解释只能作为有归因的推断。';
const fullHash = item => sha256(canonical({ id: item.id, projectId: item.projectId ?? null,
  title: item.title || '', rawText: item.rawText || item.title || '' }));

/** 只取明确指认的一条原文，不抓链接、不读整理缓存或附带文件。 */
export function readIdeaExtractionSource({ ownerStore, projectId, ideaId }) {
  requireId(projectId, 'project'); requireId(ideaId, 'idea');
  const project = ownerStore.getProject(projectId);
  if (!project || project.status === 'archived') throw Error('先明确选择一个可用的已登记项目。');
  const header = ownerStore.getIdeaSourceHeader(ideaId);
  if (!header) throw Error('原始灵感已不存在，请重新选择资料。');
  if (header.projectId && header.projectId !== projectId) throw Error('这条原文属于另一项目，未读取正文或发送模型。');
  const item = ownerStore.getIdeaItem(ideaId);
  if (!item || item.projectId !== header.projectId) throw Error('来源归属已变化，请重新选择资料。');
  const original = String(item.rawText || item.title || '');
  const normalized = flatText(original).replace(/[\u0000-\u001f\u007f]/gu, ' ');
  if (!normalized.trim()) throw Error('原始灵感没有可提炼的正文。');
  const sourceHash = fullHash(item);
  const sourceRecordId = `idea:${ideaId}@${sourceHash}`;
  const evidence = [];
  for (let offset = 0; offset < Math.min(normalized.length, 1760); offset += 220) {
    evidence.push({ ref: `${sourceRecordId}:${evidence.length + 1}`, kind: 'idea', excerpt: normalized.slice(offset, offset + 220), sourceHash });
  }
  const record = { id: sourceRecordId, projectId, taskTitle: flatText(item.title, 160), occurredAt: item.createdAt || null,
    sourceKind: 'manual-note', sourceId: ideaId, sourceHash, sourceNotice: MANUAL_SOURCE_NOTICE,
    sourceRelations: sourceComparisons(normalized.slice(0, 1760)),
    status: 'recorded', testStatus: 'unknown', changedFiles: [], evidenceRefs: evidence.map(row => row.ref) };
  return { record, evidence, projectRoot: project.root, projectName: project.name || projectId,
    source: { ideaId, projectId, sourceHash, sourceRecordId, globalIdea: !item.projectId,
      originalCharacters: original.length, normalizedCharacters: normalized.length, sentCharacters: evidence.reduce((n, row) => n + row.excerpt.length, 0),
      truncated: normalized.length > 1760 }, original };
}
