// 隔离的合成记忆；只用本机 SQLite，不访问真实项目或模型。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { dreamingMaterial } from '../../src/knowledge/dreaming-contract.mjs';

export function dreamingFixture(t, { onDisk = false } = {}) {
  const root = onDisk ? fs.mkdtempSync(path.join(os.tmpdir(), 'owner-dreaming-')) : null;
  const filename = root ? path.join(root, 'knowledge.sqlite') : ':memory:';
  const personal = new PersonalKnowledgeStore(filename);
  const cleanups = [];
  t.after(async () => { try { for (const cleanup of cleanups.reverse()) await cleanup(); } finally {
    personal.close(); if (root) fs.rmSync(root, { recursive: true, force: true });
  } });
  const add = (projectId = 'a', changes = {}) => personal.create({ title: '读取失败重试',
    content: '先核对幂等性。适用条件：可重复读取。例外：写入不得直接重试。',
    kind: 'claim', scope: 'project', layer: 'project', projectId, domains: ['software-engineering'],
    evidenceRefs: ['note:retry'], verificationStatus: 'unverified', ...changes });
  const first = add('a'), second = add('a', { title: '幂等读取重试' }), other = add('b');
  const snapshot = (rows = [first, second], projectIds = ['a']) => dreamingMaterial({ personalStore: personal, projectIds, sourceIds: rows.map(row => row.id) });
  return { personal, first, second, other, add, snapshot, root, filename, cleanups };
}

export const dreamingDraft = (material, changes = {}) => ({ kind: 'duplicate', sourceRefs: material.sources.slice(0, 2).map(row => row.ref),
  title: '保留幂等读取的重试边界', proposal: '只对已核对幂等性的读取重试，写入另行确认。', reason: '两条资料提出相同的读取边界，待人工比较。',
  applicability: ['可重复读取且核对副作用'], exceptions: ['非幂等写入不直接重试'], evidenceRefs: ['note:retry'], unknowns: ['合并是否保留全部边界待人工核对'], ...changes });
export const dreamingReply = (material, changes = {}) => JSON.stringify({ candidates: [dreamingDraft(material, changes)] });

export function addSupportedKnowledge(personal, projectId, recordId, changes = {}) {
  const ref = `sandbox:${recordId}`;
  const lesson = personal.addLesson({ projectId, sourceRecordId: recordId, phenomenon: `独立试验 ${projectId} · ${recordId}`,
    mechanism: '合成执行材料', countermeasure: '核对读取边界', verificationStatus: 'unverified', evidenceRefs: [ref] },
    { evidence: [{ recordId, ref, kind: 'sandbox-run', excerpt: '合成执行回执，不是真实质量验收' }] });
  // 测试准备既有人工已验证状态，不把新增经验入口偷偷扩为可创建 verified。
  personal.db.prepare("UPDATE knowledge_lessons SET verification_status='verified' WHERE id=?").run(lesson.id);
  const proposal = personal.submitProposal({ payload: { title: `独立知识 ${projectId}`, content: '仅对幂等读取重试，非幂等写入例外。',
    kind: 'claim', scope: 'project', layer: 'project', projectId, domains: ['software-engineering'], evidenceRefs: [ref], verificationStatus: 'verified', ...changes },
    meta: { sourceLessonIds: [lesson.id], sourceLessonHash: lesson.payloadHash } });
  const reviewed = personal.reviewProposal(proposal.id, { decision: 'approved' });
  return { unit: personal.get(reviewed.applied_id), lesson, ref };
}
