---
name: flow-scaffold
description: >
  环节 1·建项。用模板把项目骨架建起来：后端 dotnet new thirdnet-admin、管理后台前端、小程序（可选）、
  微服务（可选），默认装配 Postgres MCP，写项目根 README，并做建后验证。
  新建项目（全栈 / 仅后端 / 仅管理后台 / 仅小程序）或给已有解决方案加微服务时用；
  只管建项，规划在 flow-plan，各工程的结构说明在 framework-guide，已有工程跟模板新版走 tool-upgrade。
license: MIT
metadata:
  version: "1.1.5"
  author: thirdnet
---

# 建项（环节 1）

本技能管建项环节：把一个空目录变成能跑起来的项目骨架。各端模板都已内置完整功能，所以**建项不走需求澄清**——只确认必要参数。接到的事该不该进本环节，先看 `thirdnet-fullstack`「任务路由」。本技能只规定「在哪个目录跑、按什么顺序、怎么验证」，每一步的完整命令在对应的参考文件里。

## 何时进入

- **新建项目**：全栈、仅后端、仅管理后台前端、仅小程序——按用户要的端取子集，步骤里标「按需」的跳过即可。
- **给已有解决方案加 Service 微服务**：只走步骤 5。
- **不进本环节**：已有工程跟模板新版走 `tool-upgrade`；在已有工程里加业务模块进 ② 规划（`flow-plan`）。

工作区根目录已有零散的前端文件（`package.json`、`vite.config.ts`、`src/` 直接出现在根目录），或要改现有代码却找不到工程位置时，先用 `AskUserQuestion` 确认：整合进下面的目标布局，还是在当前位置继续——没确认前不套用本布局。

## 前置条件

- **内部源地址**：NuGet / npm 的内外网地址以 `framework-guide` 手册的 [registries.md](../framework-guide/references/registries.md) 为唯一出处（一次性配置、外网 npm 端口与内网不同都在那里）。
- **模板每次必须取最新**（后端）：清 http-cache → 卸载 → `--force` 安装 → 核对已安装版本，四步作用与各模板的包名 / 短名见 [template-install](references/template-install.md)。`--force` 只为避免「模板已注册」报错，取最新真正靠清 http-cache。
- **各端的工具前提**（Node 版本、Docker、微信开发者工具）写在对应安装参考文件的开头，建哪一端就看哪一份。

## 步骤

**0. 一次确认参数**：用一次 `AskUserQuestion` 问完要建的端与下表参数，都有默认值。

| 要建什么 | 确认什么 |
|---|---|
| 后端 | 项目名 `{ProjectName}`——命名空间前缀，传裸名（如 `MyCompany`） |
| 管理后台前端 | 品牌参数 `--brand` / `--initial` / `--abbr`（默认 `ThirdNet` / `T` / `TN`）；后端地址 `--api-target`（默认 `http://localhost:5000`） |
| 小程序（按需） | `--brand`（应用名）、`--api-target` |
| 微服务（按需） | 服务名 `{ServiceName}`；仅当 `-n` 推导不出 Admin 前缀时才需要 `--AdminName` |

**1. 建顶层目录**：在工作区根目录创建 `backend/` 与 `frontend/` 两个文件夹。两个前端工程都由模板命令以项目名 `web` / `minigram` 在 `frontend/` 内创建——**不要预建 `frontend/web` 这类空的项目目录**（目标目录已存在时命令会直接报错）。

**2. 后端**（建了后端才做）: 完整 8 步命令、配置口径、忽略规则与生成产物结构树见 [project-creation](references/project-creation.md)（用 Read 打开）。要点：

- 在 `backend/` 目录内执行 `dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin`：`-n` 传裸 `{ProjectName}` 作为命名空间前缀，`-o` 保留 `.Admin` 文件夹名，产出 `backend/{ProjectName}.Admin/`。
- 模板自带解决方案 `{ProjectName}.slnx`（Admin / Tools 两个文件夹共 4 个工程）、本地环境 `docker-compose.yml` 与可直接使用的开发配置——**不要手动建解决方案、不要再执行 `dotnet new sln`、不要让用户手填连接串、不要手动跑迁移**；在解决方案根 `docker compose up -d` 之后直接 `dotnet run`，首次启动自动迁移、对账、播种。
- 本地开发不用改 `appsettings.json`，只有一处例外（Admin 模板 ≤ 0.0.83）：它的 `Storage:Local:RootPath` 模板值是模板作者机器上的本地路径，`Startup.cs` 的 `Configure` 读到非空值就无条件创建该目录（不看环境）——本机没有这个盘（或无权写入）时后端一启动就崩（0.0.84 起为空串，不会遇到）。此时在**不入库的开发配置** `Admin/{ProjectName}.Admin.APIService/appsettings.Development.json` 里加 `"Storage": { "Local": { "RootPath": "" } }` 置空（留空回退到项目内 `uploads/`，目录不存在会自动创建），不要去改入库的 `appsettings.json`。生产部署用环境变量覆盖（服务器 `deploy/.env` 经 Docker Compose `env_file` 注入；占位串没替换时启动会被拒绝），清单由 `tool-env-config-extract` 在交付前生成，建项阶段不用管。
- 记下已安装的 Admin 模板版本，步骤 6 按它分支：不带参数的 `dotnet new uninstall` 列出各模板包的版本（`dotnet new list` 只列模板名与短名，不显示版本）。

**3. 管理后台前端**（建了后端就默认建；仅后端时跳过）: 命令、品牌参数、依赖与启动、安装后验证清单、安装类常见问题见 [web-creation](references/web-creation.md)。落点约束：在 `frontend/` 目录内执行，项目名固定传 `web`（落地 `frontend/web/`）；`create-thirdnet-admin` 的项目名即目录名，没有 `--out-dir` 参数，只能用 cwd 控制落点——仅当用户明确要求独立目录时才传自定义项目名。

**4. 小程序**（按需）: 见 [minigram-creation](references/minigram-creation.md)。同样在 `frontend/` 内、项目名传 `minigram`；应用名不能含引号、反斜杠或控制字符；appkey / Key 不走命令行，连真实后端的凭据写法也在该文件里。

**5. 微服务**（按需，给已有解决方案加）: 见 [service-creation](references/service-creation.md)。微服务生成在 **Admin 解决方案根内**（`backend/{ProjectName}.Admin/`，与 `Admin/` 同级，不要在 `backend/` 下生成，也不要另建解决方案），前提是 Admin 已启动过一次；自带 4 个工程，全部加进 Admin 的解决方案。微服务工程自带的 `ServiceDbContext`、`Startup.cs`、appsettings 等结构与配置在 `framework-guide` 手册的 [service-template.md](../framework-guide/references/service-template.md)。

**6. 测试底座接线**（按第 2 步记下的模板版本分支；放在两个前端工程都建完之后）:

- **Admin 模板 0.0.72 起自动识别嵌套布局，跳过这一步**——底座在解决方案根下两层内扫不到前端时，回退到上两级的 `frontend/web`、`frontend/minigram`（目录存在且 `package.json` 声明了 `element-plus` / `@dcloudio/uni-app` 才采用），不需要写 `target.json`。本技能建的布局正中这条回退。
- **仅 Admin 模板 0.0.71 及更早**：在 `backend/{ProjectName}.Admin/e2e/` 下用 Write 工具新建 `target.json`（模板不带这个文件，归项目所有、升级不覆盖）登记前端工程位置——`{ "webDir": "../../frontend/web" }`；建了小程序且 `frontend/minigram/` 真实存在时再加 `"minigramDir": "../../frontend/minigram"`（指向不存在的目录，detect 不拦、起环境时才报错）。不写的话旧底座找不到前端工程、起不了测试环境。
- 「带测试底座」指 Admin 解决方案根（`backend/{ProjectName}.Admin/`，`.slnx` 所在目录）下有 `e2e/`（Admin 模板 0.0.71 起随包下发），不在项目根。插件里只有这里写全，别处一律一行指向。

**7. Postgres MCP**（建了后端时默认装配，可跳过）: 后端跑起来后用 Skill 工具加载 `tool-mcp`——它读取随包开发配置里的连接串，让你确认暴露框架库（`DefaultConnectionString`）还是业务库（`ConnectionString`）。MCP 配置按宿主写（Claude Code：`.mcp.json`；ZCode：`.zcode/config.json`），落到**项目根**（用户打开 IDE 的那一层，不是解决方案根），并按版本库类型加入版本库根的忽略规则（git：`.gitignore`；SVN：`svn:global-ignores` / `svn:ignore`，做法见 project-creation「忽略规则」）。用户说不需要就跳过，之后随时用 `tool-mcp` 补装。

**8. 项目根 README**: 在项目根创建 `README.md`，记录三端协调说明与目录布局（指向 `backend/` 与 `frontend/{web,minigram}/`）。

**9. 验证**: 逐端过安装后验证清单（在对应参考文件里）。硬门槛：

- 后端：`GET http://localhost:5000/health/ready` 返回 200（后端是纯 API，根地址 404 属正常）；`dotnet sln {ProjectName}.slnx list` 看到 4 个工程。种子账号 admin（初始密码写在项目 `Admin/{ProjectName}.Admin.Database/SeedData.cs` 的播种代码里），首次登录强制改密。启动即崩、日志停在创建上传目录那一步的，按第 2 步的例外把开发配置里的 `Storage:Local:RootPath` 置空后重启。
- 管理后台前端：`npm run dev` 后访问 `http://localhost:3000` 登录页正常；Mock 模式（`VITE_MOCK_ENABLED=true`）可无后端独立运行。
- 小程序：`npm run dev:h5` 可用 Mock 登录；`npm run type-check` 0 错误。
- 微服务：在 Admin 解决方案根 `dotnet build` 通过，`dotnet sln {ProjectName}.slnx list` 有 8 个工程。

模板内置了哪些功能见 `framework-guide` 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「内置模块对照」——建完项要先看一遍，已有功能不重复做。建完项要新增**业务模块**，进 ② 规划。

## 目标目录布局

全栈项目统一在工作区根目录采用**嵌套布局**，各端命令必须落在对应目录内：

```
{项目根}/
├── README.md                 # 项目总览 + 三端协调说明
├── MCP 配置（按宿主）       # Postgres MCP（建了后端时默认装配；含真实账密，不入库）
├── backend/                  # .NET Admin 后端（dotnet new thirdnet-admin）
│   └── {ProjectName}.Admin/  # Admin 解决方案根（.slnx 所在目录）：模板产物有 {ProjectName}.slnx、docker-compose.yml、e2e/（Admin 模板 ≥ 0.0.71 起带）、Admin/、Tools/ 等；plan.md/changelog.md/spec.md 由 ② 规划生成，建项不产出
│       └── {ServiceName}/    # 微服务（按需，生成在解决方案根内）
└── frontend/
    ├── web/                  # 管理后台前端（create-thirdnet-admin，项目名传 web）
    └── minigram/             # 用户端小程序（uni-app，create-thirdnet-uniapp，按需创建）
```

> ⚠️ 各端脚手架都在 cwd 下创建命名文件夹，因此 **cwd 必须精确**——否则会产生扁平布局（如 `admin-frontend/` 直接出现在根目录）。

只做后端、没有同级 `frontend/` 时，解决方案根就是「项目根」：MCP 配置、版本库根的忽略规则都放这一层。

## 产出文档

| 产出 | 位置 |
|---|---|
| 项目骨架 | 目标目录布局（见上） |
| `README.md` | 项目根：三端协调说明与目录布局 |
| MCP 配置（按宿主，可选） | 项目根；被版本库根的忽略规则（git：`.gitignore`；SVN：`svn:global-ignores` / `svn:ignore`）忽略 |
| changelog 三件套（前端） | 模板自带（Web 在 `public/`、小程序在 `src/static/`）；仅在缺失或损坏时按 [markdown-viewer](references/markdown-viewer.md) 与 [marked-js-setup](references/marked-js-setup.md) 重新生成 |

`plan.md`、两侧 `spec.md` 与页面 `specs/` 不在本环节产出，归 ② 规划（模板自带的前端 `spec.md` / `specs/` 在其基础上增补）。

## 完成判据

- [ ] 建了后端：`/health/ready` 返回 200；`dotnet sln {ProjectName}.slnx list` 看到 4 个工程（加微服务后 8 个）
- [ ] 建了管理后台前端：[web-creation](references/web-creation.md) 的安装后验证清单通过
- [ ] 建了小程序：[minigram-creation](references/minigram-creation.md) 的安装后验证清单通过
- [ ] 建了微服务：[service-creation](references/service-creation.md) 的生成后校验通过
- [ ] 模板版本 ≥ 0.0.72 时没有多写 `e2e/target.json`；0.0.71 及更早时已登记前端工程位置
- [ ] MCP 配置已装配或用户明确说不需要；版本库根的忽略规则（git / SVN 各自机制，见 [忽略规则](references/project-creation.md)）盖住了 MCP 配置与 `appsettings.Development.json`
- [ ] 项目根 `README.md` 已写

**发现不合规项时，先修正再交付，不要遗留问题。**

## 用到的技能

- `tool-mcp`：Postgres MCP 装配（步骤 7）。
- `framework-guide`：源地址（registries.md）、各模板的包名与结构（admin-template / web-template / minigram-template / service-template）。
- `fe-admin`、`fe-miniapp`：建项**不需要加载**——安装步骤与验证清单已在本技能的参考文件里；建完项要做页面时再加载。
- 环节技能：上游 `thirdnet-fullstack`（任务路由）；下游 `flow-plan`。

## 下一步

→ `flow-plan`：模板内置功能不够用、要新增业务模块时，在那里做需求澄清、写 spec 与任务清单。模板创建的项目首次进入功能开发时 `plan.md` / 后端 `changelog.md` 与 `spec.md` 还没有，由 ② 规划补建（文档位置与规则见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)）。
