---
name: tool-mcp
description: >
  为 thirdnet 工程装配 Postgres MCP（让 Claude Code 直查项目数据库）：在用户打开项目的那层写 .mcp.json，连接串取自 appsettings*.json、用户确认暴露哪个库，挂载 @bytebase/dbhub。
  当用户提到「postgres mcp」「安装 mcp」「配置 .mcp.json」「让 Claude 直查数据库」「dbhub」「数据库 MCP」时必须用。
  建项时由 flow-scaffold 默认装配，也可事后补装或改用无密 ${ENV} 占位版；只管 Admin 工程，不在插件仓挂 MCP。
license: MIT
metadata:
  version: "0.1.4"
  author: thirdnet
---

# ThirdNet Postgres MCP 装配

本技能给 thirdnet 工程挂上 **Postgres 的 MCP 服务**——让 Claude Code 在该工程会话里直接查询项目的 PostgreSQL 数据库（列表、表结构、抽样数据、排查数据问题），而不必让你手敲 SQL 或来回贴查询结果。

它只做一件事：在项目根（用户打开 IDE 的那一层目录）写一份**项目级 `.mcp.json`**，并确保后续的批准、连接、撤销都顺畅。

> **范围**：本技能面向 **Admin 工程**（`dotnet new thirdnet-admin` 产物）。Service 微服务工程暂不在默认流程内（见「范围与边界」）。本技能**不在插件仓自身挂 MCP**——它产出的是「下游 thirdnet 工程开箱即带 Postgres MCP 配置」的能力。

## 什么时候用

- 创建 Admin 项目时（由 `flow-scaffold` 的建项步骤默认调用，见其 [project-creation](../flow-scaffold/references/project-creation.md)）。
- 用户事后说「帮我把这个工程接上 postgres 的 mcp」「让 claude 能直查我的数据库」「装一下数据库 mcp」等。
- 已装过但想换库（框架库 ↔ 业务库）、换连接串、或换成无密占位版。

## 前置依赖：Node.js / npx

Postgres MCP（`@bytebase/dbhub`）通过 `npx` 运行，**要求本机已装 Node.js**（带 `npx`）。

- 验证：`npx -v`。能打印版本号即可。
- 后端同学机器上未必有 Node——这是最常见的「装了但连不上」原因。若无，先装 Node LTS（`winget install OpenJS.NodeJS.LTS` 或官网下载），再继续。

## 工作流（默认：读后端配置 → 用户确认 → 写 .mcp.json）

按下列顺序执行。核心思路是 **DSN 单一数据源在后端 `appsettings*.json`**——`.mcp.json` 只是它的派生产物，避免在两处维护连接串。

### 第 1 步：定位并读取后端连接串

Admin 的 API 宿主配置在：

```
backend/{ProjectName}.Admin/Admin/{ProjectName}.Admin.APIService/appsettings.json            # 模板/占位值（提交）
backend/{ProjectName}.Admin/Admin/{ProjectName}.Admin.APIService/appsettings.Development.json # 开发真实值（不入库，优先；Admin 模板 0.0.68 起随包下发）
```

读取顺序：**先 `appsettings.Development.json`（真实值优先），回退 `appsettings.json`**。抽出所有看起来是 PostgreSQL 连接串的顶层键——Admin 双库模型下通常是这两个：

| 键 | 指向 | 库内容 |
|----|------|--------|
| `DefaultConnectionString` | 框架库 `ThirdNetDbContext`（public schema） | 框架自身的表：应用信息与应用授权（`t_applicationinfo` / `t_applicationauthority` / 框架应用角色 `t_rolesinfo`、`t_roles_authority`）、IP 黑白名单（`t_ipblacklist` / `t_ipwhitelist`）、访问日志及其历史（`t_visitlog` / `t_visitloghistory`）、权限目录（`t_permission_catalog`，只读「权限查看」页的数据）、scope 目录（`t_scope_catalog`，各服务声明的 scope；框架库 WebAPI 0.0.41 起）、功能表（`t_actionlist`）、后台任务日志（`t_background_job_log`） |
| `ConnectionString` | 业务库 `AdminDbContext`（admin schema） | `t_sys_*` 系统表（用户 / 角色 / 菜单 / 部门 / 字典 / 系统配置 / 操作日志 / 用户角色 / 角色菜单）、API 管理（`t_sys_api_service` / `t_sys_api_key`）、应用接入（App、App 用户、门户、公告、埋点与统计），以及你自己的业务实体表 |

> 默认开发配置（`appsettings.Development.json`）里两个连接串指向**同一个数据库**，区别只在 schema（public / admin）。「框架库 / 业务库」说的是两组表，不一定是两个物理库——要只暴露其中一组，生产上把它们拆成两个库，或给 MCP 单独建受限账号（见「包选择」末尾的安全建议）。
>
> 注意别记反：**用户、角色、菜单、部门、字典、配置、操作日志这些 `t_sys_*` 系统表在业务库（`ConnectionString`）**，不在框架库。

> 识别规则：键名以 `ConnectionString` 或 `Connection` 结尾、且值含 `Host=`/`host=`/`postgresql://` 视为候选。只命中一个就只列一个。

**占位值识别**：`appsettings.json` 里这两个键是中文说明串（如 `"框架配置库连接字符串（Host=localhost;...）"`）——所以先读的 `appsettings.Development.json` 才是拿连接串的地方。Admin 模板 0.0.68 起随包下发这份开发配置，指向根目录 `docker-compose.yml` 起的本地容器库（PostgreSQL 16，端口 15432），不需要用户先填；读到它时提示一句「这是本地容器库的连接串」。若两个文件里读到的都是说明性文字而非可用连接串（项目用了更早的模板，或开发配置被改坏），**提示用户**：「这看起来是模板占位值，建议先在 `appsettings.Development.json` 填真实连接串再装 MCP」——并可让用户选择照样写入待后改，或中止先去填配置。

### 第 2 步：用户确认暴露哪个库（AskUserQuestion）

用 `AskUserQuestion` 让用户选要暴露给 Claude 的那个连接（这是关键——Admin 有两个库，用途不同，不能替用户决定）：

- 选项含：**框架库**（`DefaultConnectionString`——排查应用授权、IP 黑白名单、访问日志时用）、**业务库**（`ConnectionString`——含 `t_sys_*` 系统表与业务表，排查用户 / 角色 / 菜单 / 字典 / 配置 / 操作日志或看业务数据时用，通常最常用）、**无密占位版**（见下降级路径，不想此刻暴露真实串时选）、**手动填一个**（读不到可用值时）。
- 每个选项的 description 注明它指向哪个库 / 是否含真实账密。

### 第 3 步：写 `.mcp.json` + 加 `.gitignore`

写到**用户打开 IDE / 启动 Claude Code 的那一层目录**——项目级 `.mcp.json` 只在它所在的目录被当作工程根打开时才会加载。用入口技能 `thirdnet-fullstack` 建的全栈项目在最外层 `{项目根}/.mcp.json`（与 `README.md` 同级；后端解决方案在它下面的 `backend/{ProjectName}.Admin/`，把文件放那里不会生效）；只做后端、直接打开解决方案根时才是 `backend/{ProjectName}.Admin/.mcp.json`。拿不准就问用户平时在哪一层打开项目。范式见 [assets/mcp.json.template](assets/mcp.json.template)，把 `--dsn` 后的占位替换成第 2 步选中的真实连接串。

```json
{
  "mcpServers": {
    "postgres": {
      "command": "npx",
      "args": ["-y", "@bytebase/dbhub", "--dsn", "<第2步选中的连接串>"],
      "env": {}
    }
  }
}
```

**连接串格式**：`appsettings` 里是 libpq 关键字形式（`Host=h;Port=5432;Username=u;Password=pw;Database=d`）。dbhub 的 `--dsn` 接受这种关键字串，也接受 URL 形式。**优先原样透传**；若 dbhub 报解析失败，按下式转成 URL 再传：`postgresql://u:pw@h:5432/d`。

**务必 gitignore**：默认写入的 `.mcp.json` 含真实账密，与 `appsettings.Development.json` 同属敏感文件。在**版本库根**的 `.gitignore` 追加（全栈布局下就是 `{项目根}/.gitignore`，与 `.mcp.json` 同层；模板不带这一层的 `.gitignore`，没有就建一份）：

```gitignore
# Claude Code MCP 配置（默认含真实数据库账密，不提交）
.mcp.json
```

若工程使用 SVN：改用 `svn propset svn:ignore .mcp.json .`（在 `.mcp.json` 所在目录执行），使含数据库凭据的 `.mcp.json` 不被 svn add/commit 入库；git 工程才用 `.gitignore`。

> 为什么这样：thirdnet 既有约定就是「真实账密只放 gitignored 的 `appsettings.Development.json`、`appsettings.json` 只放说明性占位」。把 `.mcp.json` 纳入同一约定，避免把数据库密码提交进仓库。

### 第 4 步：提示首次批准（关键的「为什么不会自动生效」）

写完 `.mcp.json` 后告诉用户：

> 现在在该工程目录启动 `claude`，**首次会弹「是否批准此项目的 MCP 服务器」**——批准后 `/mcp` 面板里 `postgres` 才会变成 `✔ Connected`。在批准之前它是 `⏸ Pending approval`，不会静默启用。

这个批准门是 Claude Code 的安全设计：项目级 `.mcp.json` 即使提交到仓库，每个克隆者首次交互式会话都要自行批准，且受 workspace trust 约束（全新克隆需先信任文件夹）。所以「自动安装」=「自动写好配置文件」，**批准权始终在用户手里**——正好满足「默认自动装、用户后续可装/可拒」。

## 降级路径：无密 `${ENV}` 占位版

当用户不想此刻暴露真实连接串、或读不到可用值时，改写无密占位版（范式见 [assets/mcp.env-placeholder.template](assets/mcp.env-placeholder.template)）：

```json
{
  "mcpServers": {
    "postgres": {
      "command": "npx",
      "args": ["-y", "@bytebase/dbhub", "--dsn", "${THIRDNET_PG_DSN}"]
    }
  }
}
```

Claude Code 支持 `${VAR}` / `${VAR:-默认值}` 展开（作用于 `command`/`args`/`env`/`url`/`headers`）。此版本**不含密钥、可安全提交**；用户自行设环境变量后生效：

- Windows（持久）：`setx THIRDNET_PG_DSN "postgresql://devuser:devpass@localhost:5432/myapp_dev"`（设完**重开终端**）。
- 或放一个 gitignored 的 `.env`，启动 Claude Code 前加载。

未设变量时，dbhub 拿到空 DSN 会连接失败——这是预期的「用户后填」状态，不是 bug。

> 选哪种？默认走「读配置 + 真实串 + gitignore」（开箱即用、与 appsettings 单一数据源）；想要**团队共享同一份可提交配置**时才用无密占位版（每个开发者各自设环境变量）。

## CLI 等价命令（不写文件也能管）

```bash
# 直接加（与写 .mcp.json 等价，--scope project 写入当前工作目录的 .mcp.json——先 cd 到要放的那一层）
claude mcp add postgres --scope project -- npx -y @bytebase/dbhub --dsn "<连接串>"

# 用 JSON 串加（连接串含特殊字符时更稳）
claude mcp add-json postgres '{"command":"npx","args":["-y","@bytebase/dbhub","--dsn","<连接串>"]}' --scope project

claude mcp list                       # 查所有 server + 健康状态（✔/!/✘/⏸）
claude mcp get postgres               # 查单个详情
claude mcp remove postgres            # 移除
claude mcp reset-project-choices      # 清空本工程的批准/拒绝记录，重新弹批准
```

会话内也可用 `/mcp` 面板交互式开关/重认证。

## 包选择：dbhub（默认）vs server-postgres（已废弃）

- **默认用 `@bytebase/dbhub`**：Claude Code 文档当前推荐的 Postgres MCP，活跃维护，`--dsn` 取连接串，支持只读模式。
- `@modelcontextprotocol/server-postgres`（用户偶尔点名的「server-postgres」）**已被 npm 标记废弃**（末版 0.6.2 / 2024-12）。仅作兼容提及——若用户明确坚持要用，把 args 换成 `["-y","@modelcontextprotocol/server-postgres","<URL 形式连接串>"]`（注意：该包只接受 `postgresql://` URL，且默认把每条查询包在只读事务里）。

> 安全建议：无论哪个包，给 MCP 用的数据库账号最好是**只读角色**（`GRANT SELECT`），避免 Claude 误写。

## 失败排查

| 现象 | 多半原因 | 处理 |
|------|---------|------|
| `⏸ Pending approval` | 首次未批准 | 在工程目录起交互式 `claude`，批准提示；或 `claude mcp reset-project-choices` 重弹 |
| `✘ Failed to connect` | DSN 错/未填 | 核对 `appsettings.Development.json` 值；无密版检查 `THIRDNET_PG_DSN` 是否已设并重开终端 |
| `✘ Failed to connect` | 本机无 Node/npx | `npx -v` 验证；装 Node LTS |
| 首次很慢 | dbhub 首次下载 | 正常，等一会儿；后续走 npx 缓存 |
| DSN 解析失败 | 关键字串不被接受 | 转成 `postgresql://u:pw@host:port/db` URL 形式再传 |
| 克隆后服务器不启用 | workspace 未信任 | 先在 Claude Code 里信任该文件夹，再批准 |

## 范围与边界

- **只管 Admin 工程**。Service 微服务工程（`dotnet new thirdnet-service`）如需装配，读 `ServiceDbContext` 对应连接串即可，但当前不在默认脚手架流程内——用户显式要求时再按本流程手动跑。
- **不在插件仓自身挂 MCP**。本技能产出的是「让下游 thirdnet 工程开箱即带 Postgres MCP 配置」的能力，不修改 thirdnet-dev 插件仓的 MCP。
- 不替代 `flow-review`——挂 MCP 是工具装配，不是功能性代码变更，不触发 Stop 收尾审查门。

## 深入参考

三种 scope 对照、信任/批准门与 workspace trust 细则、`claude mcp` 全量命令、dbhub vs 废弃 server-postgres 详细对照、Windows 环境变量设置、只读角色建议、双库抉择与占位值识别、`claude -p`/Agent SDK 无提示加载与 `disabledMcpjsonServers` 排除法——见 [mcp-deep-dive](references/mcp-deep-dive.md)。
