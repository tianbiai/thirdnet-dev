# [项目名称] 项目计划

> 用法：② 规划（`flow-plan`）把需求分解成任务清单后填本模板，落在后端 `backend/{ProjectName}.Admin/plan.md`（全栈布局下放在后端目录里；独立 Service 微服务没有同级 Admin 解决方案时，放在该 Service 解决方案根目录）。
>
> `plan.md` 平时不用每次更新，**仅当本次变更影响服务拆分 / 开发顺序 / 里程碑时**才要求同步（与 Stop 文档门同一口径）。需求细节写在 `spec.md`，这里只留要点与任务。

## 需求要点

（不超过 5 条，细节指向 spec）

1. [一句话需求]
2. …

## 模块清单

| 模块 | 涉及的端 | 一句话说明 |
|---|---|---|
| notice | 管理后台前端 + 后端 Manager 端 | 通知管理：发布 / 查看 / 撤回通知 |
| … | … | … |

## 任务清单

| 编号 | 模块 | 端 | 任务 | 依赖 | 产出文件 | 验收标准 |
|---|---|---|---|---|---|---|
| 1 | notice | 前端 | 契约五件套并冻结 → 页面 | — | `src/api/types/notice.ts`、`src/api/interfaces/notice.ts`、`src/mock/data/manager/notice.ts`、`src/mock/api/manager/notice.ts`、`src/api/modules/manager/notice.ts`、`src/views/notice/index.vue` | 类型检查通过；Mock 下页面可独立运行 |
| 2 | notice | 后端 | 实体 → 迁移 → DTO / Service / Controller → 权限 → DI → 菜单 | 1（契约冻结） | 见 `flow-backend`「产出文档」的后端八件套 | 编译零警告；Swagger 可调用 |
| 3 | notice | 测试 | 用例：端点 + 页面按钮 | 1、2 | `e2e/business/`（带测试底座时） | 可测清单逐项有用例 |

验收标准写业务级的一句话；端点级、按钮级的可测清单在 ③ 契约冻结时产出，两者不重复。

## 开发顺序与里程碑

- 服务拆分（涉及多个 Service 微服务时）：哪块业务归 Admin、哪块归哪个微服务，各自的独立数据库与共享的认证体系。
- 顺序：契约先行并冻结 → 页面与后端 → 测试 → 审查。多个模块逐个走，同一时间只有一个后端写者（后端模块共用 `Startup.cs`、`MenuSync.cs` 与 Admin 解决方案根的 `changelog.md`，并行写会互相覆盖）；上一个模块回到汇合之后，再冻结下一个的契约。
- 里程碑：M1 [ … ] / M2 [ … ]
