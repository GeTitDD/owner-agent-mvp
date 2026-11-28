// 灵感只作为人工资料进入已有提炼链；宿主预览绑定完整来源，不把渲染层正文当作输入。
import { randomUUID } from 'node:crypto';
import { canonical, sha256 } from '../utils.mjs';
import { distillMaterial, extractionSkillInfo } from './distill-extractor.mjs';
import { MANUAL_SOURCE_NOTICE, readIdeaExtractionSource } from './idea-source.mjs';

export { MANUAL_SOURCE_NOTICE, readIdeaExtractionSource } from './idea-source.mjs';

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
