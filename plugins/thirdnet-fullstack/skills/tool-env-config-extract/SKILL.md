---
name: tool-env-config-extract
description: >
  扫描 ThirdNet 项目（Admin 主工程、各 Service 微服务、前端）的配置来源，生成带注释的 deploy/.env.example 与配置说明文档。
  用户说配置提取、生成 .env、部署配置、环境变量清单、交给运维配置、部署准备、上线前配置梳理、appsettings 转 .env、配置迁移，
  或给了旧服务器配置要对比时用。
  只产出 .env.example 与配置说明，不改 compose、不部署、不写真实密钥；配置键是什么在 framework-guide，新增配置项的做法在 flow-backend。
license: MIT
metadata:
  version: "0.1.4"
  author: thirdnet
---

# 部署配置提取（tool-env-config-extract）

> **定位**：把一个 ThirdNet 项目里「需要运维在部署时注入」的配置项全部找出来，产出两样东西——一份可以直接复制成 `.env` 填写的 `deploy/.env.example`，一份说明每项用途、必填与否、哪些必须沿用旧值的配置说明。扫描脚本只做辅助：正则看不到框架在 NuGet 包里读了什么键，也读不出业务含义，**最终清单必须由 AI 结合代码与框架手册复核补全**。本技能不写业务代码、不触发编码门禁，也不改 compose、不部署。

ASP.NET 本身不读 `.env`。部署时由宿主（Docker Compose 的 `env_file`、systemd 的 `EnvironmentFile` 等）把 `.env` 转成进程环境变量，.NET 的环境变量提供程序再覆盖 `appsettings.{Environment}.json` 与 `appsettings.json`。所以「.env 清单」本质是「环境变量清单」，变量名按 .NET 规则把配置键的 `:` 换成 `__`。模板宿主用 `Host.CreateDefaultBuilder`，这条管道默认就有（见 `framework-guide` 手册的 [startup-pipeline.md](../framework-guide/references/startup-pipeline.md)）。

## 何时进入

- **流程内**：`flow-backend` 开发完成且本次新增 / 改动了配置项，或部署方式有变化（新增宿主、换 compose、加网关）→ 交付前调用本技能。`flow-deliver` 的交付说明要引用它产出的清单。
- **单独使用**：用户要把项目交给运维部署、上线前要一份配置清单、要把旧服务器的 `appsettings.json` 迁到 `.env`、或问「生产要配哪些东西」。
- **不在本技能**：配置键是什么意思 → `framework-guide`「配置文件管理」；新增配置项的顺序与写法 → `flow-backend`「配置文件约定」；git / SVN 忽略规则怎么设 → `flow-scaffold` 的 [project-creation.md](../flow-scaffold/references/project-creation.md)「忽略规则」（SVN 的完整清单与核对 / 补齐命令在 `tool-svn-release` 的 svn-conventions）；上线前按环境生成填写件、检查未填项、导出配置交接单 → [tool-config-export](../tool-config-export/SKILL.md)（由 `flow-release` 在发布前编排，它以本技能产出的 `.env.example` 为键清单）；实际改 compose、起服务 → 不在本插件范围内。

## 步骤

### 1　定范围与接线

- **项目根**：用户打开的那一层。Admin 主工程 + 各 Service 微服务是各自的**宿主**（带 `appsettings.json` 的工程），每个宿主一份清单；前端工程（带 `vite.config`）单独处理。
- **读现有部署资产**：`deploy/` 目录、compose 文件、Dockerfile、Jenkinsfile。有既定的部署目录约定就遵从（文件放哪、叫什么、已有的 `.env.example` 里有哪些键）；没有就默认 `deploy/.env.example` + `docs/deployment-config.md`。
- **已有 `.env.example` 的项目**：以它为基础补齐、合并，保留现有键与注释，先备份再写，不整份覆盖。
- 项目现有 compose 是「`${VAR}` 插值 + `environment:` 映射」风格（没有 `env_file:`）时，**不改 compose**：把它的插值变量列进「Compose 部署变量」组，应用配置键仍按 .NET 命名输出，并在配置说明里写明哪个服务需要加 `env_file:` 才能让这些键生效。

### 2　跑扫描脚本（辅助）

```
node <技能目录>/scripts/scan-config-usage.mjs scan <项目根>
```

只读、零副作用，输出 JSON：各宿主 `appsettings*.json` 的键（值只给形态 placeholder / empty / default / real 与指纹，不回显）、后端 `.cs` 的配置读取点与 Options 绑定、前端 `.env*` 键名与 `import.meta.env` 用法、部署资产、`.gitignore` 现状。`hosts[].backend.pipeline` 是宿主的配置管道线索（会顺着 `ProjectReference` 找进 Tools 类库，`evidence` 带文件与行号，`entry` 是入口调用的对账）。退出码 2 = 用法错误或目录不存在。

### 3　AI 复核补全（必须）

扫描结果只是起点。逐宿主把三类来源合并成一张键表：

| 来源 | 怎么拿 | 脚本看不出的部分 |
|---|---|---|
| 模板键 | `hosts[].settings[].keys` | — |
| 代码读取键 | `hosts[].backend.reads`、`libraries[].backend.reads`、`*.backend.bindings` | 传变量 / 拼接的键；绑定到 Options 类的节的**叶子键**（读 Options 类源码补：`optionsType` 给了类型就找那个类；`form` 是 `Bind(lambda)` 时按 `callee` 找它的定义，参数类型就是 Options 类；节名是常量时 `keySource` 写明节名是从 `SectionName` 常量解析来的，解析不出则 `key` 为空、`sectionExpr` 给表达式）；框架内部读的键（查 `known-keys.md`，先判版本） |
| 环境变量读取 | `reads` 里 `kind: env` | — |

对每个键判定四件事，写进注释：

1. **必填 / 可选**：值为占位串或空、且代码直接读取 → 必填；有可用默认值 → 可选。启动守卫会拒绝的键（`CryptoOptions`、`HelpPage:Url`、`Storage:Local:RootPath` 的开发机路径）一律必填。
2. **是否敏感**：密码、密钥、连接串、pepper 是；`KeyPrefix`、`Times`、`Urls`、`public_key` 不是。
3. **是否必须沿用旧值**：换了值会让存量数据解不开或令牌全失效的键（`CryptoOptions:sm4_key` / `sm3_pepper`、`JwtOptions` 密钥对）→ 必须沿用；连接串、Redis 地址、存储根路径 → 建议沿用（换值 = 换了数据位置）。项目自定义键按 `known-keys.md`「项目自定义键的判别」处理。
4. **交叉校验**：容器 `TZ` 与 `DisplayTimeZone` 要一致；Admin 与各 Service 的 JWT 密钥对、`RedisExtension:KeyPrefix` / `DefaultDatabase` 要一致；Production 下 `AppAuth:WeChatApiBase` 只能是默认值；网关与应用不同机时 `KnownProxies` 必填。清单见 [known-keys.md](references/known-keys.md)。

**同时核对三件事**：
- **宿主的配置管道确实含环境变量提供程序**：`pipeline.createDefaultBuilder` 或 `addEnvironmentVariables` 为 true，且没有 `sourcesCleared` 后不补的。线索常常在 `referencedProjects` 列出的类库里（Admin 模板与多数项目都是 `Tools/<X>.Common/Hosting/AdminHostBuilder.cs`），`evidence` 带文件与行号，`entry` 是入口调用与线索的对账。脚本只认 `Host.CreateDefaultBuilder` / `Host.CreateApplicationBuilder` / `WebApplication.CreateBuilder` / `WebApplication.Create` 与显式 `AddEnvironmentVariables()`——三个线索都是 false、或 `entry` 的 `builderFile` 为 null 时，**这不是「不生效」的结论**，去读 `Program.cs` 与它调用的构建器（`CreateSlimBuilder`、`CreateEmptyBuilder`、手工 `HostBuilder` 都要自己看）。确认没有环境变量提供程序 → **停止**，告诉用户环境变量覆盖不会生效、要先修宿主，不生成一份填了也没用的清单。
- **已知键表适不适用于这个项目**：`known-keys.md` 按框架仓现行源码整理（基线版本统一记在 framework-guide「校准基线」），`CryptoOptions`、`AppAuth`、`DisplayTimeZone`、`ThirdNetGuard` 是 2026-11 之后才进框架的，老项目的 `appsettings.json` 里没有、所用的框架版本也不读。按 known-keys.md「先判版本」核对，没有证据的键不加进清单。
- `appsettings.json` 里的注释与代码是否一致。模板文件里已知的反例：`Cors:AllowedOrigins` 的注释写「为空则允许所有来源」，代码实际是空数组不放行任何来源。以代码为准，注释里写清楚。

### 4　生成 `deploy/.env.example`

按 [env-example-format.md](references/env-example-format.md) 的格式写：按模块分组（生产必填 → 按现场可选 → Compose 部署变量），每个变量一行 `KEY=占位值`，上方注释固定六项：用途、必填 / 可选（括号里写不填的后果 / 默认行为）、对应 appsettings 键、来源位置、是否敏感、是否必须沿用旧值。**敏感值只写 `<CHANGE_ME>` / `<DB_PASSWORD>` 这类占位符**；非敏感默认值可以写默认值。必填键写成普通的赋值行，**不能注释掉**（只有可选项才写成 `#KEY=占位值`，verify 对注释掉的必填键报 `required-commented-out`）。未单独列出的键在文件末尾一段注释里逐行写「`Xxx:Yyy` 用默认值」（verify 的覆盖率靠这个认定，一行只列键、不要夹别的句子）。

多宿主（Admin + 若干 Service）时每个宿主一份：`deploy/.env.example`（Admin）、`deploy/<Service>.env.example`；文件头列出「各宿主必须一致的键」。

### 5　前端单独处理

- **构建时 vs 运行时**：Vite 的 `.env` / `.env.production` 是**构建时**注入、打进静态资源的，不是服务器运行时 `.env`。`VITE_*` 会出现在浏览器 JS 里，**不能当保密凭据**。
- 从 `frontends[].envFiles` 与 `frontends[].usages` 汇总 `VITE_*` 清单（并集），写进配置说明的「前端构建时变量」一节，逐项注明用途、哪个 mode 文件提供、是否敏感（`VITE_APP_SECRET` / `VITE_BASIC_AUTH_KEY` 这类即使打进包也要标注「会暴露在浏览器」）。
- **不要把 `VITE_*` 混进后端 `deploy/.env.example`**。前端工程已有入库的 `.env` / `.env.production` 说明时，只核对键是否一致；没有时才生成 `frontend/<工程>/.env.example`。
- 前端没有运行时 `.env` 需求时，在配置说明里明确写一句「前端无运行时环境变量，改配置需重新构建」。

### 6　旧配置对比（用户给了旧服务器配置时）

```
node <技能目录>/scripts/scan-config-usage.mjs diff <项目根> --old <旧 appsettings.json 或 .env> [--env deploy/.env.example] [--env deploy/<Service>.env.example]
```

逐键输出差异与迁移建议（`keep` 必须原样迁移 / `carry` 建议沿用 / `review` 按需 / `drop` 确认是否已废弃 / `new` 新增）。值只比形态与指纹，不回显。退出码 1 = 有「必须沿用」的键在新清单里缺失（或在新清单里只写成注释掉的赋值，行上带 `commentedOut`）——这是会让存量密文解不开的漏项，补上再交付。多宿主时把所有宿主的清单都经 `--env` 传入（不传只读 `deploy/.env.example`），否则 Service 清单里独有的必须沿用键会被当成漏项。差异表格式与话术见 [migration-diff.md](references/migration-diff.md)。旧配置交给脚本比对（上面的 `diff --old`），不要用 Read 把含密值的整份文件读进对话。

### 7　写配置说明 `docs/deployment-config.md`

按 [deployment-config-doc.md](references/deployment-config-doc.md) 模板写（固定文件名，不套交付套件的 `{类型}-{日期}` 命名）：各配置项用途表；开发与服务器配置的分工；启动加载顺序与必填项缺失的 fail-fast 行为；启动与健康检查验证建议；运维交付步骤（复制 `.env.example` 为 `.env` → 填写 → `chmod 600` → 哪些值必须从旧服务器迁移、哪些可以重新生成）。项目已有部署说明（如 `deploy/README.md`）时不重写，只在该文件里加一行指向新生成的文档，并把它缺的「必填项 / 必须沿用项」补进去。

### 8　校验与安全

```
node <技能目录>/scripts/scan-config-usage.mjs verify <项目根> [--env deploy/.env.example] [--env deploy/<Service>.env.example]
```

通过后逐项人工复核脚本查不了的：

- **忽略规则**：`.env` 必须被忽略规则盖住（git 的 `.gitignore` / SVN 的 `svn:global-ignores`，做法见 `flow-scaffold`「忽略规则」），`.env.example` 可以入库。`scan.ignore.patterns.env` 为 false 时在配置说明的交付步骤里写明要先补忽略规则；`patterns.envExample` 为 true 时（`.gitignore` 写了 `.env*` 这类通配却没取反）要加 `!.env.example`，否则清单本身进不了库。扫描只读 `.gitignore`，SVN 工程的 `svn:global-ignores` 要自己核对。
- **密钥不落别处**：提醒不要把真实密钥写进 Jenkinsfile、脚本、日志、命令历史；密钥放服务器 env 或凭据管理。
- **值里有 `$` 的坑**：Compose `env_file` 对未加引号与双引号的值做变量插值，密码里带 `$` 会被替换。在 `.env.example` 文件头写一句「含 `$` 的值用单引号包起来」，细则见 [dotnet-env-mapping.md](references/dotnet-env-mapping.md)。

### 9　零配置项目（没有运行时配置键）

纯静态站、只含前端构建产物的组件：没有 `appsettings.json`、没有 compose、没有读取环境变量的代码，`scan` 的三类来源都是空的。这时**不要为了「有一份清单」编造键**：

- `deploy/.env.example` 仍要生成——`tool-config-export` 与发布前的 `release-status` 以它为键清单，缺了会报「找不到」。三个分组各写一行「（无）」，文件头写明「本组件是纯静态站，没有运行时配置键」。
- 下游对它是空操作：`tool-config-export` 的 `gen` 不生成填写件、`check` 输出「没有配置键（零配置）」并直接通过、`handover` 不生成交接单，`release-status` 判配置就绪；**不需要填写件与交接单**，如实告诉用户「本项目没有需要交接的配置」，发布回执的「配置」一项也这么写。
- 配置说明 `docs/deployment-config.md` 可以不写；在交付说明里用一句话交代「无运行时配置，改内容需重新构建发布」。
- 组件里有任何一处读了环境变量（哪怕只有一个开关）就不算零配置，照常走第 3、4 步。

## 产出

| 产物 | 位置 | 说明 |
|---|---|---|
| `deploy/.env.example`（多宿主时另有 `deploy/<Service>.env.example`） | 入库 | 带注释的清单，敏感值全是占位符 |
| `docs/deployment-config.md` | 入库 | 配置说明；项目已有部署文档时合并进去 |
| `frontend/<工程>/.env.example` | 仅当前端没有入库的 env 说明时生成 | 构建时变量，与后端清单分开 |
| 旧配置差异表 | 对话里给出，或附在配置说明末尾 | 只比形态与指纹 |

交付时告诉用户：产物路径、必填项数量、必须沿用旧值的键、忽略规则现状、前端变量是构建时注入。

## 完成判据

- [ ] 代码读取的每个键都在 `.env.example` 里有对应项，或在「用默认值」注释里逐行注明（`verify` 的 coverage 无 missing）
- [ ] `.env.example` 里没有真实密码、密钥、连接串；没有 `VITE_*`
- [ ] 每个变量上方有注释，写明用途、必填 / 可选、是否敏感、是否必须沿用旧值；必填键是普通赋值行，没有注释掉
- [ ] 宿主配置管道已核对含环境变量提供程序
- [ ] 前端 `VITE_*` 清单与后端清单分开，并注明构建时 vs 运行时
- [ ] 给了旧配置时：差异表已出，`diff` 无 `missingKeep`
- [ ] 忽略规则已检查，`.env` 被盖住；没盖住时已写进交付步骤

## 用到的技能

| 关系 | 技能 |
|---|---|
| 配置键是什么、模板有哪些配置节（权威来源） | `framework-guide` 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「Admin 主工程 appsettings.json 配置节」与 [service-template.md](../framework-guide/references/service-template.md)「配置文件管理」 |
| 新增配置项的顺序、模板值格式、开发配置不入库 | `flow-backend`「配置文件约定」 |
| 忽略规则（git / SVN 各自机制） | `flow-scaffold` 的 [project-creation.md](../flow-scaffold/references/project-creation.md)「忽略规则」 |
| 前端 env 约定（单一 `.env` / 三模式 env 矩阵） | `framework-guide` 手册的 [web-template.md](../framework-guide/references/web-template.md)「项目根目录」「构建模式」与 [minigram-template.md](../framework-guide/references/minigram-template.md)「构建模式与 env 矩阵」 |
| 交付时引用本技能的产出 | `flow-deliver`（交付说明的「文档更新」项） |

## 参考文件

- [dotnet-env-mapping.md](references/dotnet-env-mapping.md)：环境变量名映射规则、Compose `env_file` 的取值语义（插值、引号、转义）、各种宿主的注入方式
- [known-keys.md](references/known-keys.md)：框架 / 模板已知键的部署属性——生产必填、必须沿用、交叉校验、安全提示、项目自定义键的判别
- [env-example-format.md](references/env-example-format.md)：`.env.example` 的分组与注释格式、字面示例（只有占位值）
- [migration-diff.md](references/migration-diff.md)：旧配置对比的差异表格式、迁移建议话术、必须沿用值的说明
- [deployment-config-doc.md](references/deployment-config-doc.md)：`docs/deployment-config.md` 的模板
