---
name: framework-guide
description: >
  ThirdNet 框架手册：讲框架类库与各模板「提供了什么、结构在哪」——Admin 模板、Service 模板、框架类库、
  管理后台前端脚手架、小程序脚手架与升级工具的包名、目录结构、内置模块、配置节与启动流程。
  查「框架有没有现成能力」「某个类或文件在模板的哪里」「模板自带哪些模块」时用。
  编码规则（必须怎么用）在 be-* / fe-* 模块技能与 flow-* 阶段技能的通用约定里，建项步骤在 flow-scaffold，本手册不复述。
license: MIT
metadata:
  version: "1.4.1"
  author: thirdnet
---

# ThirdNet 框架手册：框架与模板提供了什么、在哪

本手册是 ThirdNet 框架类库与各模板的说明书，只回答「**提供了什么、结构在哪**」：某个能力框架有没有现成的、某个类或文件在模板的哪个目录、模板自带哪些模块与配置节、启动时做了什么。**怎么用**（编码规则）在 `be-*` / `fe-*` 模块技能与 `flow-*` 阶段技能的通用约定里，**怎么建项**在 `flow-scaffold`，这里都不重复。

## 六个组成部分

| 组成部分 | 包名 | 生成方式 | 详细说明 |
|---|---|---|---|
| Admin 模板 | `ThirdNet.Admin.Template`（短名 `thirdnet-admin`） | `dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin` | [admin-template.md](references/admin-template.md)：模板生成层、项目结构、内置模块对照；[startup-pipeline.md](references/startup-pipeline.md)：Program.cs 与 Startup.cs 的 DI 管道 |
| Service 模板 | `ThirdNet.Service.Template`（短名 `thirdnet-service`） | 在 Admin 解决方案根 `dotnet new thirdnet-service -n {ServiceName}` | [service-template.md](references/service-template.md)：ServiceDbContext、Startup.cs、框架管道与中间件、Redis、appsettings、Program.cs |
| 框架类库 | `ThirdNet.Vibe.Common`、`ThirdNet.Vibe.WebAPI` | 以 NuGet 引用；版本写在生成项目各 `.csproj` 的 `PackageReference`，默认值取自模板 `template.json` 的 `VibeCommonVersion` / `VibeWebAPIVersion` 参数 | [backend-framework.md](references/backend-framework.md)：可复用能力目录（有什么类、在哪个命名空间） |
| 管理后台前端脚手架 | `create-thirdnet-admin`（npm） | `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin` | [web-template.md](references/web-template.md)：目录结构、页面 / API 模块 / Composable / Store 清单、本地启动、override 机制 |
| 小程序脚手架 | `create-thirdnet-uniapp`（npm） | `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp` | [minigram-template.md](references/minigram-template.md)：目录、内置模块职责、导出清单、构建模式与 env 矩阵 |
| 升级工具 | `ThirdNet.Migrate`（dotnet 全局工具，CLI `thirdnet-migrate`） | 后端 `thirdnet-migrate <子命令>`；前端 `npx create-thirdnet-admin@latest <子命令>` / `create-thirdnet-uniapp@latest <子命令>` | 命令速查在 [admin-template.md](references/admin-template.md)「`ThirdNet.Migrate`」；完整升级流程用 Skill 工具加载 `tool-upgrade` |

- NuGet / npm 内外网源地址以 [registries.md](references/registries.md) 为唯一出处，别处不重复罗列。
- 上表只列生成方式；完整的建项步骤（装模板、建项、建后校验、项目根 README）用 Skill 工具加载 `flow-scaffold`。
- 框架仓另有一份面向人的《框架总览》（框架仓的 `docs/framework-overview.md`，含截图与快速开始），本手册不拷贝它。

## 包版本从哪里看

各组成部分的版本不在同一处，按「想知道哪一种版本」查：

| 想知道的版本 | 看哪里 | 说明 |
|---|---|---|
| 项目由哪一版模板生成 | Admin 在解决方案根、Service 在微服务实例根（`{ServiceName}/`）、前端在工程根的 `.template-version.json` | `templateIdentity` 区分是哪个模板（`ThirdNet.Admin.Template` / `ThirdNet.Service.Template` / `ThirdNet.Admin.Frontend` / `ThirdNet.Uniapp.Minigram`），`templateVersion` 是生成时的模板版本；前端两个脚手架写出的标记里另带 `tokens`（创建参数）与 `overrideFiles`。`thirdnet-migrate` 与测试底座的 detect 读它 |
| 项目锁定的框架类库版本 | 生成项目各 `.csproj` 的 `PackageReference` | `ThirdNet.Vibe.Common` / `ThirdNet.Vibe.WebAPI` 各自的 `Version`。默认值取自模板 `template.json` 的 `VibeCommonVersion` / `VibeWebAPIVersion` 参数，要锁定别的版本在生成时传同名模板参数 |
| 本机装了哪版 `dotnet new` 模板 | 不带参数的 `dotnet new uninstall` | 只列出已安装模板包与各自的版本，不卸载任何东西；`dotnet new list` 只列模板名、短名、语言与标记，不带版本 |
| 升级工具 `ThirdNet.Migrate` 的版本 | `thirdnet-migrate --version`；全局工具清单看 `dotnet tool list -g` | |
| 前端脚手架的版本 | 已生成项目看 `.template-version.json` 的 `templateVersion`；源上最新版用 `npm view <包名> version --registry <NPM_REGISTRY>` | 脚手架经 `npx` / `npm exec` 运行、不常驻安装，本机没有「已安装版本」可查 |

> 框架仓源码里的 `.template-version.json` 是占位文件（`templateVersion` 写的是 `0.0.24`），真实版本在打包时由模板 csproj 注入——读框架仓源码时不要把这个文件当成已发布版本。

## 怎么查

先在下表定位到篇，再用 Read / Grep 打开对应 `references/*.md`（附属参考文档可以用 Read 打开，技能入口正文不行）。查到「有这个能力」之后，加载右列的规则技能再写代码。

| 想查什么 | 手册里看哪篇哪节 | 怎么用（规则技能） |
|---|---|---|
| 框架有没有现成的类、方法、命名空间 | [backend-framework](references/backend-framework.md) 各节 | `be-api`、`be-data`、`be-cache`、`be-job` |
| 加密、认证、授权、Token、scope 范围授权、全局守卫、只认应用签名的端点策略（`ApplicationSignature`）、IP 黑名单拦截、App 用户体系认证 | backend-framework「加密算法」「认证」「授权」「过滤器」「中间件」；admin-template「控制器基类与操作者上下文」「App 认证」「Admin 主工程 appsettings.json 配置节」 | `be-auth`、`be-api`、`flow-backend` |
| 哪些接口可以替换实现（`IAccountValidator`、`IApiKeyValidator`、`IPermissionProvider`、`IAppAuthMethodHandler` 等） | backend-framework「可复用扩展点（集中清单）」 | `be-auth`、`be-api` |
| 操作日志、访问日志、限流、中间件、上传、IP 黑白名单 | backend-framework「访问日志」「限流」「中间件」「Multipart 上传」；admin-template「操作日志」 | `be-api` |
| 实体、DbContext、迁移、分组查询、批量写入、唯一冲突兜底、审计字段 | backend-framework「框架数据库与实体」「数据库批量与工具」「分组查询构建器」；admin-template「业务层失效助手与模板扩展」 | `be-data` |
| 缓存域、RedisCacheManager、分布式锁 | backend-framework「Redis 缓存与分布式锁」；admin-template「缓存域」 | `be-cache` |
| 后台任务、异步缓存 | backend-framework「后台任务与异步缓存」 | `be-job` |
| 新增模块的菜单（目录 / 页面 / 按钮）定义与启动对账 | admin-template「菜单对账」 | `be-auth`、`flow-backend` |
| 系统配置键、枚举字典同步 | admin-template「分页 / 常量」「枚举字典」 | `be-auth`、`be-dict` |
| Admin 启动做了什么、Startup.cs 的 10 步 DI | [startup-pipeline](references/startup-pipeline.md) | `flow-backend` |
| 微服务的 Startup / Program.cs / appsettings、连接字符串、迁移命令 | service-template | `flow-backend`、`flow-scaffold` |
| Admin 主工程 `appsettings.json` 有哪些配置节 | admin-template「Admin 主工程 appsettings.json 配置节」 | `flow-backend`「配置文件约定」 |
| 内置控制器 ↔ 前端模块怎么对应、命名模式 | admin-template「内置模块对照」 | `be-api`、`fe-api` |
| 管理后台前端的目录、页面、Composable、Store、override 文件、本地启动 | [web-template](references/web-template.md) | `fe-admin`、`fe-api` |
| 小程序的目录、内置模块、导出清单、构建模式 | [minigram-template](references/minigram-template.md) | `fe-miniapp`、`fe-api` |
| 两个前端脚手架的创建参数与装完后的核对点 | [web-template](references/web-template.md)、[minigram-template](references/minigram-template.md) 的「脚手架 CLI（创建模式）」「安装后验证要点」 | `flow-scaffold` |
| 模板、类库、脚手架、升级工具的版本 | 本文「包版本从哪里看」 | `flow-scaffold`、`tool-upgrade` |
| 模板升级命令 | admin-template「`ThirdNet.Migrate`」 | `tool-upgrade` |
| NuGet / npm 源地址 | [registries](references/registries.md) | — |
| appsettings 配置文件的写法约定（模板值格式、新增配置项、字段一致性、开发配置不入库） | [service-template](references/service-template.md)「配置文件管理」（事实） | `flow-backend`「配置文件约定」 |

## 与规则技能的分工

- **本手册以陈述事实为主**：框架与模板提供了什么、在哪个命名空间 / 目录、有哪些配置节、启动时做了什么；不另立规则，各篇可随事实附一两句「注意」说明原因。成体系的用法规则在规则技能里。
- **规则技能管用法**：`be-*` / `fe-*` 管「必须怎么用、什么不能做」，`flow-*` 管流程、产出与端级通用约定（如 flow-backend 的配置文件约定）。类清单、文件位置只在本手册；规则技能里需要时用一行指过来，不复述。
- 手册各节里的「详见 `be-xxx`」一律理解为「用 Skill 工具加载该技能」。

## 事实源与更新

- **事实源是框架仓代码**，其次是已发布模板包的实际生成结果。手册与别处说法冲突时，以框架仓为准，并回头改错的那一方。
- **框架仓行为变了，先改本手册，再改依赖它的规则技能**——手册是类清单与结构说明的单一出处，事实先校正，规则技能里指向手册的那一行才不会指错。
- 路径写法：框架库写包内相对位置（对应框架仓 `backend/Library/` 下）；模板与前端工程写**生成项目内**的相对路径，用 `{ProjectName}` / `{ServiceName}` 占位。
- **不写计数**（控制器数、API 模块数、Composable 数、顶层键数等随模板升级必变，写死就对不上）：清单由表格逐行列出，版本差异写成「X 起 新增 / 删除 Y」，需要提总量时写「以生成代码实际为准」。
- 涉及行为差异的说法按「X 起」+「及更早」写：新版模板与旧版行为不同时，两版各自的行为都写出来。

## 校准基线

本手册搬迁自原各技能文档；2026-12-15 做过一次对照框架源码的整体校准（插件 3.7.3）。**2026-12-20 按框架仓当时的开发分支源码做了第二次整体校准；2026-12-21 该分支合入 `main` 后按 `main` 复核了一遍；2026-12-23 框架发版后又按发版后的 `main` 订正了一遍；2026-12-24 框架再发两版后又对照 `main` 校准了一遍（插件 4.3.0），基线挪到新发布的号**：WebAPI 0.0.41 / Admin 模板 0.0.83 / Service 模板 0.0.67 / Common 0.0.31 / `ThirdNet.Migrate` 0.0.33 / `create-thirdnet-admin` 0.0.52 / `create-thirdnet-uniapp` 0.0.10。发布状态（2026-12-24）：这一批已推送到 NuGet 与 npm，框架仓做过发布后验证（12-23 的两版与 12-24 这一版，发版记录里都写了推送、服务器版本核对与发布后验证）；各项「X 起」按它实际下发的版本写：授权模型那一批随 WebAPI 0.0.41 / Admin 模板 0.0.81 / Service 模板 0.0.67；Admin 模板 0.0.82 只带一处编译警告修复与 E2E 底座的机器卫生预检；应用列表接口对库里 NULL 的 `scopes` / `remark` 回空串随 Admin 模板 0.0.83；`parseScopes` 容忍 null 与 Mock 剥离插件读不到原文件即构建失败随 `create-thirdnet-admin` 0.0.52。12-23 发版之前的上一批停在 WebAPI 0.0.39 / Admin 模板 0.0.78 / Service 模板 0.0.65 / `create-thirdnet-admin` 0.0.49，中间准备过的 0.0.40 / 0.0.79 / 0.0.80 / 0.0.66 / 0.0.50 从未推送，是空号——写「X 起」一律用发布号。2026-12-26 按 12-25 发版（Admin 模板 0.0.84 / Service 模板 0.0.68）后的 `main` 复核（插件 4.4.0），基线挪到这两个号。

**12-23 那次订正跟的是发版前后框架仓合入的几批修复**（框架仓 `backend/changelog.md` 2026-12-21 ~ 12-23 的条目）：只认应用签名的端点策略 `ApplicationSignature`（`AuthManagerController` 逐端点标注）、IP 黑名单开始真正拦截（`UseThirdNetMvc` 自动注册、`IpBlackList:Enabled` 默认启用）、需改密守卫先于模型校验、强退补上权限层级护栏、菜单权限标识的三条规则（内置按钮禁改 / 目录页面的标识归管理员 / 改自建按钮标识回写角色快照）、埋点上报前复查应用；事实分别落在 [backend-framework.md](references/backend-framework.md)、[admin-template.md](references/admin-template.md) 与 [service-template.md](references/service-template.md)。

**12-24 这次跟的是此后到 12-24 的两批发版**（框架仓变更记录 2026-12-23 ~ 12-24 的条目）：E2E 底座的「机器卫生」预检与逐步耗时（随 Admin 模板 0.0.82，规矩在 `flow-test` 技能）、应用列表接口对库里 NULL 的 `scopes` / `remark` 回空串与前端 `parseScopes` 容忍 null（[admin-template.md](references/admin-template.md) 的范例接口一节与 `be-auth`「范围授权」）、Mock 剥离插件读不到原文件即构建失败（随 `create-thirdnet-admin` 0.0.52，说明在 `fe-api` 技能与 [web-template.md](references/web-template.md)）；基线随之挪到新发布的 Admin 模板 0.0.83 / `create-thirdnet-admin` 0.0.52，各项「X 起」仍按它实际下发的版本写；测试底座的快照按 0.0.83 订正（数字只在 `flow-test` 的 ts-test-index.md）。

**12-25 这次跟的是 2026-12-25 的一批发版**：Admin 模板 0.0.84 修了 `Storage:Local:RootPath`（改为空串）与两个模板的盘符路径校验（Linux 上生效）；见 [admin-template.md](references/admin-template.md) 的 `Storage` 行。

**这次校准覆盖的八项**（原「待校准清单」的处置结果）：

| 原缺项 | 现在在哪 |
|---|---|
| 包版本从哪里看没有统一说明 | 本文「包版本从哪里看」 |
| Admin 主工程 `appsettings.json` 的完整配置节清单 | [admin-template.md](references/admin-template.md)「Admin 主工程 appsettings.json 配置节」 |
| 框架类库的包版本来源、`ThirdNetDbContext` 实体清单只有节选 | 本文「六个组成部分」「包版本从哪里看」；[backend-framework.md](references/backend-framework.md)「框架数据库与实体」 |
| 创建命令的参数全表与安装后验证 | [web-template.md](references/web-template.md)、[minigram-template.md](references/minigram-template.md) 的「脚手架 CLI（创建模式）」与「安装后验证要点」；操作步骤仍在 `flow-scaffold` |
| 管理后台前端的启动方式 | [web-template.md](references/web-template.md)「本地启动」 |
| 可复用的扩展点散在各节 | [backend-framework.md](references/backend-framework.md)「可复用扩展点（集中清单）」 |
| 「以模板实际为准」的计数未对照最新模板复核 | 已对照源码逐项复核：控制器、API 模块、Composable 的清单以各篇表格为准（不写总数，模板升级后以生成代码实际为准） |
| Service 不注册 `IApiKeyValidator` 的说明与全局守卫口径 | [service-template.md](references/service-template.md)「Startup.cs 配置」「框架管道与中间件」 |

**未验证项**（读了源码，没有实际运行确认）：

- 没有在本机用发布包实际生成项目核对目录树与配置文件：目录树、配置节与计数都是对照框架仓源码得出的（2026-12-24 与 12-26 的校准只读了框架仓 `main` 的源码与变更记录，服务器上的版本号以框架仓发版记录为准，本机没有再查 NuGet 与 npm）；框架仓发版记录里的发布后验证没有重做；已发布模板的实际生成结果以 `flow-scaffold` 记录的为准。
- 手册只描述授权模型，不含测试结论；测试底座（Admin 模板随包下发的 `e2e/`）的说明在 `flow-test` 技能里。
- 状态码（401 / 403）、启动校验与升级顺序取自源码注释和框架仓变更记录，没有在本机起服务实测。
- `Cors` 节整个缺失时的运行时表现没有实测（两个模板的 `Startup.Configure` 都调了 `app.UseCors()`）。
