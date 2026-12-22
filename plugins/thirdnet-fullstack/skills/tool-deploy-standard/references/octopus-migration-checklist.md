# Octopus 迁移盘点表（模板）

用途：去掉 Octopus 前，逐一盘点其项目、环境、目标、变量、步骤与网络方向，映射到「Jenkins 构建/部署/回滚」新流程。**本表只记录变量名称与存放位置，不抄密钥值。**

填写说明：

- **不抄密钥值**：变量列只写变量名/作用域/目标机配置文件中的键名；真实值由运维直接从当前服务器配置迁移到目标机 `config/`，并保持权限 600。
- **网络方向**：标明 Jenkins→目标是否可达、目标→Jenkins 是否可达；选择场景：`agent`（目标机 inbound agent，首选）/ `中转 agent`（网络区中转机）/ `SSH/WinRM 推送` / `pull-deploy 降级` / `离线拷贝`。
- **目标形态**：`linux-docker` / `linux-static` / `linux-systemd` / `windows-iis` / `windows-service`。
- **迁移状态**：`未开始` / `盘点完成` / `模板接入` / `测试发布通过` / `正式发布通过` / `回滚演练通过` / `已下线 Octopus`。

## 1. 项目与环境

| Octopus 项目 | 项目（新命名） | 组件 | 目标形态 | 环境（test/prod） | 目标机/角色 | 网络方向（Jenkins→目标 / 目标→Jenkins） | 部署场景 | 变量（仅名称与存放位置） | 部署步骤摘要 | 保留策略 | 负责人 | 状态 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  | test |  |  |  |  |  |  |  |  |
|  |  |  |  | prod |  |  |  |  |  |  |  |  |

## 2. 逐项目迁移核对

- Octopus Project：
- Octopus 环境与生命周期 / 审批：→ 对应 Jenkins `ENV` + `input` 审批（四眼）
- Octopus 变量作用域清单（只列名称）：→ 目标机 `config/app.env` / Windows 服务/IIS 配置
- Octopus 部署目标（服务器、角色）：→ `inventory/<project>/<env>.json` 与 Agent 标签 `agent=deploy && target=<name>`
- Octopus 部署步骤/脚本：→ 框架适配器（`linux-docker`/`linux-static`/`linux-systemd`/`windows-iis`/`windows-service`）；项目特有逻辑改走受控 hooks 评审
- 制品与版本：→ 构建 Job 归档（`<component>-<build>`、`deploy-<build>`、`release-<build>.json`）；同构建号晋升
- 回滚方式：→ Jenkins rollback Job / 本地 `rollback-local`
- Octopus 历史记录是否需保留：→ 备份归档位置：

## 3. 现场确认项（迁移前）

- [ ] Jenkins 版本可运行 WebSocket inbound agent（≥ 2.217）；插件齐全（Pipeline、Subversion、Credentials Binding、Copy Artifact、Lockable Resources、Pipeline Utility Steps、RBAC）。
- [ ] Copy Artifact 1.44+ 默认校验权限：构建 Job 已授权部署 Job（小程序是上传 Job）复制制品，或触发人对构建 Job 有读权限。
- [ ] 脚本批准：Pipeline 取触发人用的 `currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')` 与序列化目标清单用的 `groovy.json.JsonOutput.toJson` 已由管理员放行（保存 Pipeline 的账号不是管理员时才需要）。
- [ ] 审批人名单：Jenkins 全局变量 `RELEASE_APPROVERS`（prod 部署审批人）与 `RELEASE_ENGINEERS`（发布工程师）已配置且与角色成员一致——`input` 只认用户名与安全域里的组，不认角色策略里的角色；两份名单都没有时 prod 部署与回滚会直接失败。
- [ ] 微信小程序项目（如有）：项目负责人已在小程序后台生成代码上传密钥并交给管理员录成机密文件凭据 `miniapp-upload-<project>-<component>`；上传节点装了 `miniprogram-ci`，出口 IP 已加入小程序后台白名单。
- [ ] `FRAMEWORK_ROOT` 下已有各项目 `frameworkVersion` 对应的框架版本目录、`inventory/<project>/<env>.json`，以及测试门槛证据目录 `state/test-gate/`（随框架目录一起备份）。
- [ ] 每个网络分区的场景与出站地址/端口/代理/证书已确认。
- [ ] 目标机目标架构（amd64/arm64）、基础镜像/Registry 可用性已确认。
- [ ] 目标机配置已从旧服务器/Octopus 变量迁移并核对（名称与值，值不在本表记录），权限 600。
- [ ] 旧环境备份、数据库备份完成；旧目录/旧容器保留用于回退。
- [ ] 试点项目完成：构建 → 测试发布 → 审批 → 正式发布 → Jenkins 回滚 → `rollback-local` 演练 → Agent 离线/降级演练。
- [ ] 全部项目迁移并稳定运行一个观察周期后，备份 Octopus 配置与历史、停用并取消订阅。
