// 灵感只作为人工资料进入已有提炼链；宿主预览绑定完整来源，不把渲染层正文当作输入。
import { randomUUID } from 'node:crypto';
import { canonical, sha256, flatText, requireId } from '../utils.mjs';
import { distillMaterial, extractionSkillInfo } from './distill-extractor.mjs';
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

/** 短时单次外发许可仅留在宿主内存；重启或重试须再次展示资料并确认。 */
export class IdeaExtractionPreviews {
  constructor({ ownerStore, now = () => Date.now(), ttlMs = 600000, skillInfo = extractionSkillInfo } = {}) {
    this.owner = ownerStore; this.now = now; this.ttlMs = ttlMs; this.skillInfo = skillInfo; this.previews = new Map();
  }
  preview({ ideaId, projectId, model = '' }) {
    for (const [key, value] of this.previews) if (value.expiresAt <= this.now()) this.previews.delete(key);
    if (this.previews.size >= 64) this.previews.delete(this.previews.keys().next().value);
    const source = readIdeaExtractionSource({ ownerStore: this.owner, projectId, ideaId });
    const selectedSkill = this.skillInfo(); const material = distillMaterial(source);
    const token = randomUUID(), expiresAt = this.now() + this.ttlMs;
    this.previews.set(token, { ideaId, projectId, model, root: source.projectRoot, sourceHash: source.source.sourceHash,
      inputHash: sha256(canonical(material)), version: selectedSkill.version, policyVersion: selectedSkill.policyVersion, expiresAt });
    return { ok: true, token, expiresAt: new Date(expiresAt).toISOString(), projectName: source.projectName,
      model, selectedSkill, material, source: source.source, notice: MANUAL_SOURCE_NOTICE };
  }
  prepare({ token, projectId, confirmed, model }) {
    if (confirmed !== true) throw Error('请先预览资料并明确确认发送；没有调用模型。');
    const saved = typeof token === 'string' ? this.previews.get(token) : null;
    if (!saved || saved.expiresAt <= this.now()) { this.previews.delete(token); throw Error('预览已过期或已使用，请重新预览并确认。'); }
    if (saved.projectId !== projectId) throw Error('项目与预览不一致，请切回来源项目后重新预览。');
    const source = readIdeaExtractionSource({ ownerStore: this.owner, projectId, ideaId: saved.ideaId });
    const skill = this.skillInfo();
    if (saved.model !== model || saved.root !== source.projectRoot || saved.version !== skill.version || saved.policyVersion !== skill.policyVersion
      || saved.sourceHash !== source.source.sourceHash || saved.inputHash !== sha256(canonical(distillMaterial(source)))) {
      this.previews.delete(token); throw Error('来源、模型、方法或项目位置已变化；请重新预览再确认，未调用模型。');
    }
    this.previews.delete(token);
    return { ...source, selectedSkill: skill };
  }
  cancel({ token, projectId }) {
    const saved = this.previews.get(token);
    if (saved && saved.projectId !== projectId) throw Error('请切回这张预览的项目再取消。');
    this.previews.delete(token); return { ok: true };
  }
}

/** 打开的是当前原文，明确核对与经验中固定版本的关系，不能以新版替代旧引用。 */
export function openIdeaExtractionSource({ ownerStore, personalStore, projectId, lessonId, sourceRecordId = '' }) {
  const lesson = personalStore.getLesson(lessonId);
  if (!lesson || lesson.projectId !== projectId) throw Error('这条经验不属于当前项目。');
  const selected = sourceRecordId || lesson.extractions?.findLast(row => row.sourceRecordId.startsWith('idea:'))?.sourceRecordId || lesson.sourceRecordId;
  const known = new Set([lesson.sourceRecordId, ...(lesson.extractions ?? []).map(row => row.sourceRecordId)]);
  const match = /^idea:([a-zA-Z0-9][a-zA-Z0-9._-]{0,79})@([a-f0-9]{64})$/u.exec(selected || '');
  if (!known.has(selected) || !match) throw Error('这条经验没有对应的人工原文版本指针。');
  const [, ideaId, expectedHash] = match;
  const source = readIdeaExtractionSource({ ownerStore, projectId, ideaId });
  return { ok: true, original: source.original, matches: source.source.sourceHash === expectedHash,
    expectedHash, currentHash: source.source.sourceHash, ideaId,
    evidence: (lesson.evidence ?? []).filter(row => row.kind === 'idea' && row.recordId === selected).map(row => ({ ref: row.ref, excerpt: row.excerpt })) };
}
