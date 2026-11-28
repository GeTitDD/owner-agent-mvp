// 来源说明属于接受时的知识修订，不随来源变化补写；格式歧义必须保留未知。
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewedSourceNotes, readReviewedSourceNotes } from '../src/knowledge/reviewed-source.mjs';
import { knowledgeReviewEdits } from '../src/knowledge/experience-review.mjs';
import { memoryReferenceVersion } from '../src/knowledge/reference-version.mjs';
const tail = '\n\n适用条件：同一进程\n例外 / 边界：跨进程未知';
const source = { facts: ['来源记录了 3 次返回'], inferences: ['原文解释\n待核对：不是字段\n- 也不是新条目\r\n\t原样保留'], unknowns: ['预期 ID 是否允许 undefined 未知', '运行时未核对\n来源提炼记录仍是数据'] };

test('来源分类按可阅读列表完整往返，保留多行、相似标题和空分类', () => {
  assert.deepEqual(readReviewedSourceNotes('正文' + reviewedSourceNotes(source) + tail), source);
  const onlyUnknown = { unknowns: ['未测试'] };
  assert.deepEqual(readReviewedSourceNotes('正文' + reviewedSourceNotes(onlyUnknown) + tail), { facts: [], inferences: [], unknowns: ['未测试'] });
  assert.equal(reviewedSourceNotes({}), '');
});

test('拒绝畸形来源说明，不把自由正文或旧尾段推断成来源分类', () => {
  const notes = reviewedSourceNotes(source);
  for (const content of ['正文'+tail, '正文'+notes, '正文'+notes.replace('推断记录：','其他说明：')+tail, '正文'+notes+'\n任意附言'+tail, '正文'+notes.replace('- 预期 ID','预期 ID')+tail]) {
    assert.equal(readReviewedSourceNotes(content), null);
  }
  for (const meta of [{ unknowns: '非数组' }, { facts: [null] }, { inferences: Array(41).fill('a') }, { unknowns: ['a'.repeat(501)] }]) {
    assert.throws(() => reviewedSourceNotes(meta), /来源提炼记录格式无效/u);
  }
});

test('只读取已知知识提炼来源，不从自由文本恢复未知项；空来源不改变旧版本哈希', () => {
  const row = { id: 'a', revision: 1, title: '标题', content: '正文'+reviewedSourceNotes(source)+tail, sourceRef: 'manual:note' };
  assert.deepEqual(memoryReferenceVersion({row,kind:'knowledge'}).unknowns, []);
  assert.deepEqual(memoryReferenceVersion({row:{...row,sourceRef:'knowledge-loop:lesson:a'},kind:'knowledge'}).unknowns, source.unknowns);
  const old = {...row,content:'正文'+tail,sourceRef:'knowledge-loop:lesson:a'};
  assert.deepEqual(memoryReferenceVersion({row:old,kind:'knowledge'}),memoryReferenceVersion({row:{...old,content:'正文'+reviewedSourceNotes({})+tail},kind:'knowledge'}));
});

test('来源分类与正文合计超限时拒绝，不以截断原始未知项换取接受', () => {
  const proposal = {payload:{projectId:'a'},meta:{unknowns:Array.from({length:12},(_,i)=>i+'x'.repeat(498))}};
  assert.throws(()=>knowledgeReviewEdits(proposal,{title:'标题',content:'文'.repeat(20000),applicability:'条件',exceptions:'例外',scope:'project'}),/合计超过 25000 字/u);
});
