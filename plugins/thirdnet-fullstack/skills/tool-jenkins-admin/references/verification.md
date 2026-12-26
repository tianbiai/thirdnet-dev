# 验证状态

- 脚本单测：`node --test plugins/thirdnet-fullstack/skills/tool-jenkins-admin/scripts/*.test.mjs`（job-config 解析/XML 生成含小程序 upload Job、admin-helpers doctor/diff/插件闭包含审批人名单与小程序凭据检查、`FRAMEWORK_ROOT` 可写性按 `CONTROLLER_AGENT_LABEL` 分级、脚本签名批准状态、`--manifest` 的凭据 ID；shell `--help`/计划模式/参数校验）。`jenkins-admin-live.test.mjs` 另用假 curl 覆盖：`nodes register` 默认 EXCLUSIVE / `--allow-shared` 为 NORMAL、`jobs apply --yes` 的首次运行提示、`doctor` 的协议校验先于任何请求、`nodes secret` 只写进指定文件且输出里没有 secret、`safe-restart` / `tokens create` 不带 `--yes` 只出计划（不发请求、不写文件）。
- 本地试验台实测（Jenkins 2.541.3 + role-strategy 867 + copyartifact 805 + subversion 1351 + credentials-binding；干净环境 `down → up full → pilot.sh all` 里逐项重跑，框架 2026.12.2）：

| 操作 | 状态 | 记录 |
|---|---|---|
| `doctor` | 已实测（`JENKINS_URL` 协议、凭据 ID 取清单、`FRAMEWORK_ROOT` 分级、脚本签名为 4.3.1 新增，只有单测） | `JENKINS_URL` 协议（只认 `http://` / `https://`，在任何请求之前）、管理员认证、7 个必需插件、控制器执行器、节点、`FRAMEWORK_ROOT` 与已装版本（Prepare 不在控制器上时降为 WARN，提示到该节点验证）、SVN 只读凭据（带 `--manifest` 时按清单的 `svnCredentialsId` 查）、框架 Pipeline 的脚本签名是否已批准（未批准 / 待批准都是 WARN，给出放行命令）、审批人名单与角色成员一致性、Job 与参数（按 appType）、环境清单；小程序另查上传密钥凭据与 `MINIPROGRAM_CI_HOME`。缺凭据 / 缺 Job / 缺框架版本 / 名单不一致时逐项 FAIL 并给出对应命令 |
| `credentials ensure-username-password` | 已实测 | 创建 `svn-readonly`；密码经 stdin、未回显 |
| `credentials ensure-secret-file` | 已实测 | 创建机密文件凭据 `miniapp-upload-<p>-<c>`（XML 方式）；写入后用替身 `miniprogram-ci` 核对：凭据绑定出来的临时文件内容与录入文件的 sha256 一致；命令输出不含密钥内容 |
| `ops-jobs ensure --yes` | 已实测 | 4 个 `ops-*` Job 创建与更新；更新 Job 需 `Content-Type: application/xml; charset=UTF-8` |
| `roles ensure --release-user … --approver-user … --yes` | 已实测 | 幂等返回 `ROLES_OK`；角色成员与全局变量 `RELEASE_ENGINEERS` / `RELEASE_APPROVERS` 同时写入；快照里的角色成员（`sids`）是纯用户名；`doctor` 报「审批人名单与角色成员一致」；`NOT_ROLE_STRATEGY` 分支未验证 |
| `globals ensure … --set NAME=VALUE --yes` | 已实测 | 写入 `MINIPROGRAM_CI_HOME` 后快照能读到（2.541 必须用 `getEnvVars()`，见 jenkins-admin-api）；2026-12-24 写入自审白名单 `ALLOW_SELF_APPROVE_PROJECTS`（别的项目 → 本项目 → 清空）三种取值都即时生效，见 `pilot.sh` 的 N1b、N1c |
| `framework install --version --yes` | 已实测 | 触发 `ops-framework-install` 成功，`/opt/ci/deploy-framework/<版本>/` 出现 VERSION/scripts/pipelines；需先 `ops-jobs ensure` |
| `inventory put --project --env --file --yes` | 已实测 | 触发 `ops-inventory-put` 写入 `inventory/<项目>/<环境>.json`；中文经 UTF-8 表单编码 |
| `jobs apply --manifest --yes` | 已实测 | 普通组件生成并创建 `demo-site-build/deploy/rollback`，小程序组件只建 `demo-miniapp-shop-build/upload`（upload Job 的 Pipeline 是 `pipelines/upload.Jenkinsfile`，build Job 的 Copy Artifact 授权给 upload）；build 指向 `<projectSvnUrl><defaultBranch>`，其余指向 manifest 的 `pipelineSvnUrl` |
| `approvals list` / `approvals approve --yes` | 已实测 | deploy Pipeline 首次运行后待批准里有 `groovy.json.JsonOutput toJson`，默认只放行框架用到的签名；upload Pipeline 在全新 Jenkins 上没有出现新的待批准签名 |
| `export snapshot` / `export diff` | 已实测 | 快照含 Job、节点、插件、凭据 ID、角色成员、全局变量、框架版本、清单、门槛证据；diff 可报 Job/清单变化 |
| `nodes secret --name --write-file` | 已实测（取值） | 通过 Groovy `getJnlpMac()` 取到 64 位 secret（`up.sh` 同样改用此方式）；4.4.0 起只写进 `--write-file` 的文件、不打印，写文件这一步只有假 curl 的单测 |
| `nodes register/remove`（EXCLUSIVE 默认值 4.3.1 起只有假 curl 的单测）、`users ensure`、`tokens create`、`backup setup\|run\|status`、`safe-restart`、`plugins ensure` | 待验证 | `plugins ensure` 的安装逻辑由试验台 `lib.sh` 的 `plugins_ensure` 以同样步骤实测过；`nodes`、`users`、`tokens` 的 Groovy 由试验台 `up.sh` 以同样调用实测过（不是经 `jenkins-admin.sh`）；`backup` Job 与 `safeRestart` 未实际执行 |

2026.12.1 时期在试验台上发现并已随框架 2026.12.2 修掉的问题：`globals ensure` 调 `getEnv()` 报 `java.util.ArrayList.put()`（从未在 2.541 上跑通，快照同样读不到全局变量）；机密文件凭据用 REST multipart 返回 200/302 但不创建。
