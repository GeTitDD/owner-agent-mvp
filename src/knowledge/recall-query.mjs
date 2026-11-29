// 技能身份属于调用协议，不能混入经验召回的相关性问题；实际技能授权仍由会话服务处理。
export function recallQueryOf(question) {
  return String(question ?? '').trim().replace(/^\/skill:[^\s]+(?:\s+|$)/u, '').trim();
}
