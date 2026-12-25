# 发布套共用规则

本页是发布套（`flow-release` 与六个 `tool-*` 发布工具）共用规则的**唯一出处**：凭据、写操作确认、四眼与审批、审批人名单、密钥、目标机、框架规则。各工具技能里只写一行指向；改规则只改这里。

## 凭据

| 档 | 谁用 | 凭什么 | 用途 |
|---|---|---|---|
| 发布账号 | `tool-jenkins-release` | `JENKINS_URL` / `JENKINS_USER` / `JENKINS_TOKEN`（API Token，HTTP Basic，免 CSRF crumb） | 触发构建 / 部署 / 回滚，读状态与日志，查待审批输入 |
| 管理员账号 | `tool-jenkins-admin` | `JENKINS_URL` / `JENKINS_ADMIN_USER` / `JENKINS_ADMIN_TOKEN` | 插件、脚本批准、凭据、用户令牌、角色、全局变量、节点、Job、框架版本、环境清单、备份、配置快照 |
| 审批人 | 人，在 Jenkins 页面 | 技能不持有 | prod 部署审批、prod 回滚确认、跳过测试门槛的确认 |
| SVN | `tool-svn-release` | 本机 svn 缓存认证；或 `SVN_USERNAME` + 口令经标准输入（`--password-from-stdin`） | 提交、建分支、合并、打标签 |

- 发布账号用只属于 `release-engineers` 的专用账号：不在审批人名单里，没有 Job 管理权限。
- 凭据来自环境变量或用户级文件（发布：`~/.config/thirdnet/jenkins-release.env`；管理：`~/.config/thirdnet/jenkins-admin.env`；`JENKINS_RELEASE_ENV_FILE` / `JENKINS_ADMIN_ENV_FILE` 可改路径）。不进 SVN、不进项目目录、不写日志。
- 令牌与口令经标准输入传给工具，不出现在命令行参数、对话、工单里；脚本的输出不回显任何凭据。
- `JENKINS_URL` 支持 `http://` 与 `https://`，内网可用 HTTP（令牌明文传输的风险由使用方接受）；两个脚本只拒绝写错的协议（如 `ftp://`、漏写协议），且在发出任何带令牌的请求之前就拦住。
- Jenkins 侧检出源码用的是 Jenkins 凭据库里的只读凭据（`svn-readonly`，同时能读项目 SVN 与框架 SVN），由管理员经 `tool-jenkins-admin` 创建，密码经标准输入。

## 写操作确认

- 写操作默认只出计划或预览：`commit plan`、不带 `--yes` 的 `branch create`、不带 `--yes` 的 `trigger`、`tool-jenkins-admin` 的各写命令。把计划（对象、文件清单、参数、影响）给用户看，**得到确认后**才带 `--yes` 执行。
- 只读命令不需要确认：`status`、`ignores check`、`log`、`probe`、`wait`、`console`、`pending-input`、`doctor`、`export snapshot` / `export diff`、`release-status`。
- 删除类（删 Job、删节点）要二次确认（`--confirm-name <名称>` 加 `--yes`）；不自动重启 Jenkins、不切换授权策略、不删已有角色。
- 合并只改工作副本、不提交；合并后的提交走与普通提交相同的确认。

## 四眼与审批

- prod 部署的触发人不能是审批人（四眼）；定时等自动触发的构建没有触发人时，只要求审批人在名单里。
- 例外——自审白名单（框架 2026.12.2 补入，默认不配置）：项目列在 Jenkins 全局变量 `ALLOW_SELF_APPROVE_PROJECTS`（逗号分隔的项目名）里时，触发人可以本人审批；仍要在页面点批准，审批人仍须在 `RELEASE_APPROVERS` 里，测试门槛与 `SKIP_TEST_GATE` 不变，构建描述带 `(self-approved)`、日志写自审说明。要不要给某个项目开，由运维评审后管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目>` 决定；技能不替用户申请，也不替用户改。
- prod 回滚需要确认，默认允许触发人本人确认（确认人取 `RELEASE_ENGINEERS` 与 `RELEASE_APPROVERS` 的并集）；设置了 Jenkins 全局变量 `REQUIRES_TWO_PEOPLE=true` 时收紧为双人。
- `SKIP_TEST_GATE=true` 时多一步由审批人填写原因的确认，原因与确认人写进构建描述与目标机历史，事后必须补测。
- 等待有上限（写在 Pipeline 顶部）：主审批 2 小时，跳过确认与回滚确认 30 分钟；超时按拒绝处理，Job 中止，服务器状态不变。
- 小程序上传（`upload` Job）不设审批、不走测试门槛：上传只产生开发版本，不影响线上用户；提审与发布在小程序后台人工完成。

## 审批人名单

- Pipeline 从 Jenkins 全局变量读名单：`RELEASE_APPROVERS`（审批 prod 部署的人）与 `RELEASE_ENGINEERS`（可发 prod 的发布工程师；prod 回滚的确认人是两份名单的并集）。两份都没配时，prod 部署与 prod 回滚直接失败，不放行。
- 名单是逗号分隔的 Jenkins 用户名（或安全域里的组名），由管理员用 `tool-jenkins-admin` 的 `roles ensure --release-user … --approver-user …` 随角色成员一起写入（也可以 `globals ensure --set` 单独改）；角色策略里的角色不是组，不能当 `submitter` 用，所以名单与角色成员要保持一致，`doctor` 负责比对。
- 可选的第三份是自审白名单 `ALLOW_SELF_APPROVE_PROJECTS`（项目名，不是账号）：只决定哪些项目允许触发人本人审批 prod 部署，不影响谁能批；由管理员 `globals ensure --set ALLOW_SELF_APPROVE_PROJECTS=<项目,项目> --yes` 设置，留空即关闭。
- **审批只在 Jenkins 页面由人点击**：技能不调用 `input` 的批准接口，不持有审批人凭据，也不提供代点的命令。挂起时只把审批页地址告诉用户，然后继续轮询。

## 密钥

- 密钥、连接串、证书不进 SVN、构建产物、`release.json`、Jenkins Job 配置、命令日志、工单明文；曾入库的密钥按计划轮换。
- 配置值只在编辑器里填进被忽略的填写件（`config/env/<env>/`），由运维拷到目标机 `config/app.env`（权限 600）；不在对话里填。交接单与 `check` 的输出只有键名。
- `tool-svn-release` 的提交计划会拦下疑似密钥文件与生产配置（`deploy/.env`、`config/env/` 下的文件、证书与私钥、小程序上传密钥 `private.<appid>.key`、疑似口令行）；被拦下就移出工作副本或补忽略规则，不要绕过。
- 小程序代码上传密钥由项目负责人从小程序后台生成后直接交给 Jenkins 管理员，用 `tool-jenkins-admin` 的 `credentials ensure-secret-file --file <路径>` 录成机密文件凭据；技能不读、不显示密钥内容，密钥文件用完删除，不在对话里传。

## 目标机只出清单

技能不连目标机。初始化（`init-target`）、配置落盘、Agent 安装、查看历史（`list.sh`）、应急回滚（`rollback-local.sh`）都整理成命令清单交给运维执行；清单里的真实值（地址、账号、路径）由运维在编辑器里补，不在对话里传。

## 框架规则

参数名、校验正则、门槛规则、适配器行为以 `deploy-framework/` 的代码为准，技能不改框架规则。发现文档与代码不一致或疑似缺陷：列出来告诉用户，等框架修订后再更新技能里的副本与说明。
