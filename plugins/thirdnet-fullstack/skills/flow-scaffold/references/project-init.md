# 新建项目初始化流程（project-init）

> 本文件是 `flow-scaffold` 技能的前端初始化参考：新建项目时在 `frontend/` 下建管理后台与小程序工程，用 Read 打开，按步骤执行。核心规则（两类前端都必须用模板创建、步骤完成前禁写业务代码）以 SKILL.md 为准。

**前置判断——按项目类型选择初始化路径**：

| 项目类型 | 初始化方式 | 说明 |
|----------|-----------|------|
| 管理后台 Web（Admin） | **按 [web-creation](web-creation.md) 创建**，使用 `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin`（在 `frontend/` 目录内执行、项目名传 `web`；registry 地址唯一来源见 framework-guide 的 [registries.md](../../framework-guide/references/registries.md)，默认内网） | 模板已实现完整后台功能（用户/角色/菜单/权限等），采用真实 API + Mock 数据并行模式，禁止手动搭建 |
| 用户端 / 小程序（Client / Minigram） | **按 [minigram-creation](minigram-creation.md) 创建**，使用 `npm exec --registry <NPM_REGISTRY> -- create-thirdnet-uniapp`（在 `frontend/` 目录内执行、项目名传 `minigram`；可用 `--brand <应用名>`、`--api-target <URL>`） | **ThirdNet 小程序模板**（uni-app：Vue 3.4 + Vite 5 + Pinia 2，见 `flow-frontend`「技术栈与工程判定」）：预置登录、首页门户、埋点 SDK、双主题，面向 C 端用户的移动端项目（H5 + 微信小程序双端编译）；禁止用官方脚手架或手动搭建 |

**判断依据**：如果项目需要登录认证、RBAC 权限管理、后台菜单管理等管理后台特征，则为 Admin 类型；面向终端用户的移动应用（无论 H5 还是小程序）均为用户端，**框架锁定 ThirdNet 小程序模板（uni-app），禁止原生小程序 / Taro / mpvue 等任何其他方案**。API 后端一律 .NET 栈，建项步骤见 [project-creation](project-creation.md)。

两类工程都由模板命令在 `frontend/` 目录内直接创建，**不要再手动 `npm create` / `degit`**。模板已自带 changelog 三件套（Web 在 `public/`、小程序在 `src/static/`）、`spec.md` 与页面级 `specs/`，创建后在其基础上增补。

新建项目时 `frontend/` 不存在，**严格按以下步骤顺序执行**（第 1–2 步是建项；第 3–5 步归 ② 规划 `flow-plan` 与 ③ 前端开发 `flow-frontend`）：

1. **创建顶层目录**：在工作区根目录创建 `frontend/` 文件夹（模板命令以 `web` / `minigram` 为项目名在其内创建子目录；目标目录已存在时命令会直接报错，勿预建空的项目目录）
2. **初始化项目**：按上表打开对应参考文件执行模板安装（管理后台 → web-creation.md；小程序 → minigram-creation.md），安装后按其中的「安装后验证清单」逐项核对
3. **补充子项目级 spec.md**：模板已带 `spec.md`——阅读后按 [frontend-spec-template](../../flow-plan/references/frontend-spec-template.md) 的框架补本项目的业务范围
4. **生成页面级 specs**：为每个新增页面创建 `specs/{页面名}.md`（读取 [page-spec-template](../../flow-plan/references/page-spec-template.md)）
5. **开始编码**：所有文档就绪后，按 spec 逐页实现

**关键**：步骤 1-2（建项）与步骤 3-4（② 规划补文档）完成前，禁止编写任何业务代码。`frontend/` 目录必须在第一步创建，不可延后。

## changelog 三件套的位置（模板已自带）

| 文件          | Web 应用                 | 小程序应用                    | 读取                                                               |
| ------------- | ------------------------ | ----------------------------- | ------------------------------------------------------------------ |
| changelog.md  | `public/changelog.md`    | `src/static/changelog.md`     | [changelog-template](../../flow-plan/references/changelog-template.md)                        |
| viewer.html   | `public/viewer.html`     | `src/static/viewer.html`      | [markdown-viewer](markdown-viewer.md)                              |
| marked.min.js | `public/marked.min.js`   | `src/static/marked.min.js`    | [marked-js-setup](marked-js-setup.md)                              |

仅在模板文件缺失或损坏时，才按上表的参考文件重新生成到目标路径。
