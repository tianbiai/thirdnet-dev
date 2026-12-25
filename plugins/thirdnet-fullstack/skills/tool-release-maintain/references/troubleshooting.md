# 排障

原则：先读具体的日志行再下结论（`tool-jenkins-release` 的 `console --job <job> --build <n> --tail 60`）；不重复触发同一个失败构建；要不要回滚由用户决定；目标机上的查看与处理都出命令清单给运维。更全的现象表在运维手册「常见故障排查」（副本见 [ops-manual](../../tool-deploy-standard/references/ops-manual.md)）。

## 按失败位置定位

| 失败位置 | 看什么 | 常见原因与处理 |
|---|---|---|
| 本地：`trigger` 被拒 | 命令回显 | 缺必填参数（按 `tool-jenkins-release`「每个 Job 必须显式传的参数」补齐）；Job 名不对（取自 `ci/release-manifest.json`）；认证不满足，或 `JENKINS_URL` 的协议写错（只认 `http://` 与 `https://`） |
| 构建 Job | 控制台日志 | 模板占位符没替换（`PROJECT_BUILD_COMMANDS` 等仍是 `REPLACE_ME`）；构建或测试命令失败；框架标签不存在或标签里的 `VERSION` 与标签名不一致；制品扩展名与 appType 不匹配。改完重新构建 |
| 构建时配置的前端没选 `BUILD_ENV` | 控制台日志 | `deploy/project.json 声明 frontendConfigMode=build-time，构建时必须选择 BUILD_ENV=test 或 prod`：按目标环境重新构建；`BUILD_ENV=none` 的包不再产出（框架 2026.12.2 起） |
| 部署 Job 准备阶段 | 控制台日志 | 取不到归档（归档被清理、Job 名或构建号不对、制品复制未授权——管理员 `jobs apply`）；`框架版本 X 不在 FRAMEWORK_ROOT 下`（`framework install`）；`TARGETS 中的目标不在 … 环境清单`（名字与清单一致或留空）；构建的 `BUILD_ENV` 与目标环境不一致（按环境重新构建）；提示待脚本批准（管理员 `approvals approve`） |
| 测试门槛 | 审批前的日志 | `testGate 未通过`：同构建号（构建时配置前端：同分支同修订号）的 test 部署要成功过；没有 test 环境看 `testGateWaiver`；紧急时由用户明确提出 `SKIP_TEST_GATE=true`（先由审批人填原因确认，再走主审批） |
| 审批 | 构建状态与页面提示 | `未配置审批人名单`（Jenkins 没配 `RELEASE_APPROVERS`，prod 部署与回滚直接失败：管理员 `roles ensure --approver-user …`）；四眼原则拒绝（换一位审批人；项目确需同人触发并审批的，走变更评审后由管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目> --yes` 列入白名单）；审批人提交批准被拒（账号不在 `RELEASE_APPROVERS` 名单，管理员核对全局变量与角色成员）；等待超过时限被中止（主审批 2 小时、跳过确认与回滚确认 30 分钟；由用户决定是否重新触发） |
| 上传 Job（小程序） | 控制台日志 | `upload Pipeline 只用于 appType=miniapp-wechat 的制品`（普通组件应走 deploy Job）；`buildEnv=test 不能上传到 ENV=prod`（用同修订号 `BUILD_ENV=prod` 的构建）；`构建节点上没有安装 miniprogram-ci`（在上传节点 `npm install -g miniprogram-ci`，或 `globals ensure --set MINIPROGRAM_CI_HOME=<目录>`）；`小程序上传失败`（让项目负责人核对上传密钥是否有效、上传节点的出口 IP 是否在小程序后台的白名单里；密钥内容不进对话，由负责人重新交给管理员录成机密文件凭据） |
| 目标机执行 | 控制台日志 | `deployment already in progress`（同一组件有另一个部署或回滚在跑，或上次进程被杀后锁未释放）；`missing config file: …/config/app.env`（运维按交接单落盘）；`systemctl restart failed`（Agent 账号权限或 unit）；`artifact is not a static site` / `not an IIS site`（制品内容）；Docker 镜像加载或构建失败；`DEPLOY_ROOT` 与环境不一致 |
| 健康检查 | 控制台日志；目标机日志由运维看 | 目标机已自动回到上一版。查配置键、权限、端口、数据库可达性后再发 |
| 回滚 | 控制台日志 | 目标构建不在保留期（本地无制品时从 Jenkins 归档按原构建号重新下载或重新部署）；健康检查命令本身不可用；prod 回滚的确认被拒（确认人须在 `RELEASE_ENGINEERS` 或 `RELEASE_APPROVERS` 名单里） |
| Jenkins 或 Agent 不可用 | `probe` 的结果 | Agent 离线不影响运行中的服务；控制器故障先按备份恢复；需要回滚时给目标机 `rollback-local.sh` 清单；恢复后补记发布记录 |

## SVN 侧

| 现象 | 处理 |
|---|---|
| `commit plan` 有阻断项 | 冲突先解决；疑似密钥或生产配置文件移出工作副本或补忽略规则；改了代码没动 `changelog.md` / spec 就补上（确实不需要时才用 `--allow-no-changelog`） |
| 工作副本落后于远端 | `svn update` 后再看计划（`tool-svn-release` 的 `status` 会标出「落后」） |
| 建分支失败 | 名字不合规或已存在（`branch list` 查看；命名规则见 `tool-svn-release` 的 svn-conventions） |
| 提交说明里的中文乱码 | 提交说明以 UTF-8 文件传给 svn；用 `log` 核对入库的内容 |

## 上报框架侧问题

Pipeline、目标侧脚本、`project.json` 校验这类框架侧的问题不由技能修改。上报时给齐：现象（日志原文行）、复现步骤（哪个 Job、哪些参数）、期望行为、影响范围；等框架修订后再更新技能里的副本与说明。
