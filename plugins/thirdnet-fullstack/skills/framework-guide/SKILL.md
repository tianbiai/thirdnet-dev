---
name: framework-guide
description: >
  ThirdNet 框架手册：讲框架类库与各模板「提供了什么、结构在哪」——Admin 模板、Service 模板、框架类库、
  管理后台前端脚手架、小程序脚手架与升级工具的包名、目录结构、内置模块、配置节与启动流程。
  查「框架有没有现成能力」「某个类或文件在模板的哪里」「模板自带哪些模块」时用。
  编码规则（必须怎么用）在 be-* / fe-* 模块技能与 flow-* 阶段技能的通用约定里，建项步骤在 flow-scaffold，本手册不复述。
license: MIT
metadata:
  version: "1.1.0"
  author: thirdnet
---

# ThirdNet 框架手册：框架与模板提供了什么、在哪

本手册是 ThirdNet 框架类库与各模板的说明书，只回答「**提供了什么、结构在哪**」：某个能力框架有没有现成的、某个类或文件在模板的哪个目录、模板自带哪些模块与配置节、启动时做了什么。**怎么用**（编码规则）在 `be-*` / `fe-*` 模块技能与 `flow-*` 阶段技能的通用约定里，**怎么建项**在 `flow-scaffold`，这里都不重复。

## 六个组成部分

| 组成部分 | 包名 | 生成方式 | 详细说明 |
|---|---|---|---|
| Admin 模板 | `ThirdNet.Admin.Template`（短名 `thirdnet-admin`） | `dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin` | [admin-template.md](references/admin-template.md)：模板生成层、项目结构、内置模块对照；[startup-pipeline.md](references/startup-pipeline.md)：Program.cs 与 Startup.cs 的 DI 管道 |
| Service 模板 | `ThirdNet.Service.Template`（短名 `thirdnet-service`） | 在 Admin 解决方案根 `dotnet new thirdnet-service -n {ServiceName}` | [service-template.md](references/service-template.md)：ServiceDbContext、Startup.cs、框架管道与中间件、Redis、appsettings、Program.cs |
| 框架类库 | `ThirdNet.Vibe.Common`、`ThirdNet.Vibe.WebAPI` | 以 NuGet 引用，版本随模板的 `Directory.Build.props` | [backend-framework.md](references/backend-framework.md)：可复用能力目录（有什么类、在哪个命名空间） |
| 管理后台前端脚手架 | `create-thirdnet-admin`（npm） | `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin` | [web-template.md](references/web-template.md)：目录结构、页面 / API 模块 / Composable / Store 清单、override 机制 |
| 小程序脚手架 | `create-thirdnet-uniapp`（npm） | `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp` | [minigram-template.md](references/minigram-template.md)：目录、内置模块职责、导出清单、构建模式与 env 矩阵 |
| 升级工具 | `ThirdNet.Migrate`（dotnet 全局工具，CLI `thirdnet-migrate`） | 后端 `thirdnet-migrate <子命令>`；前端 `npx create-thirdnet-admin@latest <子命令>` / `create-thirdnet-uniapp@latest <子命令>` | 命令速查在 [admin-template.md](references/admin-template.md)「`ThirdNet.Migrate`」；完整升级流程用 Skill 工具加载 `tool-upgrade` |

- NuGet / npm 内外网源地址以 [registries.md](references/registries.md) 为唯一出处，别处不重复罗列。
- 上表只列生成方式；完整的建项步骤（装模板、建项、建后校验、项目根 README）用 Skill 工具加载 `flow-scaffold`。
- 框架仓另有一份面向人的《框架总览》（`ThirdNet.AI/docs/framework-overview.md`，含截图与快速开始），本手册不拷贝它。

## 怎么查

先在下表定位到篇，再用 Read / Grep 打开对应 `references/*.md`（附属参考文档可以用 Read 打开，技能入口正文不行）。查到「有这个能力」之后，加载右列的规则技能再写代码。

| 想查什么 | 手册里看哪篇哪节 | 怎么用（规则技能） |
|---|---|---|
| 框架有没有现成的类、方法、命名空间 | [backend-framework](references/backend-framework.md) 各节 | `be-api`、`be-data`、`be-cache`、`be-job` |
| 加密、认证、授权、Token、全局守卫、App 用户体系认证 | backend-framework「加密算法」「认证」「授权」「过滤器」；admin-template「控制器基类与操作者上下文」「App 认证」 | `be-auth` |
| 操作日志、访问日志、限流、中间件、上传、IP 黑白名单 | backend-framework「访问日志」「限流」「中间件」「Multipart 上传」；admin-template「操作日志」 | `be-api` |
| 实体、DbContext、迁移、分组查询、批量写入、唯一冲突兜底、审计字段 | backend-framework「框架数据库与实体」「数据库批量与工具」「分组查询构建器」；admin-template「业务层失效助手与模板扩展」 | `be-data` |
| 缓存域、RedisCacheManager、分布式锁 | backend-framework「Redis 缓存与分布式锁」；admin-template「缓存域」 | `be-cache` |
| 后台任务、异步缓存 | backend-framework「后台任务与异步缓存」 | `be-job` |
| 新增模块的菜单（目录 / 页面 / 按钮）定义与启动对账 | admin-template「菜单对账」 | `be-auth`、`flow-backend` |
| 系统配置键、枚举字典同步 | admin-template「分页 / 常量」「枚举字典」 | `be-auth`、`be-dict` |
| Admin 启动做了什么、Startup.cs 的 10 步 DI | [startup-pipeline](references/startup-pipeline.md) | `flow-backend` |
| 微服务的 Startup / Program.cs / appsettings、连接字符串、迁移命令 | service-template | `flow-backend`、`flow-scaffold` |
| 内置控制器 ↔ 前端模块怎么对应、命名模式 | admin-template「内置模块对照」 | `be-api`、`fe-api` |
| 管理后台前端的目录、页面、Composable、Store、override 文件 | [web-template](references/web-template.md) | `fe-admin`、`fe-api` |
| 小程序的目录、内置模块、导出清单、构建模式 | [minigram-template](references/minigram-template.md) | `fe-miniapp`、`fe-api` |
| 模板升级命令 | admin-template「`ThirdNet.Migrate`」 | `tool-upgrade` |
| NuGet / npm 源地址 | [registries](references/registries.md) | — |
| appsettings 配置文件的写法约定（模板值格式、新增配置项、字段一致性、开发配置不入库） | [service-template](references/service-template.md)「配置文件管理」（事实） | `flow-backend`「配置文件约定」 |

## 与规则技能的分工

- **本手册以陈述事实为主**：框架与模板提供了什么、在哪个命名空间 / 目录、有哪些配置节、启动时做了什么；不另立规则，各篇可随事实附一两句「注意」说明原因。成体系的用法规则在规则技能里。
- **规则技能管用法**：`be-*` / `fe-*` 管「必须怎么用、什么不能做」，`flow-*` 管流程、产出与端级通用约定（如 flow-backend 的配置文件约定）。类清单、文件位置只在本手册；规则技能里需要时用一行指过来，不复述。
- 手册各节里的「详见 `be-xxx`」一律理解为「用 Skill 工具加载该技能」。

## 事实源与更新

- **事实源是框架仓代码**（`ThirdNet.AI`），其次是已发布模板包的实际生成结果。手册与别处说法冲突时，以框架仓为准，并回头改错的那一方。
- **框架仓行为变了，先改本手册，再改依赖它的规则技能**——手册是类清单与结构说明的单一出处，事实先校正，规则技能里指向手册的那一行才不会指错。
- 路径写法：框架库写包内相对位置（对应框架仓 `Library/` 下）；模板与前端工程写**生成项目内**的相对路径，用 `{ProjectName}` / `{ServiceName}` 占位。
- 标「以模板实际为准」的计数（控制器数、API 模块数、Composable 数）是成文时的快照，以生成代码实际为准。

## 校准基线

本手册搬迁自原各技能文档；最近一次对照框架源码的整体校准是插件 3.7.3（2026-12-15），其后只有定点同步（3.7.7 按源码补写了两处机制，其余 3.7.4–3.8.0 是测试底座相关）；对照最新代码的补缺与校准另做一轮——等框架仓在途的两项（RBAC 鉴权 E2E 全量覆盖、API Key Scope）落地并发版后，按下面九项逐项核对。

**待校准清单**（九项：包名 / 版本来源 / 生成命令 / 结构 / 内置模块 / 配置 / 启动流程 / 扩展点 / 相关规则技能。本轮按它过了一遍，下面是现有内容里缺的项；本轮只搬迁归拢，不补）：

| 缺项 | 涉及组成部分 |
|---|---|
| 包版本从哪里看没有统一说明：Admin / Service 有 `.template-version.json` 与 `dotnet new list`，脚手架与升级工具的已安装版本怎么查没写 | 全部 |
| Admin 主工程 `appsettings.json` 的完整配置节清单没成文（只有 Service 的完整模板与 Admin 的「配置口径」摘要） | Admin 模板 |
| 框架类库的包版本来源（模板 `Directory.Build.props`）只有一句提及；`ThirdNetDbContext` 实体清单是节选 | 框架类库 |
| 创建命令的参数全表与安装后验证散在建项环节，手册没有独立成文 | 两个前端脚手架 |
| 管理后台前端的启动方式（dev 命令、端口、代理）只在目录树注释里 | 管理后台前端脚手架 |
| 可复用的扩展点（`IAccountValidator`、`IApiKeyValidator`、`IPermissionProvider`、`IAppAuthMethodHandler`、`ServiceMenuSync` 等）散在各节，没有集中清单 | 框架类库、Admin / Service 模板 |
| 「以模板实际为准」的计数（Manager 控制器 26 个 / App 控制器 6 个、API 模块 27 个、Composable 13 个）未对照最新模板复核 | Admin 模板、管理后台前端脚手架 |
| Service 不注册 `IApiKeyValidator` 的说明与全局守卫口径，需对照在途的 API Key Scope 设计复核 | Service 模板、框架类库 |
