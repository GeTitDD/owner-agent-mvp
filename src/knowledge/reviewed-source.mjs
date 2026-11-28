// 把候选当时的分类说明固化到知识正文；以后召回不能回查已变化的经验或审核元数据。
const marker = '\n\n来源提炼记录（内容确认不等于验证）：\n';
const fields = [['facts', '事实记录'], ['inferences', '推断记录'], ['unknowns', '待核对']];
const empty = '（未记录）';
const validItems = items => Array.isArray(items) && items.length <= 40
  && items.every(item => typeof item === 'string' && item.trim() && item.length <= 500 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(item));

/** 用普通 Markdown 列表保留多行原话；续行缩进使来源内的同名标题不能变成字段分隔符。 */
export function reviewedSourceNotes(meta = {}) {
  const source = Object.fromEntries(fields.map(([key]) => [key, meta[key] ?? []]));
  if (fields.some(([key]) => !validItems(source[key]))) throw Error('来源提炼记录格式无效，未接受知识；原输入已保留。');
  if (fields.every(([key]) => !source[key].length)) return '';
  return marker + fields.map(([key, label]) => label + '：\n' + (source[key].length
    ? source[key].map(item => '- ' + item.replaceAll('\n', '\n  ')).join('\n') : empty)).join('\n');
}

/** 仅解析紧邻审核条件尾段的完整宿主格式；不猜测自由正文，也不补读新版来源。 */
export function readReviewedSourceNotes(content) {
  if (typeof content !== 'string') return null;
  const boundary = content.lastIndexOf('\n\n适用条件：');
  if (boundary < 0) return null;
  const prefix = content.slice(0, boundary), start = prefix.lastIndexOf(marker);
  if (start < 0) return null;
  const lines = prefix.slice(start + marker.length).split('\n'), result = {};
  let index = 0;
  for (const [key, label] of fields) {
    if (lines[index++] !== label + '：') return null;
    const items = [];
    if (lines[index] === empty) index++;
    else {
      while (index < lines.length && (lines[index].startsWith('- ') || lines[index].startsWith('  '))) {
        const line = lines[index++];
        if (line.startsWith('- ')) items.push(line.slice(2));
        else if (items.length) items[items.length - 1] += '\n' + line.slice(2);
        else return null;
      }
      if (!items.length) return null;
    }
    if (!validItems(items)) return null;
    result[key] = items;
  }
  return index === lines.length ? result : null;
}
