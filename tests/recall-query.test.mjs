// 只验证召回问题投影；不改变用户原文、技能身份或调用许可。
import test from 'node:test';
import assert from 'node:assert/strict';
import { recallQueryOf } from '../src/knowledge/recall-query.mjs';

test('显式技能完整身份不参与经验匹配', () => {
  assert.equal(recallQueryOf('/skill:pstack:principle-prove-it-works 重试前如何核对幂等性？'), '重试前如何核对幂等性？');
});
test('跨行问题完整保留', () => {
  assert.equal(recallQueryOf('  /skill:matt:domain-modeling\n核对术语\n并保留例外  '), '核对术语\n并保留例外');
});
test('只有技能身份时不把身份当问题', () => {
  assert.equal(recallQueryOf('/skill:pstack:example'), '');
});
test('普通问题仅去除两端空白', () => {
  assert.equal(recallQueryOf('  如何处理  并发写入？  '), '如何处理  并发写入？');
});
test('正文内的协议样式文本保持原样', () => {
  const value = '请解释 /skill:matt:tdd 的使用方式';
  assert.equal(recallQueryOf(value), value);
});
test('其它 slash 输入不猜测改写', () => {
  assert.equal(recallQueryOf('/经验 并发'), '/经验 并发');
  assert.equal(recallQueryOf('/domain-modeling 术语'), '/domain-modeling 术语');
});
test('空输入得到空查询', () => {
  assert.equal(recallQueryOf(null), '');
  assert.equal(recallQueryOf('   '), '');
});
