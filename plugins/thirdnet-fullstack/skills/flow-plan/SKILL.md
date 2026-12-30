---
name: flow-plan
description: >
  环节 2·规划。把需求变成可执行的文档：最多 3 轮澄清，写后端 spec.md、前端 spec.md 与页面规格，
  把需求分解成任务清单写进 plan.md。
  新模块、新功能、跨端改造、需求变更时用；轻量小改不进本环节，先看入口技能的任务路由；
  本环节只产出文档不动代码，编码在 flow-frontend / flow-backend。
license: MIT
metadata:
  version: "1.1.0"
  author: thirdnet
---

# 规划（环节 2）

本技能管规划环节：把一句需求变成能照着开发的文档——澄清到没有悬而未决的问题，写成两侧 `spec.md` 与页面规格，再分解成 `plan.md` 里的任务清单。下游都按这里的文档干活，所以本环节只产出文档、不动代码。接到的事该不该进本环节，先看 `thirdnet-fullstack`「任务路由」。

## 何时进入

- **新模块、新功能、跨端改造、需求变更**：从本环节进入。
- **轻量路径不进本环节**：定义见入口技能 `thirdnet-fullstack`「任务分解」末尾的轻量路径；直接交 ③ / ④，仍要先更新对应 spec 与 changelog。
- **建项（①）不走本环节**：各端模板功能固定，建项只确认参数。但建完项要新增业务模块时，回到这里。
- 单侧任务里的新模块仍要先过本环节；纯单侧的小改按轻量路径走。

## 前置条件

- **项目骨架已建**（① 建项 `flow-scaffold`）；至少后端解决方案根或 `frontend/` 下的工程已存在。
- **行为准则与澄清的通用规则**见 [shared-rules](../thirdnet-fullstack/references/shared-rules.md)：提问必须用 `AskUserQuestion`（禁止纯文字提问），问法的限制见该文件。
- **平台技术栈是固定映射，不进澄清议题**：微信小程序 / C 端移动应用 → ThirdNet 小程序模板（uni-app）；管理后台 / 用户 Web → thirdnet Vue 栈；后端 → .NET 10 微服务。总则见 `flow-frontend`「技术栈与工程判定」，不由代理或用户另行选型。
- **文档位置**：后端 `backend/{ProjectName}.Admin/` 下的 `plan.md`、`spec.md`、`changelog.md`；前端 `frontend/{子系统}/` 下的 `spec.md`、`specs/{页面名}.md`、changelog 三件套（位置表见 shared-rules）。

## 步骤

**1. 需求分析——澄清**。**判断标准**：写不出完整的 spec（功能范围、交互流程 / 数据模型、接口设计都已明确）就需要澄清；禁止直接进入编码。按下面的优先级逐轮澄清，**最多 3 轮**；超过 3 轮还有不明确的，用合理默认值填充并让用户确认。

| 轮次 | 前端优先级 | 后端优先级 | 问题示例 |
|---|---|---|---|
| 1 | 平台与范围 | 服务范围 | 目标平台？包含哪些页面 / 功能？需要哪些微服务、每个的职责？ |
| 2 | 数据与交互 | 数据与接口 | 数据来源？核心交互流程？核心数据模型？需要哪些 API 接口？ |
| 3 | 设计风格 | 架构与约束 | 有设计稿？参考风格？认证方式？缓存需求？后台任务？ |

- **至少调用一次 `AskUserQuestion` 确认平台和范围**，即使认为已经理解需求；用户已书面给出平台与范围、或需求文档已获批时视为已澄清——不问，在 spec 里注明依据。
- **框架选型不在澄清范围内**：第 1 轮澄清平台后，直接向用户**声明**将采用的固定框架，不要把「原生小程序 / Taro / 其他框架」作为选项提供；仅当用户明确反对该总则时才升级讨论。
- 新模块先与用户对齐模块名 / 实体名 / 权限前缀、字段与枚举——这些同时是后续契约的输入。
- **需求已由外部头脑风暴 / 规划技能成文并获批时**（如 superpowers 的 brainstorming）：以它为输入，澄清视为已关闭——不再调 `AskUserQuestion` 与外部的 writing-plans；只核对上一条的三项命名，有出入才问。spec 与 `plan.md` 仍按本环节模板写。

**2. 写 spec**。用模板写，写到后面两个环节不用再来问需求的程度（单侧任务只写涉及那一侧的文档；`plan.md` 位置按 shared-rules）：

| 文档 | 模板 | 谁在读 | 适用 |
|---|---|---|---|
| 后端项目级 `spec.md`（所有服务的功能、数据模型、接口设计、安全与认证、性能优化、后台任务） | [backend-spec-template](references/backend-spec-template.md) | `flow-backend` | 涉及后端 |
| 前端子项目级 `spec.md`（功能架构、技术栈、设计系统） | [frontend-spec-template](references/frontend-spec-template.md) | `flow-frontend` | 涉及前端 |
| 页面规格 `specs/{页面名}.md`，与 `.vue` 文件一一对应（业务目标、功能清单、API 接口、加载与性能、组件架构） | [page-spec-template](references/page-spec-template.md) | `flow-frontend` | 涉及前端页面 |

模板创建的项目首次进入功能开发时，后端的 `plan.md`、`changelog.md`、`spec.md` 尚未生成（建项不产出），在这里补建；前端的 `spec.md` / `specs/` 与 changelog 三件套是模板自带的，在其基础上增补，不要用空模板重建。**涉及页面时，所有页面 spec 写完，才能进入开发**。

**3. 任务分解**。按 `thirdnet-fullstack`「任务分解」的五步拆（契约先行并冻结；多个模块逐个走，同一时间只有一个后端写者）。做之前先查 `framework-guide` 手册的 [admin-template.md](../framework-guide/references/admin-template.md)「内置模块对照」与 [backend-framework.md](../framework-guide/references/backend-framework.md)：模板和框架已有的功能、类不重复做。

**4. 写进 `plan.md`**。模板见 [plan-template](references/plan-template.md)：需求要点（不超过 5 条）、模块清单（模块 / 涉及的端 / 一句话说明）、任务清单（编号 | 模块 | 端 | 任务 | 依赖 | 产出文件 | 验收标准）、开发顺序与里程碑。每条任务的验收标准写业务级的一句话；端点级、按钮级的可测清单在 ③ 契约冻结时产出，两者不重复。`plan.md` 平时不用每次更新，仅当本次变更影响服务拆分 / 开发顺序 / 里程碑时才同步（与 Stop 文档门同一口径）。

**5. 补建 changelog**。后端 `changelog.md` 不存在时按 [changelog-template](references/changelog-template.md) 建初始版本 `v0.1.0`；前端 changelog 三件套模板自带，在其基础上记条目——项目条目从 `v0.1.0` 起，续写规则见模板文件开头。

## 产出文档

| 产出 | 位置 |
|---|---|
| `plan.md` | `backend/{ProjectName}.Admin/plan.md`（独立 Service 微服务没有同级 Admin 解决方案时，放该 Service 解决方案根目录） |
| 后端 `spec.md` | `backend/{ProjectName}.Admin/spec.md`（涉及后端时） |
| 前端 `spec.md` | `frontend/{子系统}/spec.md`（涉及前端时） |
| 页面规格 | `frontend/{子系统}/specs/{页面}.md`（涉及前端页面时） |
| `changelog.md` | 涉及后端时不存在则建初始版本；位置见 shared-rules |

## 完成判据

- [ ] 澄清问题已关闭：不超过 3 轮；超出的用默认值并经用户确认；至少调用过一次 `AskUserQuestion`，或已书面澄清并在 spec 注明
- [ ] spec 已写入：涉及后端时后端 `spec.md` 已写；涉及前端时前端 `spec.md` 与涉及的每个页面 `specs/{页面名}.md` 已写
- [ ] `plan.md` 任务清单每条有端别、依赖、产出文件、验收标准
- [ ] `changelog.md` 就绪：涉及后端时后端 `changelog.md` 存在；涉及前端时三件套模板自带
- [ ] 本次只动了文档，没有写业务代码；已说明下一步加载 `flow-frontend`

## 用到的技能

- `thirdnet-fullstack`：任务分解的五步、跨端契约对照（[cross-side-contracts](../thirdnet-fullstack/references/cross-side-contracts.md)：写 spec 的接口设计时对照）。
- `framework-guide`：内置模块与框架类清单（避免重复做）。
- 下游：`flow-frontend`、`flow-backend` 读本环节的 spec 开工；骨架归 `flow-scaffold`，本环节不改。

## 下一步

→ `flow-frontend`（契约五件套并冻结）→ `flow-backend`。单侧任务直接进对应环节。需求在开发途中变了：先回到这里改 spec 与任务清单，再改代码。

## 参考文件

- [plan-template.md](references/plan-template.md)：`plan.md` 模板
- [backend-spec-template.md](references/backend-spec-template.md)：后端项目级 spec 模板
- [frontend-spec-template.md](references/frontend-spec-template.md)：前端子项目级 spec 模板
- [page-spec-template.md](references/page-spec-template.md)：页面规格模板
- [changelog-template.md](references/changelog-template.md)：两侧 changelog 合一模板（含前端 changelog 的续写规则）
