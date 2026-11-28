# 项目结构（project-structure）

> 本文件是 `frontend-workflow` 技能的目录结构参考：编码前确认文件落点、或结构检查发现布局偏差时用 Read 打开。骨架规则以 SKILL.md「项目结构」摘要为准。

前端项目统一创建在工作区根目录的 `frontend/` 文件夹下，两个工程都由模板生成、各有一套既有布局（以模板实际为准）：

```
frontend/
├── web/                          # 管理后台（create-thirdnet-admin：Element Plus）
│   ├── .template-version.json
│   ├── spec.md / specs/
│   ├── public/                   # changelog.md + viewer.html + marked.min.js
│   └── src/
│       ├── config/index.ts       # MOCK_ENABLED、API_BASE_URL、AUTH_CLIENT_ID、LOGIN_SCOPE
│       ├── views/                # system/ api/ app/ …
│       ├── components/           # HelpBubble、PaginationBar、RichTextEditor …
│       ├── composables/  stores/  router/  styles/  utils/
│       ├── api/
│       │   ├── types/            # common.ts / enums.ts + {module}.ts
│       │   ├── interfaces/{module}.ts
│       │   ├── adapter.ts / adapter.web.ts / request.ts
│       │   └── modules/
│       │       └── manager/{module}.ts   # Real{Module}Api + 工厂 + 单例（收在 manager/ 子目录）
│       └── mock/
│           ├── api/manager/{module}.ts
│           └── data/manager/{module}.ts
└── minigram/                     # 小程序（create-thirdnet-uniapp：uni-app，H5 + 微信小程序双端编译）
    ├── .template-version.json
    ├── spec.md / specs/
    └── src/
        ├── env.ts                # API_TARGET、APP_KEY、APP_SECRET、MOCK_ENABLED
        ├── manifest.json         # uni-app 应用配置
        ├── pages.json            # 路由注册 + tabBar（无 vue-router）
        ├── pages/                # index login apps mine webview announcement doc + 业务页面
        ├── static/               # changelog.md + viewer.html + marked.min.js
        ├── tracker/  bootstrap/  # 埋点 SDK + pageTitles / 启动认证时序
        ├── config/               # brand、helpTexts、webviewAllowlist、version
        ├── composables/  stores/  styles/  utils/
        ├── api/
        │   ├── types/{entity}.ts
        │   ├── interfaces/{entity}Api.ts
        │   ├── adapter.ts / adapter.uni.ts / request.ts
        │   └── modules/{entity}Api.ts
        └── mock/
            ├── api/{entity}Api.ts
            └── data/{entity}.ts
```

小程序的完整目录树、内置模块职责与导出清单见 [minigram-template-structure](../../uniapp-template-setup/references/minigram-template-structure.md)。

## 结构适配

两个工程的契约层落点不同是历史约定（web 收在 `manager/` 子目录、文件名 `{module}.ts`；小程序扁平、契约与实现层用 `{entity}Api.ts`、types 与 mock-data 层用 `{entity}.ts`），**新模块照同工程邻近模块的落点**，不要互相改名。除此之外若项目出现其他结构偏差，记录在项目的 spec.md 中。
