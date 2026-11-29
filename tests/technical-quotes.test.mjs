// 原文比较式只作不可执行的数据；校验仅保证可识别简单表达式的字面对应。
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceComparisons, assertSourceComparisons } from '../src/knowledge-loop/technical-quotes.mjs';

test('简单比较保留成员链、可选链、运算符、负数与小数并去重', () => {
  assert.deepEqual(sourceComparisons('if (requestId !== currentId || view?.caseId !== expected.caseId || retries <= -1.5) return; requestId !== currentId;'), [
    'requestId !== currentId', 'view?.caseId !== expected.caseId', 'retries <= -1.5'
  ]);
});

test('不把算术、调用、下标、空白成员链或链式比较截成简单比较', () => {
  for (const text of ['a + b < limit', 'a*b < limit', 'a < limit + offset', 'a < limit*2', 'a < lookup()', 'a < values[0]', 'a < expected . limit', 'a < b < c']) {
    assert.deepEqual(sourceComparisons(text), [], text);
  }
});

test('拒绝原文引用中的标识符、大小写和比较符漂移，推断与未知不冒充原文', () => {
  const original = ['requestId !== currentId', 'view?.caseId !== expected.caseId'];
  assert.doesNotThrow(() => assertSourceComparisons({ countermeasure: '原文 requestId!==currentId 时返回', inferences: ['原文记载 view?.caseId !== expected.caseId'] }, original));
  for (const value of ['seq !== currentId', 'requestId === currentId', 'view?.caseID !== expected.caseId']) {
    assert.throws(() => assertSourceComparisons({ countermeasure: value }, original), /技术比较.*原文/u);
    assert.throws(() => assertSourceComparisons({ inferences: ['原文记载：' + value] }, original), /技术比较.*原文/u);
  }
  assert.doesNotThrow(() => assertSourceComparisons({ inferences: ['推断：retries > limit 也可能造成问题'], unknowns: ['是否需要 age >= expiry 尚待核对'] }, original));
});

test('没有可识别的源比较时不扩大校验范围，非法宿主元数据则拒绝', () => {
  assert.doesNotThrow(() => assertSourceComparisons({ countermeasure: 'x === y' }, []));
  assert.doesNotThrow(() => assertSourceComparisons({ countermeasure: 'x === y' }));
  assert.throws(() => assertSourceComparisons({}, 'forged'), /依据无效/u);
});
