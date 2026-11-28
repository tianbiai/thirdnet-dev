// skill-gate.mjs 的纯函数测试（node:test，零依赖）
// 运行：node --test hooks/skill-gate.test.mjs   （或从仓库根：node --test plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { collectSkillCalls, requiredFrontendSkills } from './skill-gate.mjs'

// 与脚本内缓存文件名同一算法
const cacheFile = (t) => path.join(os.tmpdir(),
  'thirdnet-skillgate-' + crypto.createHash('sha1').update(t).digest('hex').slice(0, 16) + '.json')

// 建一个临时 transcript（及其缓存）并在用例结束后清理
function tempTranscript(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'))
  const file = path.join(dir, 'transcript.jsonl')
  fs.rmSync(cacheFile(file), { force: true })
  if (content !== undefined) fs.writeFileSync(file, content)
  t.after(() => {
    fs.rmSync(cacheFile(file), { force: true })
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return file
}

test('transcript 为空文件：fail-open 返回 null 且不写缓存', (t) => {
  const file = tempTranscript(t, '')
  assert.equal(collectSkillCalls(file), null)
  assert.equal(fs.existsSync(cacheFile(file)), false)
})

test('内容非空但无任何可识别行：同样 fail-open 且不写缓存', (t) => {
  // ZCode 等 harness 的 transcript 格式未知时，不得一律拦截
  const file = tempTranscript(t, 'not json at all\n')
  assert.equal(collectSkillCalls(file), null)
  assert.equal(fs.existsSync(cacheFile(file)), false)
})

test('能识别 Skill 调用（裸名与前缀名）', (t) => {
  const file = tempTranscript(t, JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', name: 'Skill', input: { skill: 'thirdnet-fullstack:vue-best-practices' } },
  ] } }) + '\n')
  assert.ok(collectSkillCalls(file).has('thirdnet-fullstack:vue-best-practices'))
})

test('反斜杠与正斜杠路径得到相同的路由', () => {
  assert.deepEqual(
    requiredFrontendSkills('D:\\x\\frontend\\web\\src\\stores\\a.ts', false),
    requiredFrontendSkills('D:/x/frontend/web/src/stores/a.ts', false),
  )
})
