# Jenkins 管理端点与核实结果（2026-12-22，Jenkins 2.541.3 试验台）

> 何时读：改 `jenkins-admin.sh` / `job-config.mjs` 前核对端点；这份表只记录已实测或明确依赖 Groovy 的地方，未测的标「待验证」。

| 操作 | 端点 / 方式 | 核实结果与注意 |
|---|---|---|
| 管理员认证 | HTTP Basic `API Token`（`-K -` 配置从 stdin 传入） | API Token 免 CSRF crumb；`/whoAmI/api/json` 返回 `name` |
| 匿名 POST（启用安全前） | 需 `GET /crumbIssuer/api/json` 的 crumb + cookie | 无 crumb 返回 403；创建用户/切 RBAC 前使用 |
| 插件列表 | `GET /pluginManager/api/json?depth=1` | 字段是 **`shortName`**（不是 `shortname`）；`active`、`enabled` |
| 更新站数据 | `GET /updateCenter/byId/default/api/json?tree=availables[name,version,dependencies]` | 字段是 `availables`（不是 `plugins`）；`dependencies` 是对象 map `{name: version}`；启动后约 25 秒异步加载；curl 查询带 `[]` 要 `-g` |
| 安装插件 | `POST /pluginManager/install`，body `plugin.<id>=<version>`（可多个） | 返回 302；状态看 `GET /updateCenter/api/json?depth=1` 的 `jobs[]`（`InstallationJob`，`status.success`，`Pending` 时 `success` 也是 false，只有 Failed 或 `error` 才算失败）；`restartRequiredForCompletion` 为 true 时需重启生效 |
| 重启 | `POST /safeRestart` | 试验台未实际验证（`safe-restart` 失败时回退手动在页面重启；标「待验证」） |
| 更新站刷新检查 | `POST /updateCenter/byId/default/checkUpdatesServer` / `updateNow` | 带 crumb 也 404；不要依赖，直接读已加载的 availables |
| CLI jar | `/var/jenkins_home/war/WEB-INF/lib/cli-2.541.3.jar` | 不存在 `jenkins-cli.jar`；不要把 CLI 路径写死，管理操作优先 REST/Groovy |
| 脚本批准 | 无 REST API（`/scriptApproval/api/json` 404）；页面 `/scriptApproval/` 存在 | 用 `/scriptText`：`ScriptApproval.get().getPendingSignatures().collect{it.signature}`，`approveSignature(s)` / `denySignature(s)` |
| 系统配置读取 | `GET /config.xml` 返回的是视图（AllView）配置，不是系统配置 | 系统配置用 Groovy `Jenkins.instance.getConfigFile().asString()`（大文件慎用）；备份用 `ops-backup` 打包 `JENKINS_HOME` |
| 凭据列表 | `GET /credentials/store/system/domain/_/api/json?tree=credentials[id,description]` | 需要 `-g`；只返回 ID/描述，不含密码 |
| 创建用户名密码凭据 | `POST /credentials/store/system/domain/_/createCredentials`，XML `<com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl>`，Content-Type `application/xml; charset=UTF-8` | 200/302 成功；替换需先 `POST /credentials/store/system/domain/_/credential/<id>/doDelete` 再创建 |
| 创建机密文件凭据 | 同上端点，XML `<org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl>`（`<fileName>` + `<secretBytes>` 放文件内容的 base64），Content-Type `application/xml; charset=UTF-8` | **REST multipart（`-F json=… -F file=@…`）返回 200/302 但不会创建**（实测）；XML 方式实测可用，写进去的内容与原文件 sha256 一致；替换同样先 `doDelete` 再创建 |
| 创建用户 | `/scriptText` Groovy：`HudsonPrivateSecurityRealm.Details.fromPlainPassword(...)` | 试验台 01-users.groovy 实测；`User.getOrCreateByIdOrFullName` |
| 生成 API Token | `/scriptText` Groovy：`ApiTokenProperty.tokenStore.generateNewToken('skill')` | 2.541 返回对象字段是 **`plainValue`**（不是 `token`）；不要打印/记录 |
| 角色（role-strategy） | `/scriptText` Groovy：`RoleBasedAuthorizationStrategy.getRoleMap(RoleType.Global/Project)` 上 `addRole`/`assignRole` | 2.541 的 `RoleBasedAuthorizationStrategy.addRole/assignRole` 是 private；`Role(String,String,Set<Permission>)` 构造器是包可见，需 `getDeclaredConstructor` + `setAccessible(true)`；`Permission` 在 `hudson.security.Permission`；`PermissionEntry.group("authenticated")`（没有 `.authenticated()`）；`getSidsForRole(<角色名>)` 返回纯用户名（没有 `USER:` 前缀），快照用它比对角色成员与名单 |
| 全局环境变量 | `/scriptText` Groovy：`Jenkins.get().getGlobalNodeProperties().get(hudson.slaves.EnvironmentVariablesNodeProperty.class)` | 类在 `hudson.slaves`；**`getEnv()` 在 2.541 返回的是 `List<EnvironmentContributor>`，不是变量表**，读写字典必须用 `getEnvVars()`（`put` 后即生效）；属性不存在时才 `add(new EnvironmentVariablesNodeProperty())`。实测 `globals ensure --set` 写入后快照能读到 |
| 建节点 | `/scriptText` Groovy：`new DumbSlave(name, desc, remoteFS, "1", Node.Mode.EXCLUSIVE, label, new JNLPLauncher(true), new RetentionStrategy.Always())` + `addNode`（模式默认 EXCLUSIVE，`--allow-shared` 时为 NORMAL） | Jenkins 2.541 的 `POST /computer/doCreateItem` 对非表单提交返回 400「This page expects a form submission」；Groovy 建节点实测可用 |
| 节点 secret | `/scriptText` Groovy：`Jenkins.get().getComputer(name).getJnlpMac()` | 节点页面改版后 `-secret <hex>` 不一定好抓；Groovy 稳定 |
| 创建 Job（含参数） | `POST /createItem?name=<job>`，body 为 config.xml，`Content-Type: application/xml; charset=UTF-8` | 实测可用；XML 必须带 charset，否则中文 UTF-8 会被按 ISO-8859-1 解析报 `invalid XML character (0x8f)` |
| 更新 Job | `POST /job/<job>/config.xml`，body 同 config.xml，`Content-Type: application/xml; charset=UTF-8` | 实测可用（不带 charset 会 500） |
| 读取 Job | `GET /job/<job>/api/json` / `GET /job/<job>/config.xml` | 200/404 判断存在 |
| 触发带参构建 | `POST /job/<job>/buildWithParameters`（`--data-urlencode` 表单） | 返回 201/302，`Location` 指向 `/queue/item/<id>/`；随后轮询 `/queue/item/<id>/api/json?tree=executable[number],cancelled`（带 `-g`）与 `/job/<job>/<build>/api/json?tree=building,result,url` |
| 删除 Job | `POST /job/<job>/doDelete` | 需 `--confirm-name` 二次确认；实测见 `nodes/jobs` 逻辑（本试验台未删） |
| 运维 Job 脚本约束 | Pipeline 沙箱（CpsFlowDefinition sandbox=true） | 禁用 `String.decodeBase64`（`RejectedAccessException`）；`ops-inventory-put` 改为单行 JSON 参数 `INVENTORY_CONTENT`；`readJSON`、`writeFile`、`fileExists`、`readFile`、`sh` 可用；涉及新方法时在 `approvals list` 里看是否待批准 |
| 配置快照 | `/scriptText` 执行 `assets/groovy/snapshot.groovy`（只读） | 输出 `BEGIN_SNAPSHOT_JSON ... END_SNAPSHOT_JSON`；含 Job/参数/SCM/节点/插件/凭据 ID/角色成员（`sids`）/全局变量（`getEnvVars()`）/`FRAMEWORK_ROOT`/已装版本/清单/门槛证据，不含凭据值 |

## 框架 Job 的参数（由 job-config.mjs 从 Jenkinsfile 解析预置）

- build：`BRANCH`、`REVISION`、`BUILD_ENV`、`REMARK`（`BRANCH` 默认值取 manifest 的 `defaultBranch`）。
- deploy：`PROJECT`、`COMPONENT`、`ENV`、`BUILD_NUMBER`、`TARGETS`、`REMARK`、`SKIP_TEST_GATE`。
- rollback：`PROJECT`、`COMPONENT`、`ENV`、`BUILD_NUMBER`、`REASON`。
- upload（仅 `appType=miniapp-wechat`）：`PROJECT`、`COMPONENT`、`ENV`、`BUILD_NUMBER`、`REMARK`；该组件没有 deploy/rollback Job。
- 审批阶段的 `input(parameters:[...])`（`SKIP_REASON`/`APPROVAL_REASON`）不是 Job 参数，解析时已排除。
- SCM 路径：build Job = `<projectSvnUrl><defaultBranch>` + `buildJenkinsfile`；deploy/rollback/upload = manifest 的 `pipelineSvnUrl`（缺省 `<frameworkSvnUrl>/trunk`）+ `pipelines/<deploy|rollback|upload>.Jenkinsfile`。试验台教训：指向框架仓库根会报 `E160013: File not found ... '/pipelines/deploy.Jenkinsfile'`（框架仓库是 `trunk + tags` 布局）。
- Copy Artifact 授权：build Job 的授权对象按组件类型生成（普通组件给 deploy，小程序给 upload）。
- 表单提交（`buildWithParameters` 等）：中文参数值经 node 按 UTF-8 百分号编码后以 `--data` 发出。Git Bash 把命令行参数交给 `curl.exe` 时会转成本地代码页，直接用 `--data-urlencode "K=中文"` 发出去的是 GBK 字节，Jenkins 按 UTF-8 解码后变成乱码（实测备注全是 U+FFFD）；Groovy 脚本同理走 `script@<UTF-8 文件>`。
- `BRANCH` 默认值：Pipeline 的 `parameters` 声明在 Job 运行后覆盖预填值，所以默认分支必须在接入时由 `tool-deploy-standard` 写进 Jenkinsfile；`jobs apply` 只负责预置。
- `REMARK`：框架 2026.12.2 起构建模板用 `${RELEASE_REMARK:-}` 读取，留空不再失败（2026.12.1 会报 `RELEASE_REMARK: parameter not set`）。
