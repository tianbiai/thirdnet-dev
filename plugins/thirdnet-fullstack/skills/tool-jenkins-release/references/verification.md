# 验证状态

- 脚本单测：`node --test plugins/thirdnet-fullstack/skills/tool-jenkins-release/scripts/jenkins-release.test.mjs`（内置 mock Jenkins：`probe`、计划模式与必填守卫、中文参数按 UTF-8 到达、无参 Job 走 `/build`、`wait` 的 0/2/10/11、`status`、`console`、`pending-input`、用法错误）。
- 本地试验台（`deploy-framework/tests/manual/lab/pilot.sh`，真实 Jenkins 2.541.3，框架 2026.12.2）：
  - 干净环境重建（`down.sh → up.sh full → pilot.sh all`）：121 项断言全部通过（2026-12-22，在最终代码上；此前一轮 120 项也全部通过）。
  - 补入自审白名单后重建（2026-12-24，同一套 `down.sh → up.sh full → pilot.sh all`）：136 项断言全部通过——新增 N1b（白名单里是别的项目，同人审批仍被拒）与 N1c（列入本项目，管理员触发并自己批准后发布完成，构建描述带 `(self-approved)`、日志写自审说明、目标机历史记录审批人是本人）。

| 操作 | 状态 | 记录 |
|---|---|---|
| `probe` | 已实测 | 版本号来自 `X-Jenkins` 响应头；发布账号 `rel-eng` 认证通过 |
| `trigger`（计划模式） | 已实测 | 只打印 Job 与参数；对 `-deploy` / `-rollback` / `-upload` Job 缺必填参数时拒绝（退出码 1） |
| `trigger --yes` → `wait --queue` | 已实测 | `demo-site-build` 以 `REVISION=r` 构建成功，`release-N.json.svnRevision` 等于 r；中文备注在 Jenkins 里码点正确；`REMARK` 留空也能构建（7b） |
| 不传 `BRANCH` 的构建 | 已实测 | 小程序构建 Job 不传 `BRANCH` 时按 Jenkinsfile 里填的默认分支 `/trunk` 检出，`status` 的参数是 `BRANCH=/trunk` |
| 触发没有参数的 Job | 已实测 | `ops-inspect` 走 `/build`（`buildWithParameters` 在 2.541 返回 400 `is not parameterized`） |
| `wait` 成功 / 失败 | 已实测 | test 部署成功返回 0；门槛未过的 prod 部署、同人审批的 prod 部署、`BUILD_ENV=none` 的小程序构建、test 包上传 prod 返回 2 |
| `wait` 挂起审批 | 已实测 | prod 部署在 `input` 处返回 10 并输出 `pending-input=<地址>`；批准后的片刻 `/input/` 仍是 200，所以连续两次确认后才报挂起；`SKIP_TEST_GATE=true` 时先在 `SKIP_TEST_GATE` 表单挂起 |
| `wait` 超时（`--timeout` 到点） | 待验证 | 只有 mock 覆盖 |
| `pending-input` | 已实测 | 挂起时 200 + 表单 `name="proceed"`；处理完 404 |
| `status` / `console --tail` | 已实测 | 参数、描述（含 `approvedBy=`、`confirmedBy=`、`testGateSkipped by …`、`uploaded appid=… robot=… version=…`）、失败原因行 |
| 非审批人提交批准被拒 | 已实测 | 发布账号 `rel-eng` 提交 `PROD_APPROVAL` / `SKIP_TEST_GATE` → 400 `You need to be rel-approver to submit this`（试验台辅助，技能不提交） |
| 名单内账号审批 | 已实测 | `rel-approver`（`RELEASE_APPROVERS` 名单里，只是普通账号）提交 `PROD_APPROVAL` 后部署完成，描述 `approvedBy=rel-approver`，目标机历史 `"approver":"rel-approver"` |
| 四眼原则 | 已实测 | 管理员触发并自己批准 → `四眼原则：正式发布的触发人（admin）不能同时是审批人` |
| prod 回滚确认 | 已实测 | prod 回滚 Job 挂起确认（退出码 10），发布工程师本人（`rel-eng`，在 `RELEASE_ENGINEERS` 里）确认后成功，描述 `confirmedBy=rel-eng` |
| 环境无关包晋升 | 已实测 | `BUILD_ENV=none` 的构建 #N 先发 test 再发 prod 都成功（`release.json.buildEnv` 为 `null`） |
| 测试门槛 | 已实测 | 同修订号的 test 构建留下 `<build>.test-ok`，`BUILD_ENV=prod` 的构建按「分支 + 修订号」认到证据；没有证据的 prod 部署被拒（`testGate 未通过`） |
| 紧急跳过通道 | 已实测 | `SKIP_TEST_GATE=true`：发布工程师不能替审批人确认，审批人填原因后再主审批，发布完成，描述含 `testGateSkipped by rel-approver: …` |
| 小程序上传 | 已实测（替身） | `<p>-<c>-upload` 不挂起直接成功；描述记 `uploaded appid=… robot=2 version=…`（prod 为 1 号）；替身 `miniprogram-ci` 收到的密钥文件 sha256 与录入一致，上传后临时密钥已删、工作区无残留 |
| 审批超时（2 小时 / 30 分钟） | 机制已实测，时长未实测 | 试验台的 `timeout-check.sh` 用 1 分钟的替身 Job（同样的 `timeout` 包 `input` 写法）验证：到点构建 `ABORTED`、批准后的步骤不执行、中止后没有可提交的表单；框架 Pipeline 里的两个时长本身没有等到过 |
| 真实的小程序上传 | 未验证 | 只用替身跑通，没有向微信真实上传过 |

试验台里发现过的框架行为，都已随框架 2026.12.2 修掉并在上面的用例里复验：`REMARK` 留空构建失败、`BUILD_ENV=none` 的包不能部署、`submitter` 填角色名无人能批、prod 回滚确认的 `input` 返回值被解包。
