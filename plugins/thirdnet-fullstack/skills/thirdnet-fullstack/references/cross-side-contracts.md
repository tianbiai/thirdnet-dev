# 跨端契约：类型映射、RBAC 桥接、共享 API 约定与同步检查

前后端协同的对照依据集中在这里：③ 前端开发定义契约、④ 后端开发按契约实现、⑥ 审查验证与并行汇合时核对一致性，都以本文件为准。完整约定仍以两端技能为权威源（`flow-frontend` / `flow-backend` 及 `fe-api` / `be-api` / `be-auth`），用 Skill 工具加载。

## 前后端类型映射规则

前端 TypeScript 类型与后端 C# DTO 的映射关系（前端先行定义，后端跟随实现）：

### 命名映射

| 前端（TypeScript） | 后端（C# DTO，端特定带端段） | 示例（Manager 端） |
|-------------------|---------------|------|
| `{Entity}QueryParams` | `{Entity}Query{Endpoint}Map` | `NoticeQueryParams` → `NoticeQueryManagerMap` |
| `{Entity}CreateParams` | `{Entity}Create{Endpoint}Map` | `NoticeCreateParams` → `NoticeCreateManagerMap` |
| `{Entity}UpdateParams` | `{Entity}Update{Endpoint}Map` | `NoticeUpdateParams` → `NoticeUpdateManagerMap` |
| `{Entity}Item` | `{Entity}Item{Endpoint}Map` | `NoticeItem` → `NoticeItemManagerMap` |
| `{Entity}Detail` | `{Entity}Detail{Endpoint}Map` | `NoticeDetail` → `NoticeDetailManagerMap`（详情接口 `getXxxDetail()` 的返回类型；常写成 `extends {Entity}Item` 再补详情独有字段） |

> 端特定 DTO 一律带端段（`{Endpoint}` ∈ Manager/App/Cockpit/Third，以 `be-api` 为权威源）；仅 `DTOs/Shared/` 跨端共用 DTO 不带端段（`{Entity}QueryMap` 形态）。

### 字段映射

| 规则 | 说明 |
|------|------|
| **字段名保持 snake_case** | 前端定义 `snake_case` 字段名，后端 DTO 属性直接用 snake_case 命名（C# 属性名即 JSON 字段名，无需 `[JsonPropertyName]`，见 `be-api`），两端保持一致 |
| **类型对应** | `number` ← `long`、`string` ← `string`/`DateTime`（`yyyy-MM-dd HH:mm:ss`，非 ISO 8601）、`boolean` ← `bool`、`enum` ← `enum`（值完全一致） |
| **可空类型** | TypeScript `?` 可选属性 ↔ C# `?` 标记，两端保持一致 |
| **分页参数** | 前端 `PaginatedResponse<T>` ↔ 后端 `PageListInfo<List<T>>`（响应字段：`list`、`total`、`index`、`pages`，两端一致；页大小在请求 `QueryMap.page_size`，响应不重复） |
| **枚举值** | 前端 `enum` 值与后端 `[SystemDict]` 枚举值完全一致 |

### 枚举映射

前端定义枚举时，需考虑后端 `[SystemDict]` 的处理方式：

1. **后端管理的枚举**（`dict_source=0`）：下拉选项通过 `GET /api/manager/dict/options/{dict_type}` 接口动态获取，不硬编码；**业务判断**（if/switch/v-if/:disabled）用镜像后端枚举的 TS enum 成员比较，禁 `=== 0` 裸数字（`fe-dict` 场景 E；后端侧 `be-dict`「业务判断必须用枚举成员」）
2. **前端先定义的枚举**：如果前端先定义了枚举（稳定不变的选项），后端实现时需在 `[SystemDict]` 中保持相同的值

## RBAC 前后端桥接

权限系统跨越前后端三层：

### 后端层

```csharp
// Controller 方法上的权限注解
[PermissionAuthorize("sys:notice:list")]
[HttpGet("list")]
public async Task<PageListInfo<List<NoticeItemManagerMap>>> GetList([FromQuery] NoticeQueryManagerMap query)
```

### 前端层

```vue
<!-- 模板中的按钮级权限控制（接收数组，支持 OR 逻辑） -->
<el-button v-permission="['sys:notice:add']" @click="handleAdd">新增</el-button>

<!-- 组合式 API 中的权限判断 -->
<script setup lang="ts">
import { usePermission } from '@/composables/usePermission'

const { hasPermi, hasPermiOr } = usePermission()

// 编程式权限检查
const canEdit = computed(() => hasPermi('sys:notice:edit'))
// 同时具备「编辑」或「删除」之一即可显示操作按钮（OR 逻辑）
const canModify = computed(() => hasPermiOr(['sys:notice:edit', 'sys:notice:remove']))
</script>
```

### 权限字符串格式

统一格式：`{module}:{entity}:{action}`

| 组成部分 | 说明 | 示例 |
|---------|------|------|
| module | 模块前缀 | `sys`、`api`、`biz` |
| entity | 实体名称 | `user`、`role`、`notice` |
| action | 操作类型 | `list`、`query`、`add`、`edit`、`remove`；模块特例如 `resetpwd`、`kick`（用户）、`info`/`clear`（缓存）、`view-key`（API 服务）等，以控制器实际 `[PermissionAuthorize]` 为准 |

> **权限 action 以后端 `be-auth` 为权威源**（`PermissionCatalog` 启动时按 `[PermissionAuthorize]` 实际标注扫描）。注意区分两个命名空间：**权限 action** 用 `query`（详情）、`edit`（编辑）、`remove`（删除）；而前端 **URL 路由**用 `/{id}`（详情 GET）、`/update`、`/delete/{id}`（与后端 `be-api` 端点模板一致，见 `fe-api` 的 URL 命名规范）。两者不要混用——例如详情权限是 `sys:notice:query`，不是 `sys:notice:detail`。

**后端定义权限字符串 → 注册到 `PermissionCatalog` 自动同步 → 前端通过 `v-permission` 或 `usePermission()` 使用**。前端不需要硬编码权限列表，权限数据从后端 API 动态获取。

## 共享 API 约定

两侧模块技能各自独立描述这些契约（后端 `be-*` / 前端 `fe-*`），此处仅作协调要点提示：API 仅允许 GET/POST（网关限制）、字段统一 snake_case、成功响应直接返回 JSON 不做包装、认证采用 JWT（国密 SM2）+ HMAC-SM3 Basic Auth + API-Key 三 scheme：管理端浏览器登录 / 刷新走 `/api/manager/auth/public-login`、`/api/manager/auth/public-refresh`（`login` / `refresh` 保留给机对机 Basic 签名客户端），`/api/app/*` 用 `AppBasic`（应用签名）+ `AppUserPolicy`（小程序用户令牌），均非 IdentityServer。

完整约定（响应包装细节、HTTP 状态码语义、DTO `Map` 后缀规则、路由格式 `/api/{endpoint}/{module}/{action}`、认证流程等）以 `be-api`、`be-auth`、`fe-api` 等模块技能为权威源，流程与端级通用约定在 `thirdnet-fullstack:flow-backend` 与 `thirdnet-fullstack:flow-frontend`——一律用 Skill 工具加载，不要 Read 其 SKILL.md。

## 约定同步检查清单

当修改任一技能中的共享约定时，必须检查另一端的技能是否需要同步更新：

- [ ] HTTP 方法限制变更 → 检查 `be-api` 和 `fe-api`
- [ ] 字段命名规则变更 → 检查 `be-api` 的 DTO 规范（snake_case）和 `fe-api` 核心约定
- [ ] 响应格式变更 → 检查 `be-api` 和 `fe-api`
- [ ] DTO 命名后缀变更 → 检查 `be-api` 和 `fe-api` 映射规则
- [ ] 认证流程变更 → 检查 `be-auth` 和 `fe-api` 认证模块
- [ ] 需改密令牌白名单变更（后端端点加 / 去 `[AllowDuringPasswordChange]`）→ 检查 `be-auth` 白名单清单与 `fe-api` 认证模块；前端在强制改密期间只调白名单端点，后台与小程序白名单各自维护、变更须两端同步
- [ ] 权限字符串格式变更 → 检查 `be-auth` 和前端权限组件
- [ ] API 路由格式变更 → 检查 `be-api` 和 `fe-api` URL 命名规范
- [ ] 端类型（terminal）变更（新增/调整端） → 查 `fe-api`「前端按工程分端」+ `be-api`「端类型分层组织」「前后端对照」：后端单库按端分目录（Service 按业务域归档）、前端按工程分端、契约层照各工程既有布局
- [ ] 测试 → 带测试底座时，本次改动已在 `e2e/business/` 有对应用例，新增 / 变更的端点已登记进 `e2e/business/permission-matrix.mjs`（Admin 模板 0.0.81 起），并按用户确认的执行模式完成（自动修复：全量已跑绿；只测不修：报告已出、未通过项带归因与建议并注明未修复）；覆盖对账已做（`coverage` 退出码 0：未覆盖项逐条有原因与手工测试建议，`todo` 项已问用户）；`flow-test` 的测试结论（含覆盖率与未覆盖清单）写进交付说明；不带时在交付说明里写明「无测试底座，未补用例」
- [ ] 两端共用的业务规则常量 → 营业时段、时间步长、数量上限这类两端都要用的数，由接口下发（配置端点或详情响应带回），不在前后端各写一份；确实要各写一份的，有跨端用例钉住（前端按自己的常量提交、后端按自己的常量校验，两边对得上）
- [ ] 审查 / 交付前校验 → 功能开发完成后调用 `flow-review` 做全栈审查（含本清单全部条目的跨端一致性复核）；发现跨端不一致时以本文件的「前后端类型映射规则」「RBAC 前后端桥接」为对照基准

**原则**：前端先定义接口契约，后端按契约实现。当前端契约变更时，需同步检查后端实现是否匹配；当后端架构约束变更时（如网关规则），需同步检查前端约定是否需调整。
