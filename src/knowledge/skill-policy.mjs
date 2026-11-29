// 技能许可由宿主决定；内容版本来自实际字节，不相信模型声称自己调用了什么。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { resolveChatSkill, skillBodyOf, readSkillDeclaration } from './chat-catalog.mjs';
import { createProjectScope } from '../chat-project-tools.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
export function skillSnapshot(entry) {
  const file = fs.realpathSync(entry.path);
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > 512 * 1024) throw new Error('技能正文不是普通文件或超过 512 KiB');
  const raw = fs.readFileSync(file);
  const body = skillBodyOf(raw.toString('utf8'));
  if (!body) throw new Error('技能正文为空');
  return { id: entry.id, name: entry.name || entry.id, source: entry.origin || entry.source || 'unknown', path: file,
    version: digest(raw), body, ...readSkillDeclaration(file, raw.toString('utf8')), identity: `${info.dev}:${info.ino}` };
}

/** 只记录本轮实际交给模型的内容；目录或正文中途变化要求下一轮重新选择。 */
export function createSkillTurn({ skills = [], implicitIds = [], explicitId = '', signal } = {}) {
  const catalogue = () => typeof skills === 'function' ? skills() : skills;
  const initial = catalogue();
  const implicit = new Set(implicitIds.map(id => resolveChatSkill(initial, id)?.id).filter(Boolean));
  const explicit = explicitId ? resolveChatSkill(initial, explicitId)?.id : '';
  const snapshots = new Map(initial.map(entry => {
    try { return [entry.id, skillSnapshot(entry)]; }
    catch { return [entry.id, null]; }
  }));
  const records = [];
  let closed = false;
  const check = () => { if (closed || signal?.aborted) throw new Error('本轮已结束，技能许可已撤销'); };
  return {
    // 全目录参与指纹：变更/撤销后不能沿用含旧技能正文的模型上下文。
    fingerprint: digest(JSON.stringify([...snapshots].map(([id, item]) => [id, item?.path, item?.version, item?.policyVersion, item?.source, implicit.has(id), id === explicit]))),
    protectedPaths: initial.map(entry => entry.path).filter(Boolean),
    check,
    provide(id, { resource = '', reason = '' } = {}) {
      check();
      const entry = resolveChatSkill(catalogue(), id);
      if (!entry) throw new Error(`没有这个技能：${id}`);
      if (entry.id !== explicit && !implicit.has(entry.id)) throw new Error(`技能 ${entry.id} 仅显式调用，请在输入区用 /${entry.id} 选择后发送`);
      const previous = snapshots.get(entry.id);
      const current = skillSnapshot(entry);
      if (!previous || previous.version !== current.version || previous.path !== current.path || previous.source !== current.source || previous.policyVersion !== current.policyVersion) {
        throw new Error('技能来源或正文已变化，请刷新后重新提问');
      }
      const mode = entry.id === explicit ? 'explicit' : 'implicit';
      if (mode === 'implicit' && current.explicitOnly) throw new Error('此技能声明仅显式调用，隐式配置不能覆盖声明');
      const selectionReason = String(reason).trim().slice(0, 300);
      if (mode === 'implicit' && !selectionReason) throw new Error('隐式请求须提供 reason，说明此技能与当前问题的关系');
      let body = current.body; let resourceInfo = {};
      if (resource) {
        const scope = createProjectScope(path.dirname(current.path), { check,
          protectedPaths: () => initial.filter(item => item.id !== entry.id).map(item => item.path).filter(Boolean) });
        const resolved = scope.resolve(resource);
        const raw = scope.read(resource);
        if (raw.includes(0)) throw new Error('技能资料只提供普通文本');
        body = raw.toString('utf8');
        resourceInfo = { resource: path.relative(scope.root, resolved.file).split(path.sep).join('/'), resourceVersion: digest(raw) };
      }
      const record = { id: current.id, name: current.name, source: current.source, sourcePath: current.path, version: current.version, mode,
        reason: mode === 'explicit' ? '本轮明确选择' : '属于配置允许的隐式集合，由模型请求正文',
        selectionReason, ...resourceInfo, providedAt: new Date().toISOString() };
      if (!records.some(item => item.id === record.id && item.mode === mode && item.resource === record.resource && item.resourceVersion === record.resourceVersion)) records.push(record);
      return { ...current, ...resourceInfo, body };
    },
    records: () => records.map(item => ({ ...item })),
    close() { closed = true; }
  };
}
