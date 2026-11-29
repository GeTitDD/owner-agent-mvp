// 只投影已提供引用与人工反馈；历史标题来自当轮卡片，不查询当前知识替换旧内容。
import { canonical, sha256 } from '../utils.mjs';
const adoptionLabel = value => ({ adopted: '已采用', not_adopted: '未采用', unknown: '尚未决定' })[value] ?? '尚未决定';
const benefitLabel = value => ({ positive: '人工观察：正面', negative: '人工观察：负面', unknown: '未知' })[value] ?? '未知';
const versionLabel = reference => reference.kind === 'knowledge' ? `知识 r${reference.revision}` : reference.referenceHash ? `经验 ${reference.referenceHash.slice(0, 12)}` : '经验版本未知（旧记录未保存）';

export function feedbackSelectionReply({ views, titles = new Map(), task = '' }) {
  return { text: views.length ? '选择这次任务中要反馈的具体引用；打开与取消均不保存决定。' : '这轮没有可核对的完成对话引用，未保存反馈。',
    blocks: views.map(view => ({ type: 'kv', title: titles.get(`${view.reference.kind}:${view.reference.id}`) || view.reference.id,
      rows: [['提供版本', versionLabel(view.reference)], ['采用', adoptionLabel(view.feedback?.adoption)], ['收益', benefitLabel(view.feedback?.observedBenefit)]],
      actions: [{ id: 'edit-reference-feedback', label: '记录 / 更正反馈' }], feedbackIdentity: view.reference, referenceTask: task })) };
}

export function referenceFeedbackForm(view, { title = '', task = '' } = {}) {
  const reference = view.reference, feedback = view.feedback;
  return { type: 'review', kind: 'feedback', editKind: 'feedback', title: title || '采用与收益反馈',
    proposalId: `feedback_${sha256(canonical({turnId:reference.turnId,kind:reference.kind,id:reference.id,revision:reference.revision})).slice(0,40)}`,
    expectedHash: sha256(canonical({ reference, expectedRevision: view.expectedRevision })),
    feedbackIdentity: reference, expectedFeedbackRevision: view.expectedRevision, projectId: reference.projectId,
    rows: [['提供版本', versionLabel(reference)], ['完整引用版本', reference.referenceHash || '旧记录未保存，无法核对'],
      ['说明', '只记录本次人工决定，不改变原知识或验证状态；采用不等于产生收益。'],
      ['反馈历史', view.history.slice(0, 10).map(row => `反馈 r${row.revision} · ${adoptionLabel(row.adoption)} · ${benefitLabel(row.observedBenefit)} · ${row.createdAt}`).join('\n') || '尚无反馈']],
    editValues: { adoption: feedback?.adoption || 'unknown', observedBenefit: feedback?.observedBenefit || 'unknown',
      task: feedback?.task || task, rationale: feedback?.rationale || '', evidenceRefs: (feedback?.evidenceRefs || []).join('\n') },
    note: '默认未知。正面或负面收益须填写理由与可追溯依据，仅作为人工观察记录。', actions: [{id:'save-feedback',label:'保存本机反馈'},{id:'cancel-feedback',label:'暂不记录'}] };
}

export function referenceFeedbackReceipt(result, { title = '' } = {}) {
  const feedback = result.feedback;
  return { type: 'kv', title: title || '采用与收益反馈回执', feedbackIdentity: result.reference, referenceTask: feedback.task,
    rows: [['结果', result.duplicate ? '已有同一决定，没有重复保存' : `已保存反馈 r${feedback.revision}`],
      ['提供版本', versionLabel(result.reference)], ['采用', adoptionLabel(feedback.adoption)], ['收益', benefitLabel(feedback.observedBenefit)],
      ['任务', feedback.task || '未填写'], ['理由', feedback.rationale || '未填写'], ['依据', feedback.evidenceRefs.join('；') || '未提供，收益保持未知'],
      ['性质', '人工反馈；不等于独立验证，不触发知识升级']], actions: [{ id: 'edit-reference-feedback', label: '核对历史 / 更正' }] };
}


/** 多条知识时让人选择当轮具体引用；这里只定位工作台，不作内容确认或反馈决定。 */
export function referenceKnowledgeSelectionReply({ views, titles = new Map(), items = new Map() }) {
  return { text: '选择要在本机工作台核对的知识；打开不保存修改，旧会话引用保留。',
    blocks: views.filter(view => view.reference.kind === 'knowledge').map(view => ({ type: 'kv',
      title: titles.get(`knowledge:${view.reference.id}`) || view.reference.id,
      rows: [['来源项目', items.get(`knowledge:${view.reference.id}`)?.projectName || items.get(`knowledge:${view.reference.id}`)?.projectId || '旧记录未保存来源项目名称'], ['引用版本', `r${view.reference.revision} · ${items.get(`knowledge:${view.reference.id}`)?.statusLabel || '状态以原引用为准'}`], ['说明', '将显示当前可编辑版本，并标明它与会话引用修订的关系。']],
      actions: [{ id: 'open-knowledge-workbench', label: '打开这条知识' }], feedbackIdentity: view.reference })) };
}
