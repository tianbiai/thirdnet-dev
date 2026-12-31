// sec-severity.mjs 的单测：node --test plugins/thirdnet-fullstack/skills/tool-sec-test/scripts/sec-severity.test.mjs
// 两张映射表与 proposeSeverity 都是纯常量 / 纯函数，逐项对照 references/report-format.md 第 1 节。
import assert from 'node:assert/strict'
import test from 'node:test'
import { SCANNER_SEVERITY, TYPE_SEVERITY, proposeSeverity } from './sec-severity.mjs'

test('TYPE_SEVERITY / proposeSeverity：18 项与 report-format.md 第 1 节一致；类型键优先、其次原始级别', () => {
  assert.equal(Object.keys(TYPE_SEVERITY).length, 18); assert.equal(TYPE_SEVERITY['idor-write'], 'Major'); assert.equal(TYPE_SEVERITY['secret-field'], 'Critical')
  assert.equal(proposeSeverity({ type: 'stored-xss' }), 'Critical'); assert.equal(proposeSeverity({ type: 'other', rawSeverity: 'High' }), 'Major')
  assert.equal(proposeSeverity({ type: 'other', rawSeverity: 'Medium' }), 'Minor'); assert.equal(proposeSeverity({}), 'Info')
})

test('两张表都冻结；SCANNER_SEVERITY 的六档映射照 report-format.md 第二张表；原始级别不分大小写、认不出记 Info', () => {
  assert.equal(Object.isFrozen(TYPE_SEVERITY), true)
  assert.equal(Object.isFrozen(SCANNER_SEVERITY), true)
  assert.deepEqual({ ...SCANNER_SEVERITY }, { Critical: 'Critical', High: 'Major', Medium: 'Minor', Low: 'Info', Informational: 'Info', Unknown: 'Info' })
  assert.equal(proposeSeverity({ type: 'sqli', rawSeverity: 'Low' }), 'Critical', '类型键对得上就查类型表，不看原始级别')
  assert.equal(proposeSeverity({ rawSeverity: 'high' }), 'Major')
  assert.equal(proposeSeverity({ type: 'no-such-type', rawSeverity: 'Bogus' }), 'Info')
  assert.equal(proposeSeverity(), 'Info')
})
