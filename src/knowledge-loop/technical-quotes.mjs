// 仅校对简单技术比较的字面保真，不执行原文，也不把匹配当成运行正确或完整性证明。
const member = String.raw`[A-Za-z_$][A-Za-z0-9_$]*(?:(?:\?\.|\.)[A-Za-z_$][A-Za-z0-9_$]*)*`;
const operand = String.raw`(?:${member}|-?\d+(?:\.\d+)?)`;
const comparison = new RegExp(String.raw`(?<![A-Za-z0-9_$?.])(${member})\s*(===|!==|==|!=|<=|>=|<|>)\s*(${operand})(?![A-Za-z0-9_$?.(+<>=!\-])`, 'gu');
const keyOf = value => value.replace(/\s+/gu, '');

/** 只识别成员/标识符与成员/数字的简单比较；不截取算术或调用表达式的半截操作数。 */
export function sourceComparisons(text) {
  const raw = String(text ?? ''), expressions = new Set();
  for (const match of raw.matchAll(comparison)) {
    const before = raw.slice(0, match.index).trimEnd(), after = raw.slice(match.index + match[0].length).trimStart();
    if (/[+\-*/%<>]$/u.test(before) || /(?:==|!=)$/u.test(before) || /^[+\-*/%?[(.<>=!]/u.test(after)) continue;
    expressions.add(`${match[1]} ${match[2]} ${match[3]}`);
  }
  return [...expressions];
}

/** 原文关系由宿主从实际发送的范围生成；模型不能自报或改写这份依据。 */
export function assertSourceComparisons(draft, relations) {
  if (relations === undefined || relations === null) return;
  if (!Array.isArray(relations) || relations.length > 512 || relations.some(value => typeof value !== 'string' || value.length > 1000)) {
    throw new Error('原文技术比较依据无效，未保存经验');
  }
  if (!relations.length) return;
  const allowed = new Set(relations.map(keyOf));
  const claimed = [draft.countermeasure, ...(draft.facts ?? []), ...(draft.inferences ?? []).filter(value => /^原文/u.test(value))];
  for (const text of claimed) {
    for (const expression of sourceComparisons(text)) {
      if (!allowed.has(keyOf(expression))) throw new Error('技术比较无法逐字对应原文：请保留原标识符和比较符，明确区分原文与推断；本条未保存，可重新预览后重试。');
    }
  }
}
