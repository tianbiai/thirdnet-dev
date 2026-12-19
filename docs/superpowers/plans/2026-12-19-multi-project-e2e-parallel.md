# 多项目并行 E2E 测试 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 支持同一台机器上多个不同 ThirdNet 项目的 E2E 套件同时运行：编排器管理的共享 PostgreSQL/Redis、每项目独立测试库名/Redis 前缀/应用端口、并发 worker 自动分摊。

**Architecture:** 编排器（插件仓）维护一套共享 PG/Redis Compose 栈与项目槽位表，为每个项目生成 `e2e/.e2e-runtime/e2e.isolated.env`（应用端口 + 外部模式数据层配置）；底座（模板仓）读取该文件作为最低优先级配置，并把测试库名规则放宽为受控前缀。项目走底座既有的「外部模式」：每次 up 只清自己的库与自己的 Redis 前缀。

**Tech Stack:** Node.js 22+（编排器，零依赖）、Playwright 测试底座的 Node 环境脚本、Docker Compose、Node 内置 `node:test`。

**Spec:** `docs/superpowers/specs/2026-12-19-multi-project-e2e-parallel-design.md`

## Global Constraints

- 共享基础设施：PostgreSQL 16 + Redis 7，Compose 项目名 `thirdnet-e2e-shared`，宿主机端口 `127.0.0.1:55450` / `127.0.0.1:56395`，固定测试口令 `e2e_pg_secret` / `e2e_redis_secret`，维护库 `postgres`。
- 槽位 `1..19`（槽位 0 保留给旧底座默认端口），端口偏移 `slot * 10`；底座默认端口：后端 5100、Service 5101、微信接口桩 5108、管理后台 3100、小程序 H5 5273、微信自动化 9420。
- 配置优先级：`e2e.isolated.env` < `e2e.local.env` < 进程环境变量（只认 `E2E_*`）；`e2e.local.env` 里已有 `E2E_PG_HOST`/`E2E_REDIS_HOST` 时属于手工外部模式，不写数据层键、不拉起共享基础设施。
- 测试库名规则：`^thirdnet_e2e(_[a-z0-9][a-z0-9_]{0,40})?$` 且长度 ≤ 63；Redis 前缀 `admin.e2e.<slug>.<NN>`（`NN` 为两位零填充槽位号，`slug` 小写字母数字下划线 + 规范路径 6 位短哈希），前缀不得互匹配。
- 底座能力标记 `env/base-capabilities.json`：`{ "baseCapabilitiesVersion": 1, "isolatedEnv": true, "scopedTestDatabase": true }`；老底座缺失时编排器退回旧行为并提示 `thirdnet-template-upgrade`。
- 编排器零依赖、Node 22+、跨 Windows/macOS/Linux；Docker Compose 插件与独立版 `docker-compose` 都要兼容。
- 共享基础设施只由编排器起停，项目 `cleanup` 不停它；只有 `infra down [--purge]` 停止。
- 状态目录默认 `~/.thirdnet-e2e/`，可用 `E2E_ORCHESTRATOR_STATE_DIR` 覆盖；槽位文件 `slots/slot-<n>.json`，租约文件 `runs/*.json`。
- 并发 worker：其他存活轮次数 `k` 时，默认 `max(1, floor(4 / (k + 1)))`；显式 `--workers` 优先；所有 TS 轮次（含老底座）写租约，租约存活判据为 pid 存活 + 启动时间匹配 + 年龄 < 12 小时。
- 槽位回收与硬化：`suiteDir` 已不存在且无存活租约的槽位占用自动回收；`<slug>` 首字符必须 `[a-z0-9]`（中文/符号/下划线开头目录名回退/清洗后仍满足库名规则）；本项目有活轮次或 `processes.json` 存活服务时不换槽（`start` 与 `deploy` 同一判定）。
- 共享基础设施 `unknown` 状态立即报中文错误（不尝试 `up`）；并发首次 `up` 撞名时复查状态为 `running` 即视为复用成功；`infra down` 有存活租约时在输出里警告。
- 残留检查在槽位模式下覆盖全部槽位应用端口（微信接口桩、Service、微信自动化等）；微信运行时检测到其他项目在跑时给单实例提示。
- 不改被测项目源码/配置/依赖（只写 `e2e/.e2e-runtime/` 下的忽略文件）；不碰开发库/开发 compose；Python 通道不变；同一套件目录仍只跑一轮；微信开发者工具同机同一时刻只支持一个项目。
- 插件仓版本：`thirdnet-fullstack` 3.7.8 → 3.8.0，`e2e-testing` 技能 1.4.0 → 1.5.0，marketplace 顶层 `metadata.version` 0.108.0 → 0.109.0；模板仓 `ThirdNetAdminTemplateVersion` 0.0.77 → 0.0.78。
- 两仓各自提交，提交信息用中文；完成后跑插件 `check-layout.mjs`、插件单测、底座单测。

## Review Focus

1. **Redis 前缀互删**：`admin.e2e.<slug>.01` 的 `SCAN MATCH <prefix>*` 不能匹配到 `.10` 的键（键形态固定为 `<prefix>:...`；不存在 `.01x` 这类合法槽位）——Task 4 的 Redis 测试钉住。
2. **用户覆盖端口冲突**：`e2e.local.env`/进程环境显式指定的 `E2E_*_PORT` 被占时必须报错，不能换槽死循环或报告与实际绑定不一致的端口——Task 7 的 `ensureIdentity` 测试钉住。
3. **已有活轮次/存活服务时不能换槽**：本项目正在跑（残留租约或 `processes.json` 里还有存活进程）时 `prepareIsolation` 算 `ownActive=true`，即使端口被占也不换槽、不改 `e2e.isolated.env`——Task 7、Task 10（`startRun` 与 `deployProject` 各一条）测试钉住。
4. **并发首次分配竞态**：两个项目同时首次启动、端口探测都空闲时，独占 `wx` 占用文件必须让其中一个落到下一个槽位；两个项目同时首次 `ensureSharedInfra` 时 `up` 撞名需复查状态视为已拉起——Task 7、Task 8 测试钉住。
5. **老底座/手工外部模式/基础设施未运行**：老底座不能写隔离文件或启用共享模式，但仍写并发租约；手工外部模式不写数据层键也不拉起共享基础设施；共享基础设施 `unknown` 立即报中文错误、stopped 应被拉起、running 未就绪只等待——Task 8、Task 9、Task 10 测试钉住。
6. **库名合法与槽位回收**：中文/空/下划线开头目录名生成的库名仍满足底座规则；已删除项目的槽位占用被回收——Task 6、Task 7 测试钉住。
7. **租约存活与并发预算**：假 pid/超龄租约不得长期压住其他项目的默认 worker；升级项目与老底座轮次互相可见——Task 7、Task 10 测试钉住。

---

## 模板仓 ThirdNet.AI（测试底座）

以下任务在 `E:\VibeCoding\thirdnet\ThirdNet.AI` 执行；单测在 `e2e-tests/` 下运行。

### Task 1: 测试库名受控规则

**Files:**
- Create: `e2e-tests/env/lib/test-db-name.mjs`
- Modify: `e2e-tests/env/lib/db.mjs`
- Modify: `e2e-tests/env/lib/preflight.mjs`
- Test: `e2e-tests/env/lib/test-db-name.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces: `isValidTestDatabaseName(name: string): boolean`、`assertTestDatabaseName(database: string): void`（抛出的错误信息包含传入库名）。

- [ ] **Step 1: 写失败测试**

创建 `e2e-tests/env/lib/test-db-name.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isValidTestDatabaseName, assertTestDatabaseName } from './test-db-name.mjs'

test('接受 thirdnet_e2e 与带受控后缀的项目测试库名', () => {
  assert.equal(isValidTestDatabaseName('thirdnet_e2e'), true)
  assert.equal(isValidTestDatabaseName('thirdnet_e2e_tokenhub_ab12cd_01'), true)
  assert.equal(isValidTestDatabaseName('thirdnet_e2e_a'), true)
})

test('拒绝其它库名、非法后缀与超长后缀', () => {
  for (const bad of [
    'web_test', 'thirdnetweb', 'thirdnet_e2e2', 'thirdnet_e2e-', 'thirdnet_e2e-A',
    'thirdnet_e2e_x;DROP TABLE t', `thirdnet_e2e_${'a'.repeat(45)}`, '',
  ]) {
    assert.equal(isValidTestDatabaseName(bad), false, bad)
  }
  assert.throws(() => assertTestDatabaseName('web_test'), /web_test/)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/lib/test-db-name.test.mjs`
Expected: FAIL（`test-db-name.mjs` 不存在）。

- [ ] **Step 3: 实现校验模块并接入 db/preflight**

`env/lib/test-db-name.mjs`：

```js
const TEST_DB_PATTERN = /^thirdnet_e2e(_[a-z0-9][a-z0-9_]{0,40})?$/

export function isValidTestDatabaseName(name) {
  return typeof name === 'string' && name.length <= 63 && TEST_DB_PATTERN.test(name)
}

export function assertTestDatabaseName(database) {
  if (!isValidTestDatabaseName(database)) {
    throw new Error(
      `拒绝操作：目标库名 "${database}" 不是受控的测试库名。` +
        '测试库只能是 thirdnet_e2e 或 thirdnet_e2e_<后缀>（小写字母、数字、下划线），已停止。',
    )
  }
}
```

- `db.mjs`：删除本地 `TEST_DATABASE`/`assertTestDatabase`，改为 `import { assertTestDatabaseName } from './test-db-name.mjs'`；`resetSchemas` 调 `assertTestDatabaseName(cfg.postgres.database)`；更新文件头/第 132 行注释里的「只能是 thirdnet_e2e」说法。
- `preflight.mjs`：删除 `const TEST_DATABASE = 'thirdnet_e2e'`，改为 `import { isValidTestDatabaseName } from './test-db-name.mjs'`；`checkExternalPostgres` 的库名判断改为 `if (!isValidTestDatabaseName(database)) throw ...`，错误信息说明允许 `thirdnet_e2e` 或 `thirdnet_e2e_<后缀>`。
- `db.test.mjs` 的第一个防呆用例仍应通过（库名 `web_test` 被拒）。

- [ ] **Step 4: 运行测试确认通过**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/lib/test-db-name.test.mjs && node --test --test-name-pattern "库名" env/lib/db.test.mjs`
Expected: PASS（db.test 可能因 Docker 用例跳过，防呆用例必须通过）。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI
git add e2e-tests/env/lib/test-db-name.mjs e2e-tests/env/lib/test-db-name.test.mjs e2e-tests/env/lib/db.mjs e2e-tests/env/lib/preflight.mjs
git commit -m "feat(e2e): 测试库名放宽为受控的 thirdnet_e2e_<后缀> 规则"
```

### Task 2: 底座读取 `e2e.isolated.env`（最低优先级）

**Files:**
- Modify: `e2e-tests/env/e2e.config.mjs`
- Test: `e2e-tests/env/e2e.config.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces: `mergeConfigInputs({ isolated = {}, local = {}, processEnv = {} } = {}): object`（纯函数，优先级 isolated < local < processEnv）；`buildConfig()` 无参时按该规则合并 `.e2e-runtime/e2e.isolated.env`、`.e2e-runtime/e2e.local.env`、`process.env`；显式传 env 对象时行为不变。

- [ ] **Step 1: 写失败测试**

在 `env/e2e.config.test.mjs` 末尾追加（并从模块 import 中加入 `mergeConfigInputs`）：

```js
test('mergeConfigInputs 与 buildConfig：isolated < localEnv < processEnv', () => {
  const merged = mergeConfigInputs({
    isolated: { E2E_BACKEND_PORT: '5110', E2E_PG_HOST: '127.0.0.1', E2E_PG_DB: 'thirdnet_e2e_demo_ab12cd_01' },
    local: { E2E_BACKEND_PORT: '5200' },
    processEnv: { E2E_REDIS_HOST: '10.0.0.8' },
  })
  assert.equal(merged.E2E_BACKEND_PORT, '5200')
  assert.equal(merged.E2E_PG_HOST, '127.0.0.1')
  assert.equal(merged.E2E_REDIS_HOST, '10.0.0.8')
  const c = buildConfig(merged)
  assert.equal(c.mode, 'external')
  assert.equal(c.backend.port, 5200)
  assert.equal(c.postgres.database, 'thirdnet_e2e_demo_ab12cd_01')
  assert.equal(c.postgres.port, 55432)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/e2e.config.test.mjs`
Expected: FAIL（`mergeConfigInputs` 未导出）。

- [ ] **Step 3: 实现**

- `e2e.config.mjs`：新增 `ISOLATED_ENV_FILE = path.join(E2E_ROOT, '.e2e-runtime', 'e2e.isolated.env')`；把 `parseLocalEnvFile` 抽成 `parseEnvFile(file)`，新增 `parseIsolatedEnvFile()`；
- 新增导出 `mergeConfigInputs({ isolated = {}, local = {}, processEnv = {} } = {}) { return { ...isolated, ...local, ...processEnv } }`；
- `buildConfig(env)` 的 `merged = env === undefined ? mergeConfigInputs({ isolated: parseIsolatedEnvFile(), local: parseLocalEnvFile(), processEnv: process.env }) : env`；
- 文件头注释的读取顺序补上 `e2e.isolated.env`。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/e2e.config.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI
git add e2e-tests/env/e2e.config.mjs e2e-tests/env/e2e.config.test.mjs
git commit -m "feat(e2e): 底座配置读取 e2e.isolated.env（最低优先级）"
```

### Task 3: 外部模式预检缺库可自动创建 + 连接失败指引

**Files:**
- Modify: `e2e-tests/env/lib/preflight.mjs`
- Test: `e2e-tests/env/lib/preflight.test.mjs`

**Interfaces:**
- Consumes: `isValidTestDatabaseName`（Task 1）
- Produces: `missingDatabaseDecision({ canCreate, database, address, user }): { ok: true, note: string } | { ok: false, message: string }`；`SHARED_INFRA_HINT` 常量（含 `infra up` 指引，追加到外部模式 PG 维护库/Redis 连接失败信息里）。

- [ ] **Step 1: 写失败测试**

在 `env/lib/preflight.test.mjs` 末尾追加（import 中加入新导出）：

```js
test('missingDatabaseDecision：有建库权限放行并说明自动创建；无权限给出 DBA 指引', () => {
  const ok = missingDatabaseDecision({ canCreate: true, database: 'thirdnet_e2e_demo_ab12cd_01', address: '127.0.0.1:55450', user: 'postgres' })
  assert.equal(ok.ok, true)
  assert.match(ok.note, /自动创建/)
  assert.match(ok.note, /thirdnet_e2e_demo_ab12cd_01/)
  const bad = missingDatabaseDecision({ canCreate: false, database: 'thirdnet_e2e_demo_ab12cd_01', address: '127.0.0.1:55450', user: 'e2e' })
  assert.equal(bad.ok, false)
  assert.match(bad.message, /DBA/)
  assert.match(bad.message, /thirdnet_e2e_demo_ab12cd_01/)
  assert.match(SHARED_INFRA_HINT, /infra up/)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/lib/preflight.test.mjs`
Expected: FAIL（`missingDatabaseDecision` 未导出）。

- [ ] **Step 3: 实现**

`preflight.mjs`：

- 导出 `SHARED_INFRA_HINT = '若使用编排器的共享测试基础设施，请先执行 e2e-orchestrator 的 infra up（或通过编排器 start 自动拉起）。'`；
- 导出 `missingDatabaseDecision({ canCreate, database, address, user })`：`canCreate` 为真返回 `{ ok: true, note: \`[预检] 测试库不存在，开跑时自动创建：${database}（${address}）\` }`；否则返回 `{ ok: false, message: \`测试库 "${database}" 不存在（${address}）。请让 DBA 预先建好一个空库，并把所有者设为连接账号 "${user}"。\` }`；
- `checkExternalPostgres`：库不存在时（原 throw 位置）用维护库连接查询 `SELECT (rolsuper OR rolcreatedb) AS can_create FROM pg_roles WHERE rolname = current_user`，调用 `missingDatabaseDecision`；`ok:false` 抛 `message`，`ok:true` 打印 `note` 并直接 `return`（跳过 public schema 权限检查）；
- 维护库连接失败（catch 处）与 Redis 不可达（`runPreflight` 的 redis 分支）的错误信息末尾追加 `\n${SHARED_INFRA_HINT}`。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/lib/preflight.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI
git add e2e-tests/env/lib/preflight.mjs e2e-tests/env/lib/preflight.test.mjs
git commit -m "feat(e2e): 外部模式预检允许自动创建缺失测试库并给出共享基础设施指引"
```

### Task 4: Redis 前缀边界测试（.01 不误删 .10）

**Files:**
- Modify: `e2e-tests/env/lib/redis.test.mjs`

**Interfaces:**
- Consumes: `flushRedis`（现有）
- Produces: 测试保证 `flushRedis` 外部模式按前缀清理时，`admin.e2e.foo.01` 不会删除 `admin.e2e.foo.10` 的键。

- [ ] **Step 1: 追加测试**

在 `env/lib/redis.test.mjs` 末尾追加（沿用该文件 `cfg`、`client()`、`allKeys()`、`needDocker`）：

```js
test('external 模式前缀边界：.01 前缀不会删到 .10 项目的键', { skip: needDocker && 'Docker 未运行' }, async () => {
  await composeUp(cfg)
  const redis = client()
  try {
    await waitUntil(() => isRedisReachable(cfg), {
      timeoutMs: cfg.timeouts.serviceStartMs,
      intervalMs: cfg.timeouts.pollMs,
      label: '清 Redis 用例：Redis 容器可连',
    })
    // 只放合法形态的键：两位槽位号后紧跟 `:`。.01 的前缀模式是 `admin.e2e.foo.01*`，
    // 它不匹配 .10 / .02 —— 这正是槽位号零填充 + 固定宽度的意义（不存在 .01x 这类合法槽位键）
    await redis.mset({
      'admin.e2e.foo.01:user:1': '1',
      'admin.e2e.foo.02:user:1': '1',
      'admin.e2e.foo.10:user:1': '1',
    })
    const deleted = await flushRedis({ ...cfg, mode: 'external', redis: { ...cfg.redis, keyPrefix: 'admin.e2e.foo.01' } })
    assert.equal(deleted, 1)
    assert.deepEqual(await allKeys(redis), ['admin.e2e.foo.02:user:1', 'admin.e2e.foo.10:user:1'])
  } finally {
    redis.disconnect()
    await composeDown(cfg)
  }
})
```

- [ ] **Step 2: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node --test env/lib/redis.test.mjs`
Expected: PASS（Docker 未运行时该用例 skip）。

- [ ] **Step 3: 提交**

```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI
git add e2e-tests/env/lib/redis.test.mjs
git commit -m "test(e2e): 固定 Redis 外部模式前缀清理的边界行为"
```

### Task 5: 能力清单、底座 README 与模板版本记录

**Files:**
- Create: `e2e-tests/env/base-capabilities.json`
- Modify: `e2e-tests/README.md`
- Modify: `backend/Directory.Build.props`
- Modify: `CLAUDE.md`
- Modify: `backend/changelog.md`

**Interfaces:**
- Consumes: 无
- Produces: 随模板下发的 `e2e/env/base-capabilities.json`（字段 `baseCapabilitiesVersion`、`isolatedEnv`、`scopedTestDatabase`）。

- [ ] **Step 1: 创建能力文件**

`e2e-tests/env/base-capabilities.json`：

```json
{
  "baseCapabilitiesVersion": 1,
  "isolatedEnv": true,
  "scopedTestDatabase": true
}
```

- [ ] **Step 2: 更新 README**

在 `e2e-tests/README.md`：
- 「凭据配置」节：说明 `e2e.isolated.env` 由编排器生成（应用端口 + 共享基础设施连接，优先级 `isolated < local.env < 进程环境`），以及 `e2e.local.env` 里已有 HOST 时的手工外部模式优先；
- 测试库名相关段落（含「库名不是 thirdnet_e2e 直接拒绝」）改为「`thirdnet_e2e` 或受控后缀 `thirdnet_e2e_<后缀>`」；
- 新增「多项目并行（由 e2e-testing 编排器管理）」小节：共享 PG/Redis 容器 `thirdnet-e2e-shared` 端口 55450/56395、每项目槽位环境端口、独立测试库与 Redis 前缀、手工 `npm run env:up` 前需共享基础设施已运行，以及旧底座默认端口 5100/3100/5273 + 55432/56379 与槽位 0 保留的兼容性；
- 更新 `E2E_SERVICE_PORT` / `E2E_WECHAT_STUB_PORT` / `E2E_MP_AUTOPORT` 等已有键说明如有遗漏；
- 「回到 docker 模式」相关说明（README 与 `e2e.local.env` 注释）补一句：若项目里有编排器生成的 `e2e.isolated.env`，必须一并删除才会回到 docker 模式（优先级上它仍在生效）。

- [ ] **Step 3: 校验 JSON 与测试**

Run: `cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests && node -e "JSON.parse(require('fs').readFileSync('env/base-capabilities.json','utf8'))" && node --test env/e2e.config.test.mjs env/lib/test-db-name.test.mjs env/lib/preflight.test.mjs`
Expected: PASS。

- [ ] **Step 4: 模板版本与 changelog**

- `backend/Directory.Build.props`：`<ThirdNetAdminTemplateVersion>0.0.77</ThirdNetAdminTemplateVersion>` → `0.0.78`；
- `CLAUDE.md` 中所有 `0.0.77` 的 Admin 模板版本引用同步为 `0.0.78`（`grep -n "0.0.77" CLAUDE.md` 逐处核对）；
- `backend/changelog.md` 顶部按现有格式加一条 Admin 模板 0.0.78 记录：测试底座支持 `e2e.isolated.env`、受控测试库名 `thirdnet_e2e_<后缀>`、外部模式缺库预检、能力清单文件。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI
git add e2e-tests/env/base-capabilities.json e2e-tests/README.md backend/Directory.Build.props CLAUDE.md backend/changelog.md
git commit -m "docs(e2e): 声明底座隔离能力并更新多项目并行说明（Admin 模板 0.0.78）"
```

---

## 插件仓 thirdnet-dev（编排器与技能）

以下任务在 `E:\VibeCoding\thirdnet\thirdnet-dev` 执行。

### Task 6: 隔离纯函数模块 `e2e-isolation.mjs`

**Files:**
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.mjs`
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces（Task 7/9/10 使用）：
  - `ISOLATION` 常量：`{ slotMin: 1, slotMax: 19, stride: 10, appPorts: { backend: 5100, service: 5101, wechatStub: 5108, web: 3100, minigram: 5273, mpAutoPort: 9420 }, sharedInfra: { composeProject: 'thirdnet-e2e-shared', pgHost: '127.0.0.1', pgPort: 55450, pgUser: 'postgres', pgPassword: 'e2e_pg_secret', pgDatabase: 'postgres', redisHost: '127.0.0.1', redisPort: 56395, redisPassword: 'e2e_redis_secret', pgImage: 'postgres:16-alpine', redisImage: 'redis:7-alpine' } }`
  - `APP_PORT_ENV`：`{ backend:'E2E_BACKEND_PORT', service:'E2E_SERVICE_PORT', wechatStub:'E2E_WECHAT_STUB_PORT', web:'E2E_WEB_PORT', minigram:'E2E_MINIGRAM_PORT', mpAutoPort:'E2E_MP_AUTOPORT' }`
  - `slotAppPorts(slot: number): { backend, service, wechatStub, web, minigram, mpAutoPort }`
  - `effectiveAppPorts(slot: number, env?: object): { backend, service, wechatStub, web, minigram, mpAutoPort }`
  - `portEntries(slot: number, env?: object): Array<{ name, key, port, overridden }>`（顺序：后端/管理后台/小程序 H5/微信接口桩/Service/微信自动化）
  - `isTestDatabaseName(name: string): boolean`
  - `canonicalPath(dir: string): string`
  - `projectSlug(suiteDir: string): string`
  - `buildIdentity({ slot, suiteDir }): { slot, projectKey, suiteDir, dbName, redisPrefix, formulaPorts }`
  - `isolatedEnvValues(identity, { manualExternal?: boolean } = {}): Record<string,string>`
  - `renderIsolatedEnv(identity, options?): string`
  - `mergeEffectiveEnv({ isolated?, local?, processEnv? } = {}): object`
  - `stateDir(env = process.env): string`

- [ ] **Step 1: 写失败测试**

创建 `e2e-isolation.test.mjs`（从 `./e2e-isolation.mjs` import 这些函数），覆盖：

```js
test('slotAppPorts：槽位 1/2 按 +10 偏移；有效端口可被 E2E_*_PORT 覆盖', () => {
  assert.deepEqual(slotAppPorts(1), { backend: 5110, service: 5111, wechatStub: 5118, web: 3110, minigram: 5283, mpAutoPort: 9430 })
  assert.deepEqual(slotAppPorts(2), { backend: 5120, service: 5121, wechatStub: 5128, web: 3120, minigram: 5293, mpAutoPort: 9440 })
  const eff = effectiveAppPorts(1, { E2E_BACKEND_PORT: '6100', E2E_WEB_PORT: 'abc' })
  assert.equal(eff.backend, 6100); assert.equal(eff.web, 3110)
  assert.deepEqual(portEntries(1, { E2E_BACKEND_PORT: '6100' }).map(e => [e.key, e.port, e.overridden]), [
    ['E2E_BACKEND_PORT', 6100, true], ['E2E_WEB_PORT', 3110, false], ['E2E_MINIGRAM_PORT', 5283, false],
    ['E2E_WECHAT_STUB_PORT', 5118, false], ['E2E_SERVICE_PORT', 5111, false], ['E2E_MP_AUTOPORT', 9430, false],
  ])
})

test('projectSlug / buildIdentity：同名目录不撞、库名合法、Redis 前缀两位槽位不互匹配', () => {
  const a = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  const b = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/b/Smoke.Admin/e2e' })
  assert.notEqual(a.dbName, b.dbName)
  assert.match(a.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]*_01$/)
  assert.match(a.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]{0,40}$/)
  assert.ok(a.dbName.length <= 63)
  assert.equal(a.redisPrefix, `admin.e2e.${projectSlug('D:/tmp/a/Smoke.Admin/e2e')}.01`)
  const ten = buildIdentity({ slot: 10, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  assert.equal(ten.redisPrefix.endsWith('.10'), true)
  assert.equal('admin.e2e.slug.10:key'.startsWith(a.redisPrefix), false)
  assert.equal('admin.e2e.slug.01:key'.startsWith(ten.redisPrefix), false)
  assert.equal(isTestDatabaseName(a.dbName), true)
  assert.equal(isTestDatabaseName('thirdnet_e2e_x;DROP'), false)
})

test('projectSlug：中文/符号/下划线开头的目录名也生成底座认可的库名', () => {
  for (const dir of ['D:/tmp/项目A/e2e', 'D:/tmp/---/e2e', 'D:/tmp/_tmp/e2e', 'D:/tmp/___/e2e']) {
    const slug = projectSlug(dir)
    assert.match(slug, /^[a-z0-9][a-z0-9_]*$/, `${dir} → ${slug}`)
    const id = buildIdentity({ slot: 1, suiteDir: dir })
    assert.equal(isTestDatabaseName(id.dbName), true, `${dir} → ${id.dbName}`)
    assert.ok(id.dbName.length <= 63)
  }
  assert.notEqual(projectSlug('D:/tmp/项目A/e2e'), projectSlug('D:/tmp/项目B/e2e'))
})

test('isolatedEnvValues / renderIsolatedEnv：完整键集；manualExternal 只写应用端口', () => {
  const id = buildIdentity({ slot: 1, suiteDir: 'D:/tmp/a/Smoke.Admin/e2e' })
  const values = isolatedEnvValues(id)
  assert.equal(values.E2E_BACKEND_PORT, '5110')
  assert.equal(values.E2E_PG_HOST, '127.0.0.1')
  assert.equal(values.E2E_PG_PORT, '55450')
  assert.equal(values.E2E_PG_USER, 'postgres')
  assert.equal(values.E2E_PG_PASSWORD, 'e2e_pg_secret')
  assert.equal(values.E2E_PG_DB, id.dbName)
  assert.equal(values.E2E_REDIS_HOST, '127.0.0.1')
  assert.equal(values.E2E_REDIS_PORT, '56395')
  assert.equal(values.E2E_REDIS_PASSWORD, 'e2e_redis_secret')
  assert.equal(values.E2E_REDIS_DB, '0')
  assert.equal(values.E2E_REDIS_KEY_PREFIX, id.redisPrefix)
  const text = renderIsolatedEnv(id)
  assert.match(text, /^#/)
  assert.match(text, /E2E_PG_DB=thirdnet_e2e_/)
  assert.ok(text.endsWith('\n'))
  const external = isolatedEnvValues(id, { manualExternal: true })
  assert.equal(Object.keys(external).some(k => k.startsWith('E2E_PG_') || k.startsWith('E2E_REDIS_')), false)
  assert.equal(external.E2E_BACKEND_PORT, '5110')
})

test('mergeEffectiveEnv：isolated < local < processEnv（只认 E2E_* 且非空）', () => {
  const out = mergeEffectiveEnv({
    isolated: { E2E_BACKEND_PORT: '5110', E2E_PG_HOST: '127.0.0.1' },
    local: { E2E_BACKEND_PORT: '5200' },
    processEnv: { E2E_REDIS_HOST: '10.0.0.8', PATH: 'x' },
  })
  assert.equal(out.E2E_BACKEND_PORT, '5200')
  assert.equal(out.E2E_PG_HOST, '127.0.0.1')
  assert.equal(out.E2E_REDIS_HOST, '10.0.0.8')
  assert.equal(out.PATH, undefined)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现模块**

按 Interfaces 实现。要点：`effectiveAppPorts` 用 `ISOLATION.appPorts` + 校验 `1..65535` 的整数覆盖；`canonicalPath` 优先 `fs.realpathSync.native(dir)`（Windows 下统一真实大小写），目录不存在时回退 `path.resolve(dir)`；`projectSlug` 取 `path.basename(path.dirname(canonicalPath(suiteDir)))` 转小写、非 `[a-z0-9]` 换 `_`、合并连续 `_`、去掉首尾 `_`，为空时用 `proj`，截断 24 字符后再去一次尾部 `_`，最后拼 `_${sha1(canonicalPath).slice(0, 6)}`——保证首字符 `[a-z0-9]` 且总长 ≤ 24+7；`dbName = thirdnet_e2e_${slug}_${String(slot).padStart(2, '0')}`；`redisPrefix = admin.e2e.${slug}.${NN}`；`isolatedEnvValues` 的键与顺序按设计文档；`stateDir` 返回 `env.E2E_ORCHESTRATOR_STATE_DIR || path.join(os.homedir(), '.thirdnet-e2e')`；`mergeEffectiveEnv` 展开 `isolated` → `local` → `processEnv` 中 `E2E_` 开头且真值。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.mjs plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs
git commit -m "feat(e2e): 新增多项目 E2E 隔离的纯函数模块（槽位/库名/前缀/配置合并）"
```

### Task 7: 槽位占用、`ensureIdentity` 与并发租约

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.mjs`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`

**Interfaces:**
- Consumes: Task 6 的 `buildIdentity`、`effectiveAppPorts`、`portEntries`、`canonicalPath`、`stateDir`
- Produces:
  - `listSlotClaims(dir = stateDir()): Array<claim>`（`claim` 含 `slot, projectKey, suiteDir, dbName, redisPrefix, formulaPorts, createdAt`）
  - `claimSlot(dir, identity): { ok: true, claim } | { ok: false, existing }`
  - `releaseSlotClaim(dir, slot, projectKey): boolean`
  - `reclaimStaleSlotClaims(dir, { exists? } = {}): number[]`——回收 `suiteDir` 已不存在且无存活租约引用的占用，返回回收的槽位号
  - `defaultPortInUse(port: number): Promise<boolean>`
  - `ensureIdentity({ suiteDir, overrides?, dir?, isPortBusy?, allowMove?, exists? }): Promise<{ identity, reused: boolean, moved: boolean, busy: boolean, claimFile }>`
  - `leasesDir(dir = stateDir()): string`——`dir` 是状态根目录，返回 `<dir>/runs`
  - `writeRunLease(dir, lease): string`（`dir` 是状态根目录；`lease = { projectKey, pid, runId, workers, startedAt }`）
  - `pruneRunLeases(dir, { isAlive? } = {}): Array<lease>`（`dir` 是状态根目录，内部读 `<dir>/runs`；删除死租约文件，返回存活租约；默认存活判据 = 进程存在且租约年龄 < 12 小时）
  - `defaultWorkersForConcurrency(otherActive: number, base = 4): number`

- [ ] **Step 1: 写失败测试**

在 `e2e-isolation.test.mjs` 追加（用真实临时目录作 suiteDir，避免被 `reclaimStaleSlotClaims` 当成已删除项目）：

```js
/** 建一套临时项目目录：root/a/e2e、root/b/e2e 等 */
function makeSuiteDirs(names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-suites-'))
  const dirs = {}
  for (const name of names) {
    dirs[name] = path.join(root, name, 'e2e')
    fs.mkdirSync(dirs[name], { recursive: true })
  }
  return { root, dirs }
}

test('ensureIdentity：首个项目拿槽位 1；不同项目拿不同槽位；同项目复用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-slots-'))
  const { root, dirs } = makeSuiteDirs(['a', 'b'])
  try {
    const busy = async () => false
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: busy })
    const b = await ensureIdentity({ suiteDir: dirs.b, dir, isPortBusy: busy })
    assert.equal(a.identity.slot, 1); assert.equal(a.reused, false)
    assert.equal(b.identity.slot, 2)
    const again = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: busy })
    assert.equal(again.identity.slot, 1); assert.equal(again.reused, true); assert.equal(again.moved, false)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot).sort(), [1, 2])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：原槽位端口被无关进程占用且 allowMove → 换槽并释放旧槽', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-move-'))
  const { root, dirs } = makeSuiteDirs(['a'])
  try {
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: async () => false })
    const moved = await ensureIdentity({
      suiteDir: dirs.a, dir, allowMove: true,
      isPortBusy: async port => port === a.identity.formulaPorts.backend,
    })
    assert.equal(moved.moved, true); assert.equal(moved.identity.slot, 2)
    assert.deepEqual(listSlotClaims(dir).map(c => c.projectKey), [moved.identity.projectKey])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：覆盖端口被占直接报错（不换槽）；allowMove=false 时不改槽', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-override-'))
  const { root, dirs } = makeSuiteDirs(['a'])
  try {
    await assert.rejects(
      ensureIdentity({ suiteDir: dirs.a, dir, overrides: { E2E_BACKEND_PORT: '6999' }, isPortBusy: async p => p === 6999 }),
      err => err.message.includes('E2E_BACKEND_PORT') && err.message.includes('6999'),
    )
    assert.deepEqual(listSlotClaims(dir), [])
    const a = await ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: async () => false })
    const held = await ensureIdentity({
      suiteDir: dirs.a, dir, allowMove: false,
      isPortBusy: async port => port === a.identity.formulaPorts.backend,
    })
    assert.equal(held.identity.slot, 1); assert.equal(held.moved, false); assert.equal(held.busy, true)
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：并发首次分配不会撞到同一槽位', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-race-'))
  const { root, dirs } = makeSuiteDirs(['a', 'b'])
  try {
    const [a, b] = await Promise.all([
      ensureIdentity({ suiteDir: dirs.a, dir, isPortBusy: async () => false }),
      ensureIdentity({ suiteDir: dirs.b, dir, isPortBusy: async () => false }),
    ])
    assert.notEqual(a.identity.slot, b.identity.slot)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot).sort(), [a.identity.slot, b.identity.slot].sort())
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('ensureIdentity：已删除项目的槽位占用会被回收，新项目复用该槽位', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-reclaim-'))
  const { root, dirs } = makeSuiteDirs(['gone', 'fresh'])
  try {
    const a = await ensureIdentity({ suiteDir: dirs.gone, dir, isPortBusy: async () => false })
    assert.equal(a.identity.slot, 1)
    fs.rmSync(path.join(root, 'gone'), { recursive: true, force: true })
    assert.deepEqual(reclaimStaleSlotClaims(dir), [1])
    const b = await ensureIdentity({ suiteDir: dirs.fresh, dir, isPortBusy: async () => false })
    assert.equal(b.identity.slot, 1)
    assert.deepEqual(listSlotClaims(dir).map(c => c.slot), [1])
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true }) }
})

test('租约与 worker 预算：死租约与超龄租约被清理，默认 4 / 2 / 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-lease-'))
  try {
    const now = new Date().toISOString()
    writeRunLease(dir, { projectKey: 'a', pid: process.pid, runId: 'r1', workers: 4, startedAt: now })
    writeRunLease(dir, { projectKey: 'b', pid: 999_999_999, runId: 'r2', workers: 2, startedAt: now })
    writeRunLease(dir, { projectKey: 'c', pid: process.pid, runId: 'r3', workers: 2, startedAt: new Date(Date.now() - 13 * 3600_000).toISOString() })
    const alive = pruneRunLeases(dir)
    assert.equal(alive.length, 1); assert.equal(alive[0].projectKey, 'a')
    assert.equal(defaultWorkersForConcurrency(0), 4)
    assert.equal(defaultWorkersForConcurrency(1), 2)
    assert.equal(defaultWorkersForConcurrency(2), 1)
    assert.equal(defaultWorkersForConcurrency(5), 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
```

（文件顶部补 `import fs from 'node:fs'`、`import os from 'node:os'`、`import path from 'node:path'` 及新导出 import。）

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`
Expected: FAIL（新导出不存在）。

- [ ] **Step 3: 实现**

- 槽位判定基于 `effectiveAppPorts(slot, overrides)` 并通过 `portEntries` 知道哪些是显式覆盖（`overridden`）：被占的覆盖端口直接抛出错误（含 key 与端口号）；非覆盖端口被占则尝试下一个未被其他项目占用的槽位；`claimSlot` 用 `fs.openSync(file, 'wx')` 原子创建写 JSON，遇 `EEXIST` 返回 `{ ok:false, existing }`；
- 分配前先调 `reclaimStaleSlotClaims(dir, { exists })`：对每个 claim，若 `!exists(claim.suiteDir)` 且 `dir/runs` 下没有存活租约引用该 `projectKey`，删除占用文件；`ensureIdentity` 的 `exists` 默认 `fs.existsSync`；
- 存在旧槽位且需要换槽时，新槽位 `claimSlot` 成功后再 `releaseSlotClaim(dir, oldSlot, projectKey)`；`allowMove=false` 且旧槽位端口被占时返回 `busy:true` 的原身份，不换槽；
- 无可用槽位时抛错（说明 `slots` 状态目录与端口占用，提示清理）；
- `defaultPortInUse(port)` 用 `net.connect({ host:'127.0.0.1', port })` + 600ms 超时，与编排器既有 `portInUse` 同语义；
- 租约文件命名 `sha1(projectKey).slice(0,8)-${pid}.json`；`pruneRunLeases` 默认存活判据：`process.kill(pid, 0)` 不抛错（ESRCH 视为死）且 `Date.now() - Date.parse(lease.startedAt) < 12h`；调用方可注入 `isAlive(lease)` 用更精确的 pid 复用判断（编排器会传 `isRunAlive` 包装）。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.mjs plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs
git commit -m "feat(e2e): 槽位原子分配、换槽规则与并发 worker 租约"
```

### Task 8: 共享基础设施模块与 Compose 资产

**Files:**
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/assets/shared-infra/docker-compose.yml`
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.mjs`
- Create: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs`

**Interfaces:**
- Consumes: `defaultPortInUse`（Task 7）、`ISOLATION.sharedInfra`（Task 6）
- Produces:
  - `sharedInfraComposeFile(): string`（返回资产文件绝对路径）
  - `parseComposePs(text): Array<{ service, state, health }>`
  - `sharedInfraStatus({ runCompose? } = {}): Promise<{ state: 'running'|'stopped'|'absent'|'unknown', ready: boolean, detail: string }>`
  - `ensureSharedInfra({ runCompose?, isPortBusy?, sleep?, timeoutMs? } = {}): Promise<{ reused: boolean, started: boolean, state: 'running' }>`
  - `stopSharedInfra({ purge?: boolean, runCompose? } = {}): Promise<{ stopped: boolean, purge: boolean }>`
  - `defaultRunCompose(args): Promise<{ ok, stdout, stderr }>`（默认加 `-f <sharedInfraComposeFile()> -p thirdnet-e2e-shared`；兼容 `docker compose` 与 `docker-compose`）

- [ ] **Step 1: 写 Compose 资产**

`assets/shared-infra/docker-compose.yml`：`postgres`（`postgres:16-alpine`，`127.0.0.1:55450:5432`，`POSTGRES_PASSWORD=e2e_pg_secret`，`POSTGRES_DB=postgres`，healthcheck `pg_isready -U postgres`，具名卷 `thirdnet-e2e-shared-pgdata:/var/lib/postgresql/data`）与 `redis`（`redis:7-alpine`，`127.0.0.1:56395:6379`，`redis-server --requirepass e2e_redis_secret`，带口令 healthcheck）。

- [ ] **Step 2: 写失败测试**

创建 `e2e-shared-infra.test.mjs`：

```js
test('资产文件使用固定端口与测试口令', () => {
  const text = fs.readFileSync(sharedInfraComposeFile(), 'utf8')
  assert.match(text, /127\.0\.0\.1:55450:5432/)
  assert.match(text, /127\.0\.0\.1:56395:6379/)
  assert.match(text, /e2e_pg_secret/)
  assert.match(text, /e2e_redis_secret/)
})

test('parseComposePs：兼容 JSON 数组与逐行 JSON', () => {
  const one = JSON.stringify([{ Service: 'postgres', State: 'running', Health: 'healthy' }, { Service: 'redis', State: 'running' }])
  assert.deepEqual(parseComposePs(one), [
    { service: 'postgres', state: 'running', health: 'healthy' },
    { service: 'redis', state: 'running', health: '' },
  ])
  const lines = `${JSON.stringify({ Service: 'postgres', State: 'exited' })}\n${JSON.stringify({ Service: 'redis', State: 'exited' })}`
  assert.equal(parseComposePs(lines).length, 2)
})

test('sharedInfraStatus：absent / stopped / running+ready / unknown', async () => {
  assert.deepEqual(await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: '', stderr: '' }) }),
    { state: 'absent', ready: false, detail: '' })
  const stopped = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: JSON.stringify([
    { Service: 'postgres', State: 'exited' }, { Service: 'redis', State: 'exited' },
  ]), stderr: '' }) })
  assert.equal(stopped.state, 'stopped'); assert.equal(stopped.ready, false)
  const starting = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: JSON.stringify([
    { Service: 'postgres', State: 'running', Health: 'starting' }, { Service: 'redis', State: 'running', Health: 'healthy' },
  ]), stderr: '' }) })
  assert.equal(starting.state, 'running'); assert.equal(starting.ready, false)
  const healthy = await sharedInfraStatus({ runCompose: async () => ({ ok: true, stdout: JSON.stringify([
    { Service: 'postgres', State: 'running', Health: 'healthy' }, { Service: 'redis', State: 'running', Health: 'healthy' },
  ]), stderr: '' }) })
  assert.equal(healthy.state, 'running'); assert.equal(healthy.ready, true)
  const unknown = await sharedInfraStatus({ runCompose: async () => ({ ok: false, stdout: '', stderr: 'docker 不可用' }) })
  assert.equal(unknown.state, 'unknown'); assert.match(unknown.detail, /docker 不可用/)
})

test('ensureSharedInfra：running 复用；absent 拉起并等 healthy；端口被占/up 失败报错', async () => {
  const calls = []
  const running = async args => {
    calls.push(args)
    return { ok: true, stdout: JSON.stringify([
      { Service: 'postgres', State: 'running', Health: 'healthy' },
      { Service: 'redis', State: 'running', Health: 'healthy' },
    ]), stderr: '' }
  }
  assert.deepEqual(await ensureSharedInfra({ runCompose: running, isPortBusy: async () => false }), { reused: true, started: false, state: 'running' })
  assert.deepEqual(calls.map(a => a[0]), ['ps'])

  const seq = []
  calls.length = 0
  const absentThenUp = async args => {
    seq.push(args[0])
    if (args[0] === 'ps') {
      const n = seq.filter(v => v === 'ps').length
      if (n === 1) return { ok: true, stdout: '', stderr: '' }
      if (n === 2) return { ok: true, stdout: JSON.stringify([
        { Service: 'postgres', State: 'running', Health: 'starting' }, { Service: 'redis', State: 'running', Health: 'healthy' },
      ]), stderr: '' }
      return { ok: true, stdout: JSON.stringify([
        { Service: 'postgres', State: 'running', Health: 'healthy' }, { Service: 'redis', State: 'running', Health: 'healthy' },
      ]), stderr: '' }
    }
    return { ok: true, stdout: '', stderr: '' }
  }
  const res = await ensureSharedInfra({ runCompose: absentThenUp, isPortBusy: async () => false, sleep: async () => {} })
  assert.deepEqual(res, { reused: false, started: true, state: 'running' })
  assert.equal(seq.includes('up'), true)

  await assert.rejects(
    ensureSharedInfra({ runCompose: async () => ({ ok: true, stdout: '', stderr: '' }), isPortBusy: async p => p === 55450 }),
    err => err.message.includes('55450'),
  )
  await assert.rejects(
    ensureSharedInfra({
      runCompose: async args => args[0] === 'ps'
        ? { ok: true, stdout: '', stderr: '' }
        : { ok: false, stdout: '', stderr: '拉镜像失败' },
      isPortBusy: async () => false,
    }),
    /拉镜像失败/,
  )
})

test('ensureSharedInfra：未知状态立即报中文错误（不尝试 up）；并发首次 up 撞名时复查到 running 视为成功', async () => {
  const unknownCalls = []
  await assert.rejects(
    ensureSharedInfra({
      runCompose: async args => { unknownCalls.push(args[0]); return { ok: false, stdout: '', stderr: 'spawn docker ENOENT' } },
      isPortBusy: async () => false,
    }),
    err => err.message.includes('共享测试基础设施状态未知') && err.message.includes('Docker'),
  )
  assert.deepEqual(unknownCalls, ['ps'])

  let upCalls = 0
  let psCalls = 0
  const raceRun = async args => {
    if (args[0] === 'up') {
      upCalls += 1
      return { ok: false, stdout: '', stderr: 'Conflict. The container name "/thirdnet-e2e-shared-postgres-1" is already in use' }
    }
    psCalls += 1
    if (psCalls === 1) return { ok: true, stdout: '', stderr: '' }
    return { ok: true, stdout: JSON.stringify([
      { Service: 'postgres', State: 'running', Health: 'healthy' },
      { Service: 'redis', State: 'running', Health: 'healthy' },
    ]), stderr: '' }
  }
  const raced = await ensureSharedInfra({ runCompose: raceRun, isPortBusy: async () => false, sleep: async () => {} })
  assert.deepEqual(raced, { reused: true, started: false, state: 'running' })
  assert.equal(upCalls, 1)
})

test('stopSharedInfra：默认 down，purge 时 down -v', async () => {
  const calls = []
  const run = async args => { calls.push(args); return { ok: true, stdout: '', stderr: '' } }
  assert.deepEqual(await stopSharedInfra({ runCompose: run }), { stopped: true, purge: false })
  assert.deepEqual(calls.at(-1), ['down'])
  await stopSharedInfra({ runCompose: run, purge: true })
  assert.deepEqual(calls.at(-1), ['down', '-v'])
})
```

- [ ] **Step 3: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs`
Expected: FAIL（模块/资产不存在）。

- [ ] **Step 4: 实现模块**

`e2e-shared-infra.mjs` 按 Interfaces 实现；`sharedInfraStatus` 的 `ps` 结果里仅当 `postgres`/`redis` 中存在条目时判断：无条目 `absent`；两服务都 `running` 时 `state='running'`，`ready = 两者 health 为空或 'healthy'`；只要有条目但未都 running 则 `stopped`；`runCompose` 失败 `unknown`（detail 带 stderr）。`ensureSharedInfra`：
- `status.state === 'unknown'` → 立即抛出中文错误（含 `共享测试基础设施状态未知`、detail 与「确认 Docker 已安装并启动、Compose 可用」指引），不查端口、不 `up`；
- `running && ready` → `{ reused: true, started: false, state: 'running' }`；
- `running && !ready` → 只轮询等待就绪（不查端口、不 `up`、不抛端口冲突）；
- `absent` 或 `stopped` → 先检查固定端口 `55450`/`56395` 是否被占（被占抛错含端口号与排障提示），再执行 `up -d`；`up` 失败时复查 `sharedInfraStatus`：已是 `running`（并发启动的另一个进程拉起了它）则进入等待就绪并返回 `{ reused: true, started: false }`，否则再重试一次 `up`，仍失败才抛出含 stderr 的错误；
- 等待就绪：轮询 `sharedInfraStatus` 直到 `ready`（默认 90s、1s 间隔；超时抛错）；
- 最终返回 `{ reused, started, state: 'running' }`（`reused` 表示本次开始时/复查时它已由别人拉起；`started` 表示本次 `up` 成功拉起）。
`stopSharedInfra` 调 `down`，`purge` 加 `-v`。

- [ ] **Step 5: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/assets/shared-infra/docker-compose.yml plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.mjs plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs
git commit -m "feat(e2e): 编排器托管共享 PostgreSQL/Redis 基础设施（创建、复用、停止）"
```

### Task 9: 编排器探测与有效配置接线

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: Task 6 的 `mergeEffectiveEnv`、`isTestDatabaseName`、`canonicalPath`、`portEntries`、`listSlotClaims`、`stateDir`；Task 8 的 `sharedInfraStatus`
- Produces:
  - `e2ePaths(e2eDir).isolatedEnv`（`<runtimeDir>/e2e.isolated.env`）
  - `resolvePorts(localEnv, { withMinigram?, slot? })`：不传 `slot` 时保持现有行为与顺序（后端、管理后台、小程序 H5、[docker 模式] PostgreSQL、Redis）；传 `slot` 时返回该槽位全部应用端口（顺序：后端、管理后台、小程序 H5、微信接口桩、Service、微信自动化；无小程序时去掉小程序 H5 与微信自动化；外部模式不含 PG/Redis）——残留检查与 `cleanup` 用它覆盖 5108/5101/9420 等端口
  - `detectProject(projectRoot, { python?, sharedInfraStatus?, stateDir? })` 可选注入（`stateDir` 覆盖槽位状态根目录）；返回值新增 `isolation` 与 `sharedInfra` 字段；`env.sharedInfra: boolean`；`env.ports` 按有效配置与槽位计算
  - `externalModeProblem` / `buildExternalValues` 接受受控后缀库名
  - `renderLocalEnv` 注释头改为受控库名说法，并注明回到 docker 模式需同时删除 `e2e.isolated.env`

- [ ] **Step 1: 写失败测试**

在 `e2e-orchestrator.test.mjs` 追加/更新：

```js
test('externalModeProblem：接受受控的项目测试库名，拒绝其它库名', () => {
  assert.deepEqual(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'thirdnet_e2e_tokenhub_ab12cd_01' }), [])
  assert.deepEqual(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'thirdnet_e2e' }), [])
  assert.equal(externalModeProblem({ E2E_PG_HOST: 'h', E2E_REDIS_HOST: 'h', E2E_PG_DB: 'web_test' }).length, 1)
})

test('buildExternalValues：--pg-db 接受受控后缀，拒绝非法库名', () => {
  const ok = buildExternalValues({ pgHost: 'h', redisHost: 'h', pgDb: 'thirdnet_e2e_tokenhub_ab12cd_01' })
  assert.equal(ok.values.E2E_PG_DB, 'thirdnet_e2e_tokenhub_ab12cd_01')
  assert.throws(() => buildExternalValues({ pgHost: 'h', redisHost: 'h', pgDb: 'web_test' }), /thirdnet_e2e/)
})

test('resolvePorts：隔离槽位含全部槽位端口（桩/Service/自动化），无槽位行为不变', () => {
  const names = ports => ports.map(item => `${item.name}:${item.port}`)
  assert.deepEqual(names(resolvePorts({}, { slot: 1 })), [
    '后端:5110', '管理后台:3110', '小程序 H5:5283', '微信接口桩:5118', 'Service:5111', '微信自动化:9430',
  ])
  assert.deepEqual(names(resolvePorts({}, { slot: 1, withMinigram: false })), [
    '后端:5110', '管理后台:3110', '微信接口桩:5118', 'Service:5111',
  ])
  assert.deepEqual(names(resolvePorts({})), ['后端:5100', '管理后台:3100', '小程序 H5:5273', 'PostgreSQL:55432', 'Redis:56379'])
})
```

同时在临时 TS 底座夹具（含 `e2e/env/e2e-env.mjs` 与 `e2e/env/base-capabilities.json`）里验证 detect 读取隔离身份：

```js
test('detectProject：读取能力标记与隔离槽位身份，有效配置走外部模式', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-iso-'))
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-detect-state-'))
  try {
    fs.mkdirSync(path.join(root, 'e2e', 'env'), { recursive: true })
    fs.writeFileSync(path.join(root, 'e2e', 'env', 'e2e-env.mjs'), '')
    fs.writeFileSync(path.join(root, 'e2e', 'env', 'base-capabilities.json'),
      JSON.stringify({ baseCapabilitiesVersion: 1, isolatedEnv: true, scopedTestDatabase: true }))
    const identity = await ensureIdentity({ suiteDir: path.join(root, 'e2e'), dir: state, isPortBusy: async () => false }).then(r => r.identity)
    fs.mkdirSync(path.join(root, 'e2e', '.e2e-runtime'), { recursive: true })
    fs.writeFileSync(path.join(root, 'e2e', '.e2e-runtime', 'e2e.isolated.env'), renderIsolatedEnv(identity))
    const detected = await detectProject(root, {
      stateDir: state,
      sharedInfraStatus: async () => ({ state: 'absent', ready: false, detail: '' }),
    })
    assert.equal(detected.isolation.supported, true)
    assert.equal(detected.isolation.slot, 1)
    assert.equal(detected.isolation.dbName, identity.dbName)
    assert.equal(detected.isolation.redisPrefix, identity.redisPrefix)
    assert.equal(detected.env.mode, 'external')
    assert.equal(detected.env.sharedInfra, true)
    assert.ok(detected.isolation.ports.some(p => p.port === 5110))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(state, { recursive: true, force: true })
  }
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`
Expected: FAIL（新断言/字段不存在）。

- [ ] **Step 3: 实现**

- import 新模块函数；`e2ePaths` 加 `isolatedEnv`；
- `inspectProject`：`fileEnv`（`e2e.local.env`）、`isolatedEnv`（`e2e.isolated.env`）、`localEnv = overlayProcessEnv(fileEnv)`（保持旧语义）、`effectiveEnv = mergeEffectiveEnv({ isolated: isolatedEnv, local: fileEnv, processEnv: process.env })`、`baseCapabilities = readJson(path.join(paths.e2eDir, 'env', 'base-capabilities.json'))`、`supportsIsolation = channel === 'ts' && baseCapabilities?.isolatedEnv === true && baseCapabilities?.scopedTestDatabase === true`、`manualExternal = Boolean(localEnv.E2E_PG_HOST || localEnv.E2E_REDIS_HOST)`，并返回这些字段；
- `externalModeProblem` 库名判断改用 `isTestDatabaseName`，错误文案说明允许 `thirdnet_e2e` 与 `thirdnet_e2e_<后缀>`；`buildExternalValues` 的 `--pg-db` 校验同样改用 `isTestDatabaseName`；
- `detectProject`：
  - 有效配置 `effectiveEnv`；`external = Boolean(effectiveEnv.E2E_PG_HOST || effectiveEnv.E2E_REDIS_HOST)`；`sharedInfraMode = channel === 'ts' && info.supportsIsolation && !info.manualExternal`；
  - Docker 探测：仅在 `channel === 'ts' && external && !sharedInfraMode` 时跳过；shared 模式仍探测 Docker（缺 Docker 照旧阻断）；`composeProject = effectiveEnv.E2E_COMPOSE_PROJECT || DEFAULT_COMPOSE_PROJECT`；先从槽位占用（`stateDirPath ?? stateDir()`）按 `canonicalPath(paths.e2eDir)` 取 `slot`，`ports = resolvePorts(effectiveEnv, { withMinigram: Boolean(layout.minigram), slot })`；
  - 外部模式校验 `externalModeProblem(effectiveEnv)`；
  - 增加 `isolation` 报告（`supported/enabled/manualExternal/projectKey/slot/dbName/redisPrefix/ports`，槽位/库名/前缀从 `listSlotClaims(stateDirPath ?? stateDir())` 按 `canonicalPath(paths.e2eDir)` 查，`ports` 用 `portEntries(slot, effectiveEnv)`）；
  - 增加 `sharedInfra` 报告：仅在 `channel === 'ts' && info.supportsIsolation` 时探测——`manualExternal` 为 `{state:'skipped', detail:'手工外部模式...'}`；Docker 不可用为 `unknown`；否则调用可注入的 `sharedInfraStatus`（`detectProject(root, { python, sharedInfraStatus: probe = sharedInfraStatus })`）；不在 running/ready 时只添加 note，不阻断、不创建；
  - notes：老底座 TS 加升级模板提示；共享模式加本项目库/前缀清空说明（替换原「清空测试库 thirdnet_e2e」文案）；`env.sharedInfra = sharedInfraMode`；
- `renderLocalEnv` 注释头：把「每次起环境都会清空测试库 thirdnet_e2e」改为「每次起环境都会清空配置的测试库（`thirdnet_e2e` 或 `thirdnet_e2e_<后缀>`）」，并在「回到 docker 模式」一句补「若存在编排器生成的 `e2e.isolated.env` 也需删除」；
- 保持 Python 通道与老底座字段语义不变。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`
Expected: PASS（同步修正因新 note/字段失败的旧断言）。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs
git commit -m "feat(e2e): 编排器探测接入有效配置合并、底座能力标记与隔离/共享基础设施状态"
```

### Task 10: 编排器执行接线（start/deploy/cleanup、worker 预算、`infra` 子命令）

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`

**Interfaces:**
- Consumes: Task 7 的 `ensureIdentity`、`renderIsolatedEnv`、`writeRunLease`、`pruneRunLeases`、`defaultWorkersForConcurrency`、`leasesDir`；Task 8 的 `ensureSharedInfra`、`sharedInfraStatus`、`stopSharedInfra`；Task 9 的 `inspectProject` 新字段
- Produces:
  - `startRun` / `deployProject` 在 `supportsIsolation` 时先 `ensureIdentity` 并写 `e2e.isolated.env`；`startRun` 在非手工外部模式时 `ensureSharedInfra`；
  - `startRun` 对所有 TS 轮次（含老底座）按存活其他项目租约下调默认 worker 并写本轮租约；显式 `--workers` 优先；
  - `cleanupProject` 使用 `effectiveEnv` 与槽位全部端口，不停止共享基础设施并说明它仍在运行；
  - 子命令 `infra [status|up|down] [--purge]`；`parseInfraArgs(argv)` 导出；`VERSION` 0.6.0 → 0.7.0；`COMMANDS` 与 `USAGE` 更新。

- [ ] **Step 1: 写失败测试**

在 `e2e-orchestrator.test.mjs` 顶部的 import 中补入新导出（`ensureIdentity`、`writeRunLease`、`pruneRunLeases`、`listSlotClaims`、`renderIsolatedEnv`、`parseInfraArgs` 等，按实际名称），然后追加：

```js
test('parseInfraArgs：status 默认；up；down --purge；拒绝未知动作/多余参数', () => {
  assert.deepEqual(parseInfraArgs(['infra']), { command: 'infra', action: 'status', purge: false })
  assert.deepEqual(parseInfraArgs(['infra', 'up']), { command: 'infra', action: 'up', purge: false })
  assert.deepEqual(parseInfraArgs(['infra', 'down', '--purge']), { command: 'infra', action: 'down', purge: true })
  assert.throws(() => parseInfraArgs(['infra', 'reset']), /status.*up.*down/)
  assert.throws(() => parseInfraArgs(['infra', 'status', '--purge']), /--purge/)
})

test('startRun（隔离底座）：写 e2e.isolated.env、拉起共享基础设施、按槽位端口启动', async () => {
  const root = makeIsolatedTsProject() // 见下：e2e/env/e2e-env.mjs + e2e/env/base-capabilities.json + e2e/package.json scripts
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-state-'))
  try {
    const ensureCalls = []
    const spawnArgs = []
    const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
    const run = await startRun(root, { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }, {
      check: fakeTsCheck,
      // 用当前进程 pid 作假子进程号：租约存活判据按 pid + startedAt，假 pid 会被当死租约清掉
      spawnImpl: (command, args) => { spawnArgs.push(args); return { pid: process.pid, unref() {} } },
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    const isolated = fs.readFileSync(path.join(root, 'e2e', '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.match(isolated, /E2E_PG_PORT=55450/)
    assert.match(isolated, /E2E_PG_DB=thirdnet_e2e_[a-z0-9_]+_01/)
    assert.match(isolated, /E2E_REDIS_KEY_PREFIX=admin\.e2e\.[a-z0-9_]+\.01/)
    assert.match(isolated, /E2E_REDIS_PORT=56395/)
    assert.deepEqual(spawnArgs.at(-1).slice(1), ['run-isolated', '--workers=4'])
    assert.equal(run.run.args.includes('--workers=4'), true)
    assert.ok(run.hints.some(h => h.includes('共享测试基础设施')))
    assert.ok(run.hints.some(h => h.includes('本轮隔离身份') && h.includes('槽位 1') && h.includes('5110')), JSON.stringify(run.hints))
    assert.equal(run.run.isolation.slot, 1)
    assert.match(run.run.isolation.dbName, /^thirdnet_e2e_[a-z0-9][a-z0-9_]*_01$/)
    assert.match(run.run.isolation.redisPrefix, /^admin\.e2e\.[a-z0-9][a-z0-9_]*\.01$/)
    assert.equal(listSlotClaims(state).length, 1)
    assert.equal(pruneRunLeases(state).length, 1)
    // 结果附录的环境节带隔离身份（report 阶段不重新探测项目，直接读 run.json 的记录）
    const appendix = renderResultsMarkdown({
      run: { ...run.run, isolation: run.run.isolation },
      output: { summary: { passed: 1, failed: 0, skipped: 0, flaky: 0, didNotRun: 0 }, envExitCode: 0 },
      results: { projects: { admin: { passed: 1, failed: 0, skipped: 0, flaky: 0 } }, failures: [], skipped: [] },
      risk: { level: '—', label: '', reason: '' },
      meta: null,
    })
    assert.ok(appendix.includes('| 测试环境隔离 | 槽位 1；'))
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：有其他活轮次时默认 worker 降到 2；显式 --workers 优先', async () => {
  const root = makeIsolatedTsProject()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-worker-'))
  try {
    writeRunLease(state, { projectKey: 'D:/other/e2e', pid: process.pid, runId: 'other', workers: 4, startedAt: new Date().toISOString() })
    const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
    const deps = (args) => ({
      check: fakeTsCheck,
      spawnImpl: (command, argv) => { args.push(argv); return { pid: 424241, unref() {} } },
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    const args1 = []
    const dflt = await startRun(root, { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }, deps(args1))
    assert.deepEqual(args1.at(-1).slice(1), ['run-isolated', '--workers=2'])
    assert.ok(dflt.hints.some(h => h.includes('其他项目') && h.includes('2 个 worker')))
    const args2 = []
    const explicit = await startRun(root, { command: 'start', projectRoot: root, workers: 8, grep: [], project: [], passthrough: [] }, deps(args2))
    assert.deepEqual(args2.at(-1).slice(1), ['run-isolated', '--workers=8'])
    assert.ok(!explicit.hints.some(h => h.includes('2 个 worker')))
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座 + 手工外部模式）：只写应用端口、不拉起共享基础设施', async () => {
  const root = makeIsolatedTsProject()
  fs.mkdirSync(path.join(root, 'e2e', '.e2e-runtime'), { recursive: true })
  fs.writeFileSync(path.join(root, 'e2e', '.e2e-runtime', 'e2e.local.env'),
    'E2E_PG_HOST=10.0.0.9\nE2E_PG_USER=e2e\nE2E_PG_PASSWORD=p\nE2E_REDIS_HOST=10.0.0.8\n')
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-manual-'))
  try {
    let infraCalls = 0
    const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
    await startRun(root, { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }, {
      check: fakeTsCheck,
      spawnImpl: () => ({ pid: 424243, unref() {} }),
      isPortBusy: async () => false,
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    const isolated = fs.readFileSync(path.join(root, 'e2e', '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.doesNotMatch(isolated, /E2E_PG_|E2E_REDIS_/)
    assert.equal(infraCalls, 0)
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('老底座（无能力标记）：start 不写 e2e.isolated.env、不调 ensureInfra，但仍写并发租约', async () => {
  // 沿用现有 TS 底座夹具（e2e/env/e2e-env.mjs 无 base-capabilities.json）
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-old-base-'))
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-old-state-'))
  fs.mkdirSync(path.join(root, 'e2e', 'env'), { recursive: true })
  fs.writeFileSync(path.join(root, 'e2e', 'env', 'e2e-env.mjs'), '')
  try {
    let infraCalls = 0
    const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
    await startRun(root, { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }, {
      check: fakeTsCheck,
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      ensureInfra: async () => { infraCalls += 1; return { reused: true, started: false, state: 'running' } },
      stateDir: state,
    })
    assert.equal(fs.existsSync(path.join(root, 'e2e', '.e2e-runtime', 'e2e.isolated.env')), false)
    assert.equal(infraCalls, 0)
    assert.equal(pruneRunLeases(state).length, 1)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(state, { recursive: true, force: true })
  }
})

test('startRun（隔离底座）：本套件还有登记的存活服务时不换槽（不偷改 e2e.isolated.env）', async () => {
  const root = makeIsolatedTsProject()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-own-busy-'))
  try {
    const first = await ensureIdentity({ suiteDir: path.join(root, 'e2e'), dir: state, isPortBusy: async () => false })
    const runtimeDir = path.join(root, 'e2e', '.e2e-runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.writeFileSync(path.join(runtimeDir, 'processes.json'),
      JSON.stringify([{ name: 'backend', pid: process.pid }]))
    const fakeTsCheck = async () => ({ hints: [], detected: { channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true } } })
    await startRun(root, { command: 'start', projectRoot: root, grep: [], project: [], passthrough: [] }, {
      check: fakeTsCheck,
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      isPortBusy: async port => port === first.identity.formulaPorts.backend,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.deepEqual(listSlotClaims(state).map(c => c.slot), [1])
    const isolated = fs.readFileSync(path.join(runtimeDir, 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('startRun（隔离底座）：其他项目在跑且本轮走微信运行时给出单实例提示', async () => {
  const root = makeIsolatedTsProject()
  addMinigramFrontend(root) // 没有小程序前端的项目不跑微信，不该给这条提示
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-iso-wechat-'))
  try {
    writeRunLease(state, { projectKey: 'D:/other/e2e', pid: process.pid, runId: 'other', workers: 4, startedAt: new Date().toISOString() })
    const fakeTsCheck = async () => ({
      hints: [],
      detected: {
        channel: 'ts', blocking: [], warnings: [], notes: [], leftovers: { empty: true },
        features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } },
      },
    })
    const run = await startRun(root, { command: 'start', projectRoot: root, mpRuntime: 'wechat', grep: [], project: [], passthrough: [] }, {
      check: fakeTsCheck,
      spawnImpl: () => ({ pid: process.pid, unref() {} }),
      isPortBusy: async () => false,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.ok(run.hints.some(h => h.includes('微信开发者工具') && h.includes('同一台机器')), JSON.stringify(run.hints))
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})

test('deployProject（隔离底座）：本项目有活轮次时端口被占也不换槽、不改 e2e.isolated.env', async () => {
  const root = makeIsolatedTsProject()
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-deploy-own-'))
  try {
    const suiteDir = path.join(root, 'e2e')
    const first = await ensureIdentity({ suiteDir, dir: state, isPortBusy: async () => false })
    writeRunLease(state, { projectKey: canonicalPath(suiteDir), pid: process.pid, runId: 'active', workers: 4, startedAt: new Date().toISOString() })
    const info = { channel: 'ts', projectRoot: root, e2eDir: suiteDir, features: { mpRuntime: true }, prerequisites: { wechatDevtools: { state: 'installed' } } }
    const spawnImpl = () => ({ on: (event, cb) => { if (event === 'close') queueMicrotask(() => cb(0)) } })
    const code = await deployProject(info, {
      mpRuntime: 'h5',
      spawnImpl,
      isPortBusy: async port => port === first.identity.formulaPorts.backend,
      ensureInfra: async () => ({ reused: true, started: false, state: 'running' }),
      stateDir: state,
    })
    assert.equal(code, 0)
    const isolated = fs.readFileSync(path.join(suiteDir, '.e2e-runtime', 'e2e.isolated.env'), 'utf8')
    assert.match(isolated, /E2E_BACKEND_PORT=5110/)
    assert.deepEqual(listSlotClaims(state).map(c => c.slot), [1])
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }) }
})
```

其中测试辅助 `makeIsolatedTsProject()`：建临时根，写 `e2e/env/e2e-env.mjs`、`e2e/env/base-capabilities.json`（内容同 Task 5）与 `e2e/package.json`（`scripts` 含 `"test:isolated": "node env/e2e-env.mjs run-isolated"`、`"env:down": "node env/e2e-env.mjs down"`、`"mp:doctor": "node env/e2e-env.mjs mp-doctor"`、`"deploy": "node env/e2e-env.mjs deploy"`——后两个让 `inspectProject` 的 `mpFeature` 为真）。测试 import 里除新导出外补 `canonicalPath`（deploy 用例算 `projectKey` 用）。注意清理临时状态目录。

- [ ] **Step 2: 运行确认失败**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`
Expected: FAIL（`parseInfraArgs` 等不存在/行为不符）。

- [ ] **Step 3: 实现**

- 新增内部辅助 `prepareIsolation(info, { isPortBusy, stateDirPath })`：
  - `ownActive = listRuns(info.paths.runsDir).some(isRunAlive) || registryHasLiveProcess(info.paths.registry) || ownLeaseAlive`（`registryHasLiveProcess` 读 `processes.json` 数组，任一条 `isAlive(record.pid)` 为真即真——崩溃后残留的服务进程也算本项目的，不能被当成“无关进程”而换槽；`ownLeaseAlive` = `pruneRunLeases(stateRoot, { isAlive })` 里有 `projectKey` 等于本项目的存活租约——`run.json` 缺失/损坏时仍能认出自己在跑）；
  - 调用 `ensureIdentity({ suiteDir: info.paths.e2eDir, overrides: mergeEffectiveEnv({ local: info.fileEnv, processEnv: process.env }), dir: stateDirPath ?? stateDir(), isPortBusy, allowMove: !ownActive })`；
  - `mkdirSync(runtimeDir)` 后 `writeFileSync(paths.isolatedEnv, renderIsolatedEnv(identity, { manualExternal: info.manualExternal }))`；
  - 返回 `{ identity, moved, busy, ownActive }`；
- `startRun`：
  1. `let info = inspectProject(projectRoot)`；`validateOptionsForChannel(info.channel, options)`；
  2. TS 且 `info.supportsIsolation`：执行 `prepareIsolation(info, { isPortBusy: deps.isPortBusy, stateDirPath: deps.stateDir })`，再 `info = inspectProject(projectRoot)` 让后续读取新有效配置；
  3. `check` 预检照旧；再 `validateOptionsForChannel(info.channel, options, detected)`；
  4. TS 且 `info.supportsIsolation && !info.manualExternal`：`const ensured = deps.ensureInfra ? await deps.ensureInfra() : await ensureSharedInfra({ runCompose: deps.runCompose })`；hints 加 `共享测试基础设施已就绪（${ensured.reused ? '复用正在运行的实例' : '已创建'}）。`；
  5. worker 预算对**所有 TS 轮次**启用（老底座也写租约，使升级项目能看到并分摊老底座轮次）：`const stateRoot = deps.stateDir ?? stateDir()`；`const projectKey = canonicalPath(info.paths.e2eDir)`；`const alive = pruneRunLeases(stateRoot, { isAlive: lease => isRunAlive({ pid: lease.pid, startedAt: lease.startedAt, channel: 'ts', logFile: '' }) })`；`otherActive = alive.filter(l => l.projectKey !== projectKey).length`；`defaultWorkers = otherActive > 0 ? defaultWorkersForConcurrency(otherActive) : DEFAULT_TS_WORKERS`；`args = buildBaseArgs({ ...options, workers: options.workers ?? defaultWorkers })`；未显式传 `--workers` 时：`otherActive>0` 加提示 `检测到其他项目有 ${otherActive} 轮在跑，本轮按默认 ${defaultWorkers} 个 worker 跑（总预算 ${DEFAULT_TS_WORKERS}）。要改并发，下次 start 带 --workers N。`，否则保留原「本轮按默认 4 个 worker 跑…」提示；
  6. 微信并发提示：`otherActive > 0 && runsMinigram && wechatRequested`（`runsMinigram = Boolean(info.layout.minigram) && (options.project.length === 0 || options.project.includes('minigram'))`；`wechatRequested = options.mpRuntime === 'wechat' || (options.mpRuntime == null && info.localEnv.E2E_MP_RUNTIME !== 'h5')`）时 hints 加 `微信开发者工具同一台机器同一时刻只能跑一个小程序项目：检测到其他项目有轮次在跑，本轮走微信运行时可能互相干扰；可错开运行，或本轮改用 --mp-runtime h5 / 只跑 --project=admin。`；
  7. 隔离身份留痕：TS 且 `supportsIsolation` 时 `run.json` 多记一项 `isolation: { slot, ports: portEntries(slot, effectiveEnv), dbName, redisPrefix, moved }`（手工外部模式没有数据层身份时 `dbName/redisPrefix` 仍取槽位身份里的值并加 `manualExternal: true`），并在 hints 加一行 `本轮隔离身份：槽位 ${slot}；端口 ${ports.map(p => `${p.name} ${p.port}`).join(' / ')}；测试库 ${dbName}；Redis 前缀 ${redisPrefix}`；`renderResultsMarkdown` 的「环境」表在有 `run.isolation` 时多一行 `| 测试环境隔离 | 槽位 ${slot}；${端口串}；测试库 ${dbName}；Redis 前缀 ${redisPrefix} |`；
  8. spawn 后写 `run.json` 同时（所有 TS 轮次）`writeRunLease(stateRoot, { projectKey, pid: child.pid, runId, workers: options.workers ?? defaultWorkers, startedAt: run.startedAt })`；
  9. `checkBeforeStart` 的全量提示按新策略改写：支持隔离的项目写「同一套件目录同一时间只跑一轮；其他项目可由编排器隔离后并行（worker 自动分摊）」，老底座保留原「同一台机器上不要再跑另一轮 E2E」；
- `deployProject`：`deps` 增加 `ensureInfra/isPortBusy/runCompose/stateDir`；若 `info.projectRoot` 存在，重新 `inspectProject(info.projectRoot)`；`supportsIsolation` 时执行 `prepareIsolation(info, { isPortBusy: deps.isPortBusy, stateDirPath: deps.stateDir })` 并重新 inspect（与 `startRun` 同一套 `ownActive` 判定，**不无条件 `allowMove: true`**——本项目正在跑或还有登记服务时不换槽、不偷改 `e2e.isolated.env`），非 `manualExternal` 时先 `ensureSharedInfra`（可注入）；之后按现有逻辑检查 mp 能力/派生 deploy；
- `cleanupProject`：`effectiveEnv = info.effectiveEnv ?? info.localEnv`；`slot = info.supportsIsolation ? (listSlotClaims(stateDir()).find(c => c.projectKey === canonicalPath(info.paths.e2eDir))?.slot ?? null) : null`；`external`/`resolvePorts(effectiveEnv, { withMinigram, slot })`/`composeProject` 改用 effectiveEnv；若共享模式（`info.supportsIsolation && !info.manualExternal`）notes 加一条「共享测试基础设施由编排器统一管理，cleanup 不停止它；需要停止时执行 infra down。」；
- `parseInfraArgs(argv)`：`argv[0]==='infra'`，位置动作默认 `status`（只认 `status|up|down`），仅 `down` 允许 `--purge`，其它参数/多余位置报错；
- `main` 在 `deploy` 分支后加 `infra` 早分流：`parseInfraArgs` → `status/up/down` 调用共享基础设施模块，输出 JSON，正常退出码 0（异常走 `fail` → 2）；`infra down` 时若 `pruneRunLeases(stateDir())` 有存活轮次，输出 JSON 加 `notes` 提示（仍执行停止，由调用方决定）；`COMMANDS` 加 `'infra'`、`USAGE` 与文件头用法补 `infra [status|up|down] [--purge]`；`VERSION` 改 `0.7.0`。

- [ ] **Step 4: 运行确认通过**

Run: `cd E:\VibeCoding\thirdnet\thirdnet-dev && node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs`
Expected: PASS（含既有测试；若旧测试断言 `detect` 新 note/字段或 `--workers` 提示措辞需按新行为同步更新）。

- [ ] **Step 5: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.mjs plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs
git commit -m "feat(e2e): 编排器 start/deploy 启用项目槽位隔离与共享基础设施，按并发分摊 worker"
```

### Task 11: 技能文档、版本同步与全量校验

**Files:**
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/references/environment.md`
- Modify: `plugins/thirdnet-fullstack/skills/e2e-testing/references/fix-loop.md`
- Modify: `plugins/thirdnet-fullstack/README.md`、仓库根 `README.md`、仓库根 `CLAUDE.md`
- Modify: `plugins/thirdnet-fullstack/.claude-plugin/plugin.json`
- Modify: `.claude-plugin/marketplace.json`
- Modify: `plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md`
- Modify: `plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md`

**Interfaces:**
- Consumes: Task 6-10 的最终行为与测试结果
- Produces: 文档与版本号一致（`node scripts/check-layout.mjs` 全绿）

- [ ] **Step 1: 更新 e2e-testing 技能文档**

`SKILL.md`：
- frontmatter `metadata.version` 1.4.0 → 1.5.0；
- 铁律 3 改写：同一套件目录同一时间只跑一轮；不同项目可由编排器隔离后同时跑（共享 PG/Redis + 独立槽位端口/库名/Redis 前缀 + 并发 worker 默认预算）；删除「不要主动这么编排 / 同时不跑另一套 E2E」的旧说法，改为提醒同一台机器重负载时酌情缩范围；`cleanup` 不停共享基础设施，只有 `infra down` 停；**说明编排器接管的项目首次从槽位 1 起跑（端口默认 +10，如后端 5110），与升级前手跑 `npm run env:up` 的 5100 端口不同**；
- 铁律 4 的「TS 测试库只能是 thirdnet_e2e」改为「`thirdnet_e2e` 或受控后缀 `thirdnet_e2e_<后缀>` 的项目测试库」；
- 阶段 0 探测表：补充 `isolation` / `sharedInfra` 字段说明、老底座升级模板提示、共享基础设施缺失/停止时 `start` 自动创建；
- 阶段 1 环境：说明共享基础设施自动起/复用、手工外部模式优先、`infra` 子命令、直接 `npm run env:up` 需先 `infra up`；
- 阶段 3 执行：默认 worker 并发分摊（`max(1, floor(4/(k+1)))`，显式 `--workers` 优先；老底座轮次也参与租约计数）；微信运行时单实例提示（其他项目在跑时提示错开或改用 H5）；
- 编排器速查表加 `infra [status|up|down] [--purge]` 行，`start` 行注明隔离与并发预算；输出形态清理说明同步；补一句回到 docker 模式需删除 `e2e.isolated.env`。

`references/environment.md`：ThirdNet 通道补「多项目并行与共享基础设施」小节（端口 55450/56395、`thirdnet-e2e-shared`、槽位 1..19、库名/前缀规则、清理边界只清自己的库/前缀、`cleanup` 不停止基础设施、老底座兼容端口、手工外部模式优先、微信单实例限制）。

`references/fix-loop.md`：把「同一时间只跑一轮（铁律 3）」限定为同一套件目录；端口释放提示仍针对旧 docker 模式/应用端口，补一句共享基础设施容器不随 cleanup 重启故无释放期。grep 整个 `skills/e2e-testing/` 下 `thirdnet_e2e`、`只跑一轮`、`并行`、`55432`、`5100` 等旧口径逐处核对修正（含 evals 提示词若与新能力冲突）。

- [ ] **Step 2: 版本号与 CHANGELOG**

- `plugins/thirdnet-fullstack/.claude-plugin/plugin.json`：version `3.8.0`；
- `.claude-plugin/marketplace.json`：thirdnet-fullstack 条目 version `3.8.0`；顶层 `metadata.version` `0.109.0`；
- `plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md` frontmatter `version: "3.8.0"`；
- `plugins/thirdnet-fullstack/README.md` 版本行：`3.8.0`（目录清单 `thirdnet-plugins` v0.109.0）；
- 仓库根 `README.md`：`### thirdnet-fullstack (v3.8.0)`、`marketplace.json ... (v0.109.0)`、`thirdnet-fullstack/ ... （v3.8.0）`；根 `CLAUDE.md` 的 `（v3.7.8）` → `（v3.8.0）`；grep 确认没有残留旧版本引用；
- `CHANGELOG.md` 顶部加 `## 3.8.0 - 2026-12-19` 条目：记录编排器共享基础设施/槽位隔离/worker 预算/`infra` 子命令、底座联动（Admin 模板 0.0.78）、测试数量（以实际运行结果为准）与边界限制。

- [ ] **Step 3: 全量校验**

Run:
```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-isolation.test.mjs
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-shared-infra.test.mjs
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-orchestrator.test.mjs
node --test plugins/thirdnet-fullstack/skills/e2e-testing/scripts/e2e-coverage.test.mjs
node --test scripts/check-layout.test.mjs
node scripts/check-layout.mjs
```
Expected: 全部 PASS / 全绿。底座侧再跑：
```bash
cd E:\VibeCoding\thirdnet\ThirdNet.AI\e2e-tests
node --test env/e2e.config.test.mjs env/lib/test-db-name.test.mjs env/lib/preflight.test.mjs
```
Expected: PASS。

- [ ] **Step 4: 提交**

```bash
cd E:\VibeCoding\thirdnet\thirdnet-dev
git add plugins/thirdnet-fullstack/skills/e2e-testing/SKILL.md plugins/thirdnet-fullstack/skills/e2e-testing/references/environment.md plugins/thirdnet-fullstack/skills/e2e-testing/references/fix-loop.md plugins/thirdnet-fullstack/.claude-plugin/plugin.json plugins/thirdnet-fullstack/.claude-plugin/CHANGELOG.md plugins/thirdnet-fullstack/skills/thirdnet-fullstack/SKILL.md plugins/thirdnet-fullstack/README.md README.md CLAUDE.md .claude-plugin/marketplace.json
git commit -m "thirdnet-fullstack 版本 3.7.8→3.8.0：e2e 多项目并行（共享数据层 + 独立槽位身份 + 并发 worker 预算）"
```
