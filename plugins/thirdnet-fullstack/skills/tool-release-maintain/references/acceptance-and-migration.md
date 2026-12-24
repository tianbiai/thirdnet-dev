# 验收与迁移

自动化测试与本地试验台覆盖不到、必须在真实 Jenkins 与真实服务器上确认的项目。新项目接入后做一次；从 Octopus 迁移的项目在「测试发布通过」后逐项做，全部通过才下线 Octopus。

## 验收清单

每项写明怎么验（用哪个技能的哪一步）与通过的标志。

- [ ] **构建**：走 `flow-release`「发到测试环境」的构建一步。通过标志：`status` 显示成功；`console` 里 `release.json` 含实际的 `svnRevision`、`frameworkVersion`、`artifact` 与 `deployBundle` 两个 sha256。
- [ ] **测试环境部署**：健康检查通过；目标机历史由运维用 `list.sh` 确认；控制器的 `FRAMEWORK_ROOT/state/test-gate/<p>/<c>/` 出现 `<构建号>.test-ok` 且含分支与修订号（用运维 Job `ops-inspect` 看）。
- [ ] **正式环境审批**：发正式时审批人身份被写入构建描述与目标机历史；同一人触发并审批被拒绝（四眼）；项目列入自审白名单 `ALLOW_SELF_APPROVE_PROJECTS` 时同一人可以完成，构建描述带 `(self-approved)`。
- [ ] **测试门槛**：同一构建号通过；构建时配置前端用同一分支加修订号的 prod 构建通过；换一个修订号被拒绝；`SKIP_TEST_GATE` 路径留痕。没有 test 环境的项目登记 `testGateWaiver` 后，审批消息显示 `passed (testGateWaiver: …)`。
- [ ] **正式发布**：同构建号（构建时配置前端为同源码修订的 prod 构建）发布成功。
- [ ] **Jenkins 回滚**：回滚到上一构建成功并健康检查通过；prod 回滚的确认人被记录（`confirmedBy=`），触发人本人可以确认。
- [ ] **本地回滚演练**：不经过 Jenkins 的 `rollback-local` 成功（运维执行）。
- [ ] **环境无关包晋升**（后端服务、运行时配置的前端）：`BUILD_ENV=none` 的同一个构建号先发 test 再发 prod 都成功。
- [ ] **紧急跳过通道**（可选，演练用）：`SKIP_TEST_GATE=true` 时发布工程师不能替审批人确认，审批人填原因后发布完成，构建描述含 `testGateSkipped by <账号>: <原因>`。
- [ ] **审批超时**（可选）：挂着不批，主审批 2 小时、回滚确认 30 分钟后构建以中止结束，服务器状态不变。
- [ ] **小程序上传**（`appType=miniapp-wechat` 的项目）：上传密钥已录成机密文件凭据，上传节点装了 `miniprogram-ci` 且出口 IP 在小程序后台白名单里；`upload test` 成功后在小程序后台能看到该机器人上传的开发版本，版本号与备注正确；`upload prod` 用另一编号。提审与发布由项目负责人在小程序后台完成。
- [ ] **Agent 离线**：模拟 Agent 离线不触发服务中断；定义好本地应急通道。
- [ ] **备份恢复演练**：Jenkins 备份恢复演练通过。
- [ ] **巡检基线**：`tool-jenkins-admin` 的 `doctor` 没有未处理项；`export snapshot` 留一份基线。

## 迁移（Octopus → 发布标准）

1. **盘点**：按 [octopus-migration-checklist](../../tool-deploy-standard/references/octopus-migration-checklist.md) 逐项目盘点项目、环境、目标、变量、部署步骤与网络方向；表里只记变量名称与存放位置，不抄密钥值。
2. **迁移前确认**：盘点表里的现场确认项——Jenkins 版本可运行 inbound agent、插件齐全、脚本已批准、`FRAMEWORK_ROOT` 下有项目钉的框架版本、清单与门槛证据目录、每个网络分区的出站地址与端口、目标机架构与基础镜像、目标机配置已从旧服务器或 Octopus 变量迁移并核对权限、旧环境备份完成。
3. **接入**：走 `flow-release` 的「新项目第一次接入发布标准」场景。
4. **验收**：上面的清单；迁移状态按「未开始 → 盘点完成 → 模板接入 → 测试发布通过 → 正式发布通过 → 回滚演练通过 → 已下线 Octopus」推进，记在盘点表里。
5. **下线 Octopus**：回滚演练通过、备份恢复演练通过，并由业务方确认后，才把旧环境下线；下线前保留旧环境的备份与历史记录。
