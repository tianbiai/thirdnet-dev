# 并行模式：派发子代理的示例与回退做法

> 默认在主会话按任务清单顺序推进（见 `thirdnet-fullstack`「执行方式」）。本文件只在用户要求并行、或问怎么提速时加载；下文表格里的「推荐」说的是并行模式内部怎么选，不是对并行本身的支持。派子代理的工具名随宿主变：Claude Code 是 `Task`，ZCode 是 `Agent`，参数名相同——下面的代码块写成 `<派子代理工具>(…)`，调用时换成当前宿主的工具名。

### 何时派发子代理 vs 在主会话直接做

| 情形 | 走法 |
|------|------|
| **整段前端契约 + CRUD 页面搭建**（`flow-frontend` 步骤 1–4 全套） | 派子代理 → `frontend-developer`（**推荐**） |
| **并行里的两个前端派发**（契约 = `flow-frontend` 步骤 1；页面 = 步骤 2–4） | 派子代理 → `frontend-developer`，prompt 里写明「阶段：契约」或「阶段：页面」（见 `thirdnet-fullstack`「任务分解」与「执行方式」） |
| **整段后端模块实现**（实体/缓存/DTO/Service/Controller/权限/DI/菜单） | 派子代理 → `backend-developer`（**推荐**） |
| **单步轻量任务**（仅加一个枚举、改一个字段、加一个权限按钮） | 直接在主会话加载对应环节 / 模块技能（见下文「在主会话直接做（回退）」） |
| **需要跨端对照 / 类型映射 / 同步检查 / 协调** | 留在主上下文，不派发 |

### 派发示例（以「通知管理 notice」为例）

前端阶段派发（产出契约 + CRUD 页面，前端先行）：

```
<派子代理工具>(
  subagent_type: "frontend-developer",
  description: "通知管理模块 - 前端契约与 CRUD 页面",
  prompt: """
    模块：通知管理（notice / Notice），权限前缀 sys:notice。布局：frontend/web/。
    字段：id:number(long)、title:string、content:string、notice_type:enum(0=系统,1=业务)、
          status:enum(0=正常,1=停用)、created_by:string?、created_time:string(yyyy-MM-dd HH:mm:ss)
    分页/查询：page_index,page_size；title(模糊)、notice_type、status、date_range
    权限按钮：sys:notice:list/add/edit/remove/query
    要求：1) 按 thirdnet-fullstack:fe-api 产出 api/types/notice.ts、api/interfaces/notice.ts(INoticeApi)、mock/api/manager/notice.ts + mock/data/manager/notice.ts、api/modules/manager/notice.ts(Real+工厂)
          2) 按 thirdnet-fullstack:fe-admin + vue-best-practices（外部技能，用裸名或其所属插件的 `插件名:技能名` 前缀名，如 `vue-best-practices:vue-best-practices`）产出 src/views/notice/index.vue(复用 useCrudTable/PaginationBar/validators)
          3) 用 Mock 验证页面可独立运行  4) 返回文件清单 + INoticeApi 方法签名/URL + 类型清单(供后端实现)
  """
)
```

后端阶段派发（依据前端契约实现，跟随）：

```
<派子代理工具>(
  subagent_type: "backend-developer",
  description: "通知管理模块 - 后端实现",
  prompt: """
    模块：通知管理（notice / Notice），权限前缀 sys:notice。布局：backend/{ProjectName}.Admin/。
    前端已定义契约（前端先行，按此实现）：
      INoticeApi: getNoticeList(GET /api/manager/notice/list)、getNoticeDetail(GET /api/manager/notice/{id})、
                  createNotice(POST /api/manager/notice/create)、updateNotice(POST /api/manager/notice/update)、
                  removeNotice(POST /api/manager/notice/delete/{id})
      类型字段：（同前端子代理返回的类型清单）
    要求：1) 按 thirdnet-fullstack:flow-backend 实现 Notice 实体→(缓存按 be-cache「缓存决策」判定)→DTO/Service/NoticeManagerController→
          [PermissionAuthorize]→Startup.cs DI→菜单定义（Data/MenuSync.cs 的 BuildDefinitions，启动自动入库，不手插 t_sys_menu）
          2) DTO 字段与前端类型一一对应(snake_case + Map 后缀，端特定带端段如 NoticeItemManagerMap)，
             权限串 sys:notice:list/add/edit/remove/query
          3) API 仅 GET/POST，路由 /api/manager/notice/{action}
          4) 返回文件清单+端点路由/权限+DI 项+菜单定义+任何契约偏差
  """
)
```

并行派发（契约冻结、用户选了并行之后——**两个派发调用放在同一条消息里**，让它们同时跑）：

```
<派子代理工具>(
  subagent_type: "frontend-developer",
  description: "通知管理模块 - CRUD 页面（契约已冻结）",
  prompt: """
    阶段：页面。模块：通知管理（notice），权限前缀 sys:notice。布局：frontend/web/。
    契约已冻结，不要改：src/api/types/notice.ts、src/api/interfaces/notice.ts(INoticeApi)、
      src/api/modules/manager/notice.ts、src/mock/api/manager/notice.ts、src/mock/data/manager/notice.ts；页面规格 specs/notice.md（模板的页面规格用模块名命名，不用中文页名）
    要求：1) 按 thirdnet-fullstack:fe-admin + vue-best-practices 产出 src/views/notice/index.vue(复用 useCrudTable/PaginationBar/validators)
          2) 用 Mock 验证页面可独立运行；契约对不上页面需要就停下回报，不自己改契约
          3) 返回文件清单 + 可测清单(页面按钮 / aria-label / 权限串 / 表单校验)
  """
)

<派子代理工具>(
  subagent_type: "backend-developer",
  description: "通知管理模块 - 后端实现（并行模式）",
  prompt: """
    并行模式：契约已冻结，前端页面同时在开发。模块：通知管理（notice / Notice），权限前缀 sys:notice。
    布局：backend/{ProjectName}.Admin/。按以下契约实现，偏差只回报不擅自改：
      INoticeApi: （同串行派发）
      类型字段：（同前端契约冻结时的类型清单）
      可测清单草案：list 未授 sys:notice:list → 403；create 的 title 必填、最长 100；notice_type 只收 0 / 1；…
    要求：（同串行派发）返回文件清单 + 端点路由/权限 + DI 项 + 菜单定义 + 可测清单(逐项对照草案标出差异)
  """
)
```

### 在主会话直接做（回退）

对于**单步轻量任务**，或不派子代理、直接在主会话里按阶段技能做的场景（默认做法），用 Skill 工具加载对应技能后直接做：

- 整段后端工作 → 委派 `thirdnet-fullstack:flow-backend`
- 整段前端工作 → 委派 `thirdnet-fullstack:flow-frontend`
- 具体模块技能（如仅加权限注解、仅改一个 DTO 字段）→ 直接委派对应模块技能（`thirdnet-fullstack:be-api` / `thirdnet-fullstack:be-data` / `thirdnet-fullstack:fe-api` / `vue-best-practices`（外部）等）

各环节的步骤与「用到的技能」见 `flow-frontend` / `flow-backend`（用 Skill 工具加载）。子代理派发与在主会话直接做产出的代码一致——区别仅在执行上下文与摘要回报方式。

### 并行中一个子代理失败后的回退

护栏与汇合规则见入口技能「执行方式」（不并行重试；没做完的一侧改在主会话或单个子代理里串行完成）。补齐时：

- 先看失败一侧留下了什么：做完的部分保留复用，只补没做完的。
- 契约仍是冻结的那一份，不重新冻结；汇合时发现它被改过，按入口技能「汇合做三件事」处理，不自行还原。
