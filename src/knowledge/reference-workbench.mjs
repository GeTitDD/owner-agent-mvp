// 从已提供的会话引用定位工作台；打开只核对身份，不替用户保存或用新版冒充旧引用。
import { sha256 } from '../utils.mjs';
import { ReferenceFeedbackStore } from './reference-feedback.mjs';
export function referenceWorkbenchTarget({ personalStore, identity } = {}) {
  const { reference } = new ReferenceFeedbackStore({ personalStore }).prepare(identity);
  if (reference.kind !== 'knowledge') throw Error('这条是经验草稿，请先在原会话审阅；未打开其它知识。');
  if (!/^[a-f0-9]{64}$/u.test(reference.referenceHash ?? '')) throw Error('旧引用缺少完整版本摘要，不能自动定位；请从知识工作台手动核对。');
  const current = personalStore.db.prepare('SELECT revision,sync_archived_at FROM personal_units WHERE id=?').get(reference.id);
  if (!current || current.sync_archived_at) throw Error('这条知识已移除或归档，原会话引用仍保留；未打开其它条目。');
  const cited = personalStore.db.prepare('SELECT payload,payload_hash FROM personal_revisions WHERE unit_id=? AND revision=?').get(reference.id, reference.revision);
  if (!cited || sha256(cited.payload) !== cited.payload_hash) throw Error('所引用的知识修订缺失或摘要不匹配，未用当前正文代替旧引用。');
  return { id: reference.id, revision: reference.revision, currentRevision: current.revision };
}
