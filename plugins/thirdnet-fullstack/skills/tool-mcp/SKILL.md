---
name: tool-mcp
description: >
  为 thirdnet 工程装配 Postgres MCP（让 AI 助手直查项目数据库）：按宿主写项目级 MCP 配置（Claude Code 的 .mcp.json、ZCode 的 .zcode/config.json），
  连接串取自 appsettings*.json、由用户确认暴露哪个库，挂载 @bytebase/dbhub。当用户提到「postgres mcp」「安装 mcp」「配置数据库 MCP」「dbhub」时必须用。
  建项时由 flow-scaffold 默认装配，也可事后补装；只管 Admin 工程，不在插件仓挂 MCP。
license: MIT
metadata:
  version: "0.3.0"
  author: thirdnet
---

# ThirdNet Postgres MCP 装配

本技能给 thirdnet 工程挂上 **Postgres 的 MCP 服务**——让 AI 助手在该工程会话里直接查询项目的 PostgreSQL 数据库（列表、表结构、抽样数据、排查数据问题），不必让你手敲 SQL 或来回贴查询结果。

它只做一件事：在项目根（用户打开工程的那层目录）写一份**项目级 MCP 配置**，连接串以后端 `appsettings*.json` 为唯一来源，并确保它不入库。

> **范围**：面向 **Admin 工程**（`dotnet new thirdnet-admin` 产物）。Service 微服务工程由用户显式要求时再按本流程手动跑（读 `ServiceDbContext` 对应的连接串）；**不在插件仓自身挂 MCP**。

## 什么时候用

- 创建 Admin 项目时（由 `flow-scaffold` 的建项步骤默认调用，见其 [project-creation](../flow-scaffold/references/project-creation.md)）。
- 用户事后说「帮我把这个工程接上 postgres 的 mcp」「让 AI 能直查我的数据库」「装一下数据库 mcp」等。
- 已装过但想换库（框架库 ↔ 业务库）、换连接串，或改成无密版。

## 前置依赖：Node.js / npx

`@bytebase/dbhub` 通过 `npx` 运行，dbhub 官方说明要求 **Node.js 22.5 以上**（带 `npx`；验证：`npx -v`）。后端同学机器上未必有 Node——这是最常见的「装了但连不上」原因；没有就先装 Node LTS。

## 工作流（读后端配置 → 用户确认 → 按宿主写配置）

### 第 1 步：定位并读取后端连接串

Admin 的 API 宿主配置在 `backend/{ProjectName}.Admin/Admin/{ProjectName}.Admin.APIService/` 下：`appsettings.json` 是模板占位值（提交），`appsettings.Development.json` 是开发真实值（不入库，Admin 模板 0.0.68 起随包下发）。**先读 `appsettings.Development.json`，回退 `appsettings.json`**，抽出看起来是 PostgreSQL 连接串的顶层键——Admin 双库模型下通常是这两个：

| 键 | 指向 | 库内容 |
|----|------|--------|
| `DefaultConnectionString` | 框架库 `ThirdNetDbContext`（public schema） | 框架自身的表：应用信息与授权、IP 黑白名单、访问日志、权限与 scope 目录、后台任务日志 |
| `ConnectionString` | 业务库 `AdminDbContext`（admin schema） | `t_sys_*` 系统表（用户 / 角色 / 菜单 / 部门 / 字典 / 配置 / 操作日志）、API 管理、应用接入，以及你自己的业务实体表 |

默认开发配置里两个连接串指向**同一个数据库**，区别只在 schema；要只暴露其中一组，生产上拆成两个库，或给 MCP 单独建受限账号（见「只读与无密版」）。识别规则：键名以 `ConnectionString` 或 `Connection` 结尾、值含 `Host=` / `postgresql://`，只命中一个就只列一个。

**占位值识别**：`appsettings.json` 里这两个键是中文说明串，所以真实值要从 `appsettings.Development.json` 取；读到的是本地容器库的连接串时提示一句。两个文件里读到的都是说明性文字时**提示用户**先去填真实连接串，也可由用户选择手动填一个可用的。

### 第 2 步：用户确认暴露哪个库（AskUserQuestion）

Admin 有两个库、用途不同，不能替用户决定。用 `AskUserQuestion` 让用户选：**框架库**（排查应用授权、IP 黑白名单、访问日志时用）、**业务库**（`t_sys_*` 与业务表，通常最常用）、**无密版**（此刻不想暴露真实串）、**手动填一个**（读不到可用值）。每个选项的 description 注明指向哪个库、是否含真实账密。

### 第 3 步：按宿主写 MCP 配置

| 宿主 | 配置文件 | 怎么生效 |
|---|---|---|
| Claude Code | 项目根 `.mcp.json` | 下次启动时弹「是否批准此项目的 MCP 服务器」，批准后连上 |
| ZCode | 项目根 `.zcode/config.json` 的 `mcp.servers` | 下次启动会话自动连接，没有首次批准这一步 |

用户说明了宿主就用它；拿不准就问用户平时用哪个工具打开项目。配置写到**用户打开工程的那一层目录**——全栈项目在最外层 `{项目根}/`（与 `README.md` 同级；放进 `backend/{ProjectName}.Admin/` 不会生效），只做后端、直接打开解决方案根时才是解决方案根。范式见 [assets/mcp.json.template](assets/mcp.json.template) 与 [assets/zcode-config.template](assets/zcode-config.template)，把 `command` 与连接串两个占位换成实际值：

```jsonc
// Claude Code：.mcp.json
{ "mcpServers": { "postgres": { "command": "npx", "args": ["-y", "@bytebase/dbhub", "--dsn", "<第2步选中的连接串>"], "env": {} } } }

// ZCode：.zcode/config.json。Windows 的 command 用 npx.cmd 的绝对路径（`where npx`，反斜杠写成 \\），其它平台用 npx
{ "mcp": { "servers": { "postgres": { "type": "stdio", "command": "<Windows 填 npx.cmd 的绝对路径，其它平台填 npx>", "args": ["-y", "@bytebase/dbhub", "--dsn", "<第2步选中的连接串>"], "env": {}, "timeoutMs": 120000 } } } }
```

- **文件已存在**：先读出来，只增改 `postgres` 一项、保留其余服务器与其它键，改完把差异给用户看。
- **文件已被版本库跟踪**：不写真实连接串，停下问用户——改用无密版，或先移出版本库（`git rm --cached` / `svn delete --keep-local`）再加忽略规则（对已跟踪文件不生效）。
- **ZCode 的写法严格**：多一个未知键整台服务器会被丢弃，也不展开 `${…}`。**Windows 上 `command` 不能写裸 `npx`**——宿主直接起进程、不经 shell，报 `spawn npx ENOENT`（真实项目验证复现）。其余按 ZCode 官方文档写，未实测连接。

**连接串格式**：`appsettings` 里是 libpq 关键字形式（`Host=h;Port=5432;Username=u;Password=pw;Database=d`）。dbhub 文档里的 DSN 是 URL 形式，**优先转成 URL**：`postgresql://u:pw@h:5432/d`（密码里的特殊字符要 URL 编码；各键的对应关系见深入参考 §5）。

**务必忽略**：默认写入的配置含真实账密，与 `appsettings.Development.json` 同属敏感文件。模板只带解决方案根的 `.gitignore`，管不到**版本库根**这一层，要有自己的忽略规则：

- git：版本库根 `.gitignore` 追加 `.mcp.json` 与 `.zcode/`（没有就建一份）。
- SVN：`tool-svn-release` 的忽略清单已含 `.mcp.json` 与 `.zcode`，首次提交前用它的 `ignores check` 核对；有缺先 `ignores ensure` 看计划、确认后加 `--yes` 补齐，属性随提交入库。

### 第 4 步：告诉用户怎么生效

写完告诉用户：Claude Code 里重新启动会话并批准 `postgres`；ZCode 里重开会话，在「设置 → MCP」能看到状态。连上后模型用 `execute_sql` / `search_objects` 查库。

## 只读与无密版

- **dbhub 默认可写**：只给 `--dsn` 时 `execute_sql` 也能改数据。日常靠数据库账号兜底——给 MCP 用只读角色（`GRANT SELECT`，SQL 见深入参考 §9）。要服务端只读，按 dbhub 文档用 `--config` 指向设了 `readonly = true` 的 TOML（与 `--dsn` 互斥，连接串得写进 TOML）。
- **无密版**（此刻不想暴露真实串，或读不到可用值）：Claude Code 写 `${THIRDNET_PG_DSN}` 占位（范式 [assets/mcp.env-placeholder.template](assets/mcp.env-placeholder.template)，用户设好环境变量后生效）；ZCode 的配置文件不展开变量，改为去掉 `--dsn`、由 dbhub 自己读环境变量 `DSN`。未设变量时连接失败是预期的「用户后填」状态。

## 失败排查

| 现象 | 多半原因 | 处理 |
|------|---------|------|
| 连不上 | DSN 错 / 未填 | 核对 `appsettings.Development.json` 的值；无密版检查环境变量是否已设并重开终端 |
| 连不上 | 本机无 Node / npx | `npx -v` 验证；装 Node LTS |
| Claude Code 显示 `⏸ Pending approval` | 首次未批准 | 在工程目录起交互式 `claude` 批准；或 `claude mcp reset-project-choices` 重弹 |
| 报 `spawn npx ENOENT`（Windows） | 裸 `npx` 不经 shell 解析不到 `.cmd`（ZCode 已实测；Claude Code 原生 Windows 同理，未实测） | `command` 换成 `npx.cmd` 的绝对路径（`where npx`），范式已按平台分支 |
| 首次很慢 | dbhub 首次下载 | 正常，等一会儿；后续走 npx 缓存 |
| DSN 解析失败 | 连接串格式不对 | 核对是否已转成 URL 形式、特殊字符是否已编码 |

## 范围与边界

- **只管 Admin 工程**；Service 微服务工程由用户显式要求时手动跑本流程。
- **不在插件仓自身挂 MCP**：产出的是让下游工程开箱即带 Postgres MCP 配置的能力。
- 不替代 `flow-review`——挂 MCP 是工具装配，不是功能性代码变更，不触发 Stop 收尾审查门。

## 深入参考

三种 scope 与批准门、`claude mcp` 命令、宿主差异（含 Windows 上 `npx` 的写法）、连接串转换、只读角色、`claude -p` 无提示加载——见 [mcp-deep-dive](references/mcp-deep-dive.md)。
