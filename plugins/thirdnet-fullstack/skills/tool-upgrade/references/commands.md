# 命令参考（`commands.md`）

`tool-upgrade` 技能的完整命令与 flag 参考。

所有命令默认用**内网**源；内网不通换**外网**（NuGet / npm 的内外网地址与 npm 外网端口差异以 [`registries.md`](../../framework-guide/references/registries.md) 为唯一源，本文件不重复罗列）。

> **责任模型（现行）**：升级由 AI 主导——工具**只出对比素材与清单**（`check` / `diff` / `export-merge` / `init-manifest`，后端另有 `init-config`），AI 自己用 Edit/Write 改项目文件。两端 CLI 都**没有**落盘套用类命令（旧文档里的 `apply` / `import-merge` / `merge-workdir` 已移除）。

---

## 后端 `thirdnet-migrate`（dotnet 全局工具）

安装：`dotnet tool install -g ThirdNet.Migrate --add-source <源>`。命令在**要升级的项目根目录**（`.slnx` 所在处）运行。

### 命令

| 命令 | 作用 | AI 主导模式 |
|---|---|---|
| `check` | 查询模板是否有更新版本，报告当前清单状态 | ✅ 主用 |
| `diff` | 预览用户项目与最新模板的差异（按 6 态分组 + 每文件建议），不改动文件 | ✅ 主用（AI 判定主输入） |
| `export-merge` | 把 Conflict 文件导出为对比素材（3-way：base/mine/theirs + meta），供 AI 读。没有待合并的冲突文件时退出码为 2——不是失败，其余直接依据 `diff` 结果改文件 | ✅ 主用（取 3-way 素材） |
| `init-manifest` | 以目标模板（默认最新，`-v` 指定）为基线生成/重建 `.template-manifest.json`（不动业务文件，也不改 `.template-version.json`） | ✅ 仅升级收尾：文件全部落地后重算清单；`diff` 与合并之间禁止跑 |
| `init-config` | 按自动识别结果写出 `.thirdnet-migrate.json` 配置模板（多实例项目） | ✅ 按需 |

> 提示：`diff` 的输出是 Phase 4 **AI 影响分析的主要输入之一**（覆盖 take-template 的 `UpstreamOnly`/`Added`）。建议保留 Phase 1 的 diff 文本供分析复用——AI 改完文件后再跑 `diff` 会把这些显示成已解决，丢失"模板改了什么"的信息。

### 通用选项

| 选项 | 默认 | 作用 |
|---|---|---|
| `-p, --project <path>` | 当前目录 | 用户项目路径 |
| `-s, --source <url>` | 包内默认值（内网地址，见 registries.md） | NuGet 源；内网不通换外网地址 |
| `-v, --version <ver>` | 查询最新 | 目标模板版本号 |
| `--nupkg <path>` | — | 用本地模板 nupkg（离线模式，跳过查询/下载；`diff` / `export-merge` / `init-manifest` 可用）。**只用于单实例模式**（Migrate 0.0.34 起）：多实例下带它直接报错退出，`check` / `init-config` 也不接受（0.0.33 及更早是多实例下被忽略、照常联网） |
| `--base-nupkg <path>` | — | 用本地旧模板基线 nupkg（离线 3-way 基线；缺则降级 2-way）。适用范围与报错同 `--nupkg`（`init-manifest` 也接受） |
| `-o, --output <dir>` | `./.thirdnet-merge-work` | export-merge 工作目录 |

**多实例选项**（共享根：1 个 Admin + N 个 Service + 共享 Tools）：

| 选项 | 作用 |
|---|---|
| `--config <path>` | 指定 `.thirdnet-migrate.json`（默认 `<project>/.thirdnet-migrate.json`） |
| `--admin <path>` / `--admin-prefix <prefix>` | 覆盖 Admin 实例路径 / 前缀（= Service 的 `ADMIN_NAME`） |
| `--tools <path>` / `--no-tools` | 覆盖 Tools 路径 / 跳过 Tools diff |
| `--service <name=path>` | 声明一个 Service（可重复；出现任意一个即权威清单） |
| `--instance <name>` | 仅处理指定实例（可重复） |

---

## 前端 `create-thirdnet-admin`（npx）

前端无持久安装：`npx create-thirdnet-admin@latest <cmd> --registry <npm源>` 每次拉最新（`<npm源>` 见 [registries.md](../../framework-guide/references/registries.md)）。升级子命令**必须在管理后台项目根目录**（`frontend/web/`）运行；生成的项目不带 `.npmrc`，所以 `--registry` 显式带在子命令之后——CLI 只解析子命令之后的参数，写在包名之前的 `--registry` 只告诉 npx 去哪拉 CLI 本身，不会传给 CLI。

### 升级子命令

| 子命令 | 作用 | AI 主导模式 |
|---|---|---|
| `check` | 检查是否有模板更新 | ✅ 主用 |
| `diff` | 预览模板变更（不改文件） | ✅ 主用 |
| `export-merge` | 导出冲突文件为对比素材（3-way），供 AI 读。没有待合并的文件时退出码为 2——不是失败，其余差异依据 `diff` 结果直接改项目文件 | ✅ 主用 |

当前 CLI 只有这三个子命令；旧文档里的 `apply` / `import-merge` / `merge-workdir` 已移除——升级由 AI 直接改文件。

### 选项

| 选项 | 默认 | 作用 |
|---|---|---|
| `--registry <url>` | 包内默认值（内网地址，见 registries.md） | npm registry；**写在子命令之后**（如 `diff --registry <url>`），内网不通换外网地址；包名之前的 `--registry` 归 npx，不会传给 CLI |
| `--version <ver>` | 最新 | 指定目标版本 |
| `-o, --output <dir>` | `./.thirdnet-merge-work` | export-merge 工作目录 |
| `--include-override` | — | export-merge 纳入品牌 override 文件（`index.html`、`package.json`、`vite.config.ts`、`.env`、`src/config/brand.ts`）；默认跳过。**推荐默认带上**——配合 brand-merge 规则，brand 文件由 AI 合并而非交人工 |
| `-h, --help` | — | 显示帮助 |

---

## 前端 `create-thirdnet-uniapp`（npx，小程序）

与 `create-thirdnet-admin` 同构：`npx create-thirdnet-uniapp@latest <cmd> --registry <npm源>`（`<npm源>` 见 [registries.md](../../framework-guide/references/registries.md)）。**必须在小程序项目根目录 `frontend/minigram/` 运行**：读取 `.template-version.json`，其 `templateIdentity` 须为 `ThirdNet.Uniapp.Minigram`（拿别的模板生成的项目来跑，三个子命令都会在联网前报「项目模板标识不匹配」）。

```bash
cd frontend/minigram
npx create-thirdnet-uniapp@latest check --registry <npm源>
npx create-thirdnet-uniapp@latest diff --registry <npm源>
npx create-thirdnet-uniapp@latest export-merge -o ./.tw --include-override --registry <npm源>
```

### 升级子命令

| 子命令 | 作用 | AI 主导模式 |
|---|---|---|
| `check` | 检查是否有模板更新 | ✅ 主用 |
| `diff` | 预览模板变更（不改文件） | ✅ 主用 |
| `export-merge` | 导出冲突文件为 3-way 素材，供 AI 读后直接改项目文件 | ✅ 主用 |

### 选项

| 选项 | 默认 | 作用 |
|---|---|---|
| `--registry <url>` | 包内默认值（内网地址，见 registries.md） | npm registry；**写在子命令之后**（如 `diff --registry <url>`），内网不通换外网地址；包名之前的 `--registry` 归 npx，不会传给 CLI |
| `--version <ver>` | 最新 | 指定目标版本 |
| `-o, --output <dir>` | `./.thirdnet-merge-work` | export-merge 工作目录 |
| `--include-override` | — | 纳入 override 文件：`package.json`、`src/pages.json`、`src/manifest.json`、`src/config/brand.ts`。**小程序建议默认带上**——`pages.json` 每个项目都会改 |
| `-h, --help` | — | 显示帮助 |

对比时自动跳过 `node_modules/`、`dist/`、`__tests__/`、`package-lock.json`、`*.local`（如 `.env.local`）与 `.template-version.json`；`.env` / `.env.development` / `.env.prototype` / `.env.production` 参与对比（创建时的 `--api-target` 会按 `.template-version.json` 里记录的参数回填后再比）。

---

## 6 态分类详解

每个被对比的文件归为下列之一——**6 态是 AI 全量判定的输入，AI 可覆盖其默认动作**（见 SKILL.md Phase 2）：

| 态 | 含义 | 工具默认动作（AI 可覆盖） | 进 export-merge？ |
|---|---|---|---|
| `Unchanged` | 用户文件 == 新模板（无变化） | — | 否 |
| `Added` | 模板新增（用户项目无此文件） | 新增进来 | 否（AI 据 diff 处理） |
| `Deleted` | 旧基线/清单有、新模板已删、用户仍保留 | **永不删除**，仅提示 | 否（AI flag-human，不删） |
| `UpstreamOnly` 🔄 | 用户未改 + 模板改了 | 自动套用模板版（AI 可改判 take-template / merge / flag-with-plan / flag-human） | 否 |
| `UserOnly` 🔒 | 用户改了 + 模板未改 | 保留用户版 | 否（业务代码安全） |
| `Conflict` ⚠️ | 用户改了 + 模板也改了 | 保留（AI 合并；影响流程时 flag-with-plan） | **是** —— 只有这类进 workdir |

> 关键：`export-merge` 只导出 `Conflict` 态（+ brand 需 `--include-override`）。非冲突的 `UpstreamOnly`/`Added` 不进 workdir，AI 据 `diff` 输出判定与处理。6 态是 AI 判定的**起点**，不是终判——AI 发现有破坏性可把 `UpstreamOnly` 改判为 `merge`/`flag-with-plan`/`flag-human`；Conflict 影响当前流程时改判 `flag-with-plan`（不强行合并）。判定纪律见 `merge-protocol.md`。

前端命名略有不同：冲突条件为"文件已修改 **且** 用户也改过"，语义同 `Conflict`。

## 离线模式

无内/外网访问时，用本地 nupkg 跳过查询与下载：

```bash
thirdnet-migrate diff   --nupkg ./ThirdNet.Admin.Template.0.0.24.nupkg
thirdnet-migrate diff   --nupkg ./New.nupkg --base-nupkg ./Old.nupkg   # 离线 3-way 基线
thirdnet-migrate export-merge --nupkg ./New.nupkg --base-nupkg ./Old.nupkg -o ./.tw
```

`--base-nupkg` 提供"旧模板基线"以启用 3-way；缺它则相关 unit 降级为 2-way（AI 仍尽力合并，结果在报告里至少标 🟡 提示 review）。前端 CLI（`create-thirdnet-admin` / `create-thirdnet-uniapp`）没有离线模式：最新版与基线版模板都从 registry 下载，离线时无法对比。多实例项目（解决方案根下有 Service 实例）走不了离线模式：Migrate 0.0.34 起带这两个参数直接报错退出（各实例从 NuGet 源取模板，源不通用 `--source` 指过去；0.0.33 及更早是多实例下被忽略、照常联网）。单 / 多实例的分界是「发现 Service 实例就走多实例」：`-p` 指向单个 Service 项目会被拒绝并提示改用共享根。
