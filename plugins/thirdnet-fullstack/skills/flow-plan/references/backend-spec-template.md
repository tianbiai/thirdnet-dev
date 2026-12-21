# [项目名称]

> 项目级规格说明。覆盖项目中所有服务的功能、数据模型和接口设计。编写前必须阅读相关技能文档。

---

## 项目概述

**项目名称**：[ProjectName]

**核心目标**：
- [目标1]
- [目标2]

**技术栈**：.NET 10 + PostgreSQL + EF Core + Redis + ThirdNet 框架

---

## 服务 [ServiceName]

> 每个服务作为一个独立的二级章节，可按需复制此模板块。

### 服务职责

- [职责1]
- [职责2]

### 依赖服务

- AdminService — 认证授权（ThirdNet 框架）
- [其他依赖服务]

### 功能模块

| 优先级 | 模块 | 描述 |
|--------|------|------|
| P0 | [模块1] | [描述] |
| P0 | [模块2] | [描述] |
| P1 | [模块3] | [描述] |

### 业务流程

| 流程 | 步骤 |
|------|------|
| [流程1] | [步骤1] → [步骤2] → [步骤3] |
| [流程2] | [步骤1] → [步骤2] |

### API 接口清单

> ⚠️ **API 接口规范请参阅 be-api 技能**（路径规范、HTTP 方法限制、响应格式、Controller 命名规则等）。

| 方法 | 路由 | Controller | 功能 | 优先级 | 认证 |
|------|------|------------|------|--------|------|
| POST | `/api/manager/[module]/[resource]/create` | `[Resource]ManagerController` | 创建资源 | P0 | ✅ |
| POST | `/api/manager/[module]/[resource]/update` | `[Resource]ManagerController` | 更新资源 | P0 | ✅ |
| POST | `/api/manager/[module]/[resource]/delete/{id}` | `[Resource]ManagerController` | 删除资源 | P0 | ✅ |
| GET | `/api/manager/[module]/[resource]/{id}` | `[Resource]ManagerController` | 获取资源 | P0 | ✅ |

### 数据模型

| 表名 | Schema | 说明 | 主键类型 |
|------|--------|------|----------|
| `t_table1` | [schema] | [说明] | `long` |
| `t_table2` | [schema] | [说明] | `long` |

> 字段配置、命名规范、主键要求等请遵循 **be-data** 技能的 Fluent API 配置规范。

---

## 安全与认证

### 认证机制

- **认证方式**：Basic Auth + Bearer Token（JWT）
- **认证服务**：Admin（IAccountValidator）

### 授权策略

使用 ThirdNet 框架自定义授权（`[PermissionAuthorize]`）。

### 菜单定义

菜单是代码定义、启动时自动对账入库（不手插 `t_sys_menu`）。新模块的菜单在 spec 里列清，实现时写进 `Admin/{ProjectName}.Admin.APIService/Data/MenuSync.cs` 的 `BuildDefinitions()`（页面 `Page(...)`、按钮 `Buttons(...)`，写法见 `be-auth`「新增权限保护模块的步骤」）：

| 层级 | 名称 | 父级 | 路由 / 组件 | 权限串 |
|------|------|------|-------------|--------|
| 页面 | [资源管理] | [系统管理（`dir:sys`）] | `[resource]` / `[resource]/index` | （页面自身不设权限串，列表权限由下方「列表」按钮承载） |
| 按钮 | 列表 | [资源管理] | — | `sys:[resource]:list` |
| 按钮 | 查询 | [资源管理] | — | `sys:[resource]:query` |
| 按钮 | 新增 | [资源管理] | — | `sys:[resource]:add` |
| 按钮 | 修改 | [资源管理] | — | `sys:[resource]:edit` |
| 按钮 | 删除 | [资源管理] | — | `sys:[resource]:remove` |

> 页面权限前缀的首段跟所在目录走：挂「系统管理」（`dir:sys`）下是 `sys:[resource]:*`；另起业务目录（如 `dir:biz`）才是 `biz:[resource]:*`——整目录授权会压缩成 `{目录前缀}:*`，首段对不上要靠兜底逻辑补。

### 安全防护

- [X] SQL 注入防护：ORM 参数化查询
- [X] XSS 防护：输入过滤/输出编码
- [X] HTTPS 强制：生产环境强制 HTTPS
- [X] 速率限制：防止暴力攻击

---

## 性能优化

> 规则出处：接口聚合见 `be-api`「核心模式」第 6 条；缓存见 `be-cache`「缓存决策」；统计与原生 SQL 见 `be-data`「统计与复杂查询」；后台任务与批量落库见 `be-job`。

### 接口与查询

- [ ] 首页 / 仪表盘 / 概览类页面各由一个汇聚接口返回，互不依赖的数据并行取
- [ ] 列表的补充字段（姓名 / 部门名 / 字典标签）按当页 id 批量取，无逐行查询
- [ ] 统计 / 聚合在数据库内一次算完：统计类用原生 SQL，未拉取明细后在内存聚合
- [ ] 存在性判断用 `AnyAsync`（不用 `FirstOrDefaultAsync` / `CountAsync`）；先 `Select` 投影再分页

### 缓存决策

按 `be-cache`「缓存决策」逐类填写；落在「必须缓存 / 必须批量」行却没做的，在「理由」列写明原因。

| 数据 | 结论 | 做法 / TTL | 理由 |
|------|------|-----------|------|
| 引用数据（字典 / 配置 / 菜单 / 部门 / 权限…） | 必须缓存 | 内置缓存域 | — |
| 请求内重复读取（当前用户 / 可见部门 / 权限） | 必须请求级缓存 | `OperatorContext` | — |
| 首页 / 仪表盘汇聚结果 | 必须缓存（短 TTL） | [30 秒–5 分钟，key 按数据范围隔离] | |
| [本模块的实体或统计] | [缓存 / 预聚合 / 不缓存] | [做法与 TTL] | [原因] |

### 请求路径之外

HTTP 请求内只做当次请求必须立刻返回的事。下列工作不在请求路径内同步完成，登记到下方「后台任务」表（规则见 `be-job`「请求路径之外」与「非关键写入」）：日志 / 埋点 / 审计等非关键写入（内存缓冲 → 每 30 秒整批落库）；统计指标（定时汇总到统计表，请求只读汇总结果）；超过 1000 行的导入 / 同步、循环调用外部接口、清理 / 归档。

> 模板没有现成的「导出任务」基建（只有文件下载接口 `GET /api/manager/common/download`）；需要异步导出时在「后台任务」表写明方案（任务登记、进度查询、文件落点），并经用户确认后再实现。

### 异步处理

- **异步原则**：All the way down
- **取消令牌**：支持操作取消

### 数据库优化

- [ ] 避免 N+1 查询（优先 `Select` 投影；列表补充字段按当页 id 批量取。模板实体不建导航属性，不用 `Include`）
- [ ] 使用投影（Select）
- [ ] 分页查询（常规 `ToPageListAsync`，深翻页/实时流用 keyset）
- [ ] jsonb/数组列配 GIN 索引
- [ ] 高频过滤列/FK 关联列建索引（含 `dept_id` 等数据权限过滤列）
- [ ] `DateTime` 列映射为 `timestamptz`
- [ ] 应用层写入时间字段使用 `DateTime.UtcNow`（禁止 `DateTime.Now`）
- [ ] 慢查询经 `EXPLAIN (ANALYZE, BUFFERS)` 验证

> 完整最佳实践（索引策略/连接管理/监控诊断/迁移安全/并发锁）见 [be-data → postgres-best-practices.md](../../be-data/references/postgres-best-practices.md)。

### 批量操作

根据数据来源选择合适的批量操作方式：

- **外部数据导入/同步**（>1000 条，数据来自 Excel/API/外部系统）：使用 `be-data` 技能（批量操作小节）
- **数据库内批量处理**（归档/级联清理/状态迁移，数据已在数据库中）：使用 `be-data` 技能的 CTE 批量模式

---

## 后台任务

| 任务 | 描述 | 执行频率 |
|------|------|----------|
| [Task1] | [描述] | [频率] |
| [XxxLogWriterJob] | [非关键写入：请求内只入内存缓冲，每 30 秒 `CopyToServer` 整批落库] | [每 30 秒，缓冲非空即执行] |

**框架**：BackgroundRunner

**注册方式**：在 `Startup.ConfigureServices` 中两行注册——`services.AddSingleton<[TaskName]>()` 加 `services.AddHostedService(sp => sp.GetRequiredService<[TaskName]>())`；需要把接口暴露给 Service 注入的任务（如批量写入器）用三行注册（`AddSingleton` + 接口转发 + `AddHostedService`），见 `be-job`

---

## 测试策略

| 场景 | 测试描述 |
|------|----------|
| [场景1] | [描述] |
| [场景2] | [描述] |

---

## 部署与运维

### 配置管理

- **配置源**：`appsettings.json`（模板，入库）+ `appsettings.Development.json`（本地开发，不入库）+ 服务器 `.env`（生产，不入库）
- **生产注入**：以环境变量覆盖为主——服务器 `deploy/.env` 经 Docker Compose `env_file` 注入，变量名把配置键的 `:` 换成 `__`，优先级 `appsettings.json` < `appsettings.{Environment}.json` < 环境变量；直接替换 JSON 属性值只作兼容方式
- **部署清单**：`deploy/.env.example`（入库，敏感值全是占位符）由 `tool-env-config-extract` 生成，新增配置项时同步刷新
- **详细规范**：参阅 `flow-backend` 技能「配置文件约定」

| 文件 | 提交 Git | 用途 |
|------|---------|------|
| `appsettings.json` | ✅ | 配置模板，使用说明性字符串，定义所有配置节结构 |
| `appsettings.Development.json` | ❌ | 本地开发真实值，覆盖模板中的对应项 |
| `deploy/.env.example` | ✅ | 生产配置清单，带注释，敏感值用占位符 |
| `deploy/.env` | ❌ | 服务器生产真实值，权限 600 |

### 日志策略

| 级别 | 适用场景 |
|------|----------|
| Information | 一般信息 |
| Warning | 警告信息 |
| Error | 错误信息 |
| Critical | 严重错误 |
