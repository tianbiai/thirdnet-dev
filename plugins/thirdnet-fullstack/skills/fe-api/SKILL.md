---
name: fe-api
description: >
  ThirdNet 前端契约层规则：接口契约+策略工厂（I{Entity}Api、Real/Mock 可互换、createXxxApi）、五件套落点、URL、DTO 命名、Mock 生产剥离、认证模块，附代码审查清单。
  在 ThirdNet 模板工程里写或改契约层（src/api/、src/mock/ 的类型、IXxxApi、Real/Mock 实现、工厂、请求适配器）时用。
  只管前端契约层：后端接口归 be-api，字典字段归 fe-dict，页面调用归 fe-admin/fe-miniapp，工程目录、env 在 framework-guide。
license: MIT
metadata:
  version: "2.8.3"
  author: thirdnet
---

# 前端 API 接口 TypeScript 规范（策略工厂模式）

## 适用范围

> **兼容性**：Vue 3 + TypeScript + Vite 项目，支持 Web（Element Plus）和小程序（ThirdNet 小程序模板 uni-app，发布为微信小程序 mp-weixin 与 H5）。**前端按工程分端**（`frontend/web/` 管理后台、`frontend/minigram/` 小程序是独立工程），每个工程的契约层照自己的既有布局落点（web 在 `manager/` 子目录，小程序用 `{entity}Api.ts` 命名）——详见「前端按工程分端」。

> **适用范围**：本规范仅适用于 ThirdNet 模板生成的项目（工程根目录有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的项目。非 ThirdNet 项目不套用「仅 GET/POST」「必须策略工厂 + 五件套」等强制约定，按项目自身既定约定执行。

- 只管前端 `src/api/`、`src/mock/` 的 TypeScript 契约层（IXxxApi / 类型 / Real / Mock / 工厂）；"接口 / API / DTO"落在后端 C#（Controller / Service / DTO）时归 `be-api`。
- 覆盖：契约层的核心约定、按工程分端的落点（管理后台 `frontend/web/` 与小程序 `frontend/minigram/` 两套既有布局）、五个文件的职责与创建步骤、URL 与 DTO 命名、Mock 开关与生产构建剥离、认证模块。
- 不在这里：两个工程的完整目录树、env 文件与构建模式——在 `framework-guide` 手册；字典字段的选项来源与业务判断——在 `fe-dict`；页面怎么调用模块（CRUD 页统一 `useCrudTable`）——在 `fe-admin` / `fe-miniapp`；本地覆盖文件的写法——在 `flow-scaffold`。

API 层采用**接口契约的策略工厂模式**——组合策略（`IXxxApi` + Real/Mock 可互换）、简单工厂（`createXxxApi` 按 `MOCK_ENABLED` 选实例）、适配器（Real/Mock 适配 HTTP 与本地数据）三种设计模式：通过 TypeScript 接口定义 API 契约，工厂函数根据 `.env` 配置自动选择 Real 或 Mock 实例。每个模块的职责拆分到独立文件：类型定义、接口契约、真实实现、Mock 数据、Mock 实现各占一个文件；完整约定与示例见下方「文件职责分离」与「创建步骤」。

## 核心约定

来自后端架构和网关限制，不可违反：

1. **仅 GET / POST**：网关限制，不使用 PUT/DELETE/PATCH。禁止在 request.ts 中导出 PUT/DELETE/PATCH 的便捷方法。adapter 的 `RequestConfig.method` 应限定为 `'GET' | 'POST'`
2. **字段名强制 snake_case**：所有 API 入参、出参、Mock 数据的字段名必须使用 `snake_case`（如 `order_id`、`created_at`、`user_name`），与后端 DTO 保持一致，**禁止使用 camelCase**
3. **响应无包装**：成功直接返回实体 JSON 或 `PaginatedResponse<T>`，不用 `{ code, message, data }` 包装
4. **错误走 HTTP 状态码**：通过 401/403/404/500 等区分错误
5. **API 与 Mock 文件对应**：`api/modules/` 下的模块文件对应 `mock/api/` 的 Mock 实现 + `mock/data/` 的 Mock 数据（落点与命名照同工程邻近模块，见「前端按工程分端」；端由工程本身决定）
6. **全面 TypeScript**：所有前端代码必须使用 `.ts` 扩展名，Vue 组件必须使用 `<script setup lang="ts">`
7. **TS 枚举的两种合法用途**：(a) **纯前端常量**（不来自后端字典、不会由运营改动）；(b) **镜像后端枚举字典供业务判断**——枚举字典（`dict_source=0`，int）字段参与 `if`/`switch`/三元/`v-if`/`:disabled` 等分支判断时，定义数值与后端 `[EnumMeta]` 一致的镜像 TS enum，判断写枚举成员，**禁止 `=== 0` 裸数字**。两种用途每个成员都加 JSDoc，禁止 union type / const object 替代。**纯展示/提交/筛选的后端字典字段仍不定义 TS enum**：枚举字典下拉走 `useDict(dictType)`、显示走后端 `*_label`、提交 number；自定义字典（`dict_source=1`，string）走 `dictApi.getDictDataByType`、提交 string，类型直接用 `number`/`string`，且自定义字典值**不参与**业务分支判断。详见 `fe-dict` 技能（场景 E）

## 前端按工程分端（按模板既有布局）

前端工程本身就按端拆分：`frontend/web/` 是管理后台工程、`frontend/minigram/` 是小程序工程，各自只服务一个端。**工程即端**——契约层不需要再按端建目录；但两个模板的落点是历史形成的，彼此并不相同：web 的模块收在 `manager/` 子目录、文件名 `{module}.ts`；小程序是扁平目录、文件名带 `Api` 后缀。

**规则一句话：新模块照同工程邻近模块的落点与命名。** 不要把小程序文件改名成 web 的样子，也不要在 web 里新建 `api/modules/xxx.ts` 这种不在 `manager/` 下的模块（插件的五件套配套检查按这两套布局核对）。

这与后端不同：后端是**单代码库服务所有端**，用 `Controllers/Manager/`、`Controllers/App/` 分目录隔离不同端的权限与字段（见 `be-api`「端类型分层组织」）。前端既已按工程物理隔离，工程内再按端分组就是冗余。

### 工程 ↔ 端 ↔ URL 前缀 对照

| 前端工程 | 服务端 | URL 前缀（后端真实路由） |
|---|---|---|
| `frontend/web/`（管理后台） | Manager（管理端） | `/api/manager/...` |
| `frontend/minigram/`（小程序 / H5） | App（用户端） | `/api/app/...` |
| `frontend/cockpit/`（驾驶舱，按需） | Cockpit（驾驶舱） | `/api/cockpit/...` |
| （第三方对接通常无前端工程） | Third（第三方） | `/api/third/...` |

URL 前缀里的端段（官方命名端 `manager`/`app`/`cockpit`/`third`，`cockpit` 按需）来自后端路由，**由工程所属端决定，是工程级常量**——同一工程内所有模块共用一个前缀，不是逐模块选择的目录维度。Real 实现里直接写死本工程的前缀即可（如 admin 工程写 `/api/manager/...`）。

### 工程内目录（两套既有布局）

| 层 | web（`frontend/web/`，服务 Manager 端） | 小程序（`frontend/minigram/`，服务 App 端） |
|---|---|---|
| 接口契约 `I{Entity}Api` | `api/interfaces/{m}.ts` | `api/interfaces/{e}Api.ts` |
| Real 实现 + 工厂 + 单例 | `api/modules/manager/{m}.ts` | `api/modules/{e}Api.ts` |
| Mock 实现 | `mock/api/manager/{m}.ts` | `mock/api/{e}Api.ts` |
| Mock 数据 | `mock/data/manager/{m}.ts` | `mock/data/{e}.ts` |
| 类型定义（DTO / 枚举） | `api/types/{m}.ts` | `api/types/{e}.ts` |
| 通用基础类型 | `api/types/common.ts`、`api/types/enums.ts` | `api/types/common.ts` |

小程序的层间命名差异是既有历史约定：types / mock-data 层用 `{entity}.ts`，契约与实现层用 `{entity}Api.ts`（如 `api/types/home.ts` ↔ `api/interfaces/homeApi.ts`），不再统一。web 的 `mock/api/helpers.ts` 是 Mock 公共辅助，不属于任何模块。

### 其他工程与多端工程

不是由两个模板新建的工程（或确属多端的工程，如同时含 app + manager 模块的原型中心）：契约层布局照 web / 小程序两套既有约定择一，需要区分端时在 `api/`、`mock/` 下按端建子目录；不要新造第三种命名。

> **端 ≠ 构建目标**：「端」描述这段 API 服务谁（由工程决定）；「构建目标」描述跑在什么平台（`adapter.web.ts` 跑 Web / `adapter.uni.ts` 跑小程序发布为 `mp-weixin`，靠适配器切换）。两者正交：小程序工程（App 端）的模块既能跑 H5 也能跑小程序，与端无关。

## 文件职责分离

每个 API 模块由 5 个文件组成，各司其职（落点照所在工程的既有布局，不按端再分组）：

| 文件 | 职责 | 内容 |
|------|------|------|
| `api/types/{module}.ts` | 类型定义 | 枚举 + 出入参 interface |
| `api/interfaces/{module}.ts` | 接口契约 | `IXxxApi` 接口定义 |
| `api/modules/{module}.ts` | 真实实现 | `RealXxxApi` + 工厂函数 + 单例 |
| `mock/api/{module}.ts` | Mock 实现 | `MockXxxApi` 类（从 mock/data/ 取数据） |
| `mock/data/{module}.ts` | Mock 数据 | 纯数据导出 |

## 目录结构

两个工程的完整目录树（`config/`、`adapter*.ts`、`request.ts` 等基础文件的位置）在 `framework-guide` 手册的 [web-template.md](../framework-guide/references/web-template.md)「src/ 目录结构」与 [minigram-template.md](../framework-guide/references/minigram-template.md)「目录树」；契约层五个文件的落点见上文「前端按工程分端 → 工程内目录」，本技能不再重复画树。

## 创建步骤

### 步骤 1：基础类型 + 枚举

**基础类型**（`src/api/types/common.ts`）：

```typescript
interface PaginationParams { page_index: number; page_size: number }

interface PaginatedResponse<T> { total: number; list: T[]; index?: number; pages?: number }

interface RequestConfig<TData = unknown> {
  /** 请求 URL 路径（相对于 baseURL）。Admin 模板约定写完整前缀，如 /api/manager/user/list */
  url: string
  method: 'GET' | 'POST'
  /** 请求体：普通对象，或 FormData（文件上传，管理后台工程） */
  data?: TData | FormData
  /**
   * URL 查询参数。管理后台工程用 object 而不是 Record<string, unknown>：各模块的 XxxQueryParams 多数是 interface，
   * interface 没有隐式索引签名，赋给 Record<string, unknown> 会报 TS2322
   */
  params?: object
  /** 自定义请求头（如 Basic 认证头），与默认头合并 */
  headers?: Record<string, string>
  /**
   * 跳过 401 时的 token 自动刷新流程。
   * 登录 / 刷新接口（凭据错误也是 401）必须设 true，否则会陷入「刷新 → 再 401 → 再刷新」死循环。
   */
  skipAuthRefresh?: boolean
  /** 响应类型：缺省 / 'json' 解析为 JSON；'blob' 用于二进制下载（此时 <TResponse> 为 Blob） */
  responseType?: 'json' | 'blob'
  /** 静默失败：适配层不弹错误提示，由调用方自行处理（进页即调的辅助数据、轮询、已自行提示的场景） */
  silent?: boolean
}
```

> 以上是管理后台工程（web）`common.ts` 的现行类型。小程序工程的 `RequestConfig` 是 `data?: TData`、`params?: Record<string, unknown>`、`silent?: boolean`，没有 `responseType`，另导出 `ApiError { status, message, code? }`（`code` 是后端 `WebApiException` 的 `error`，如 `captcha_required`，由 `adapter.uni.ts` 在 `statusCode >= 400` 时抛出）。web 没有 `ApiError` 类型：适配器抛的是原始 axios 错误，提示文案取自响应体的 `message` / `error_description`。

> **日期时间是字符串**：框架输出进程本地时间 `yyyy-MM-dd HH:mm:ss`（不是 ISO 8601，没有时区后缀）。展示直接用字符串；要做时间运算或比较，先与后端约定时区口径，不要按 UTC 解析。

**枚举规范**：命名格式 `{Entity}{Property}Enum`，每个成员加 JSDoc。何时用 enum 见核心约定 #7（纯前端常量，或业务判断用的后端枚举镜像——数值与后端一致；纯展示字典字段直接 `number`/`string`，详见 `fe-dict` 场景 E）。通用枚举放 `api/types/enums.ts`，模块专属放 `api/types/{module}.ts`。完整枚举示例见下方 3.1。

### 步骤 2：请求适配器

适配器层实现双平台统一，业务代码只调用 `request<T>()`。Mock 拦截不在适配器层，由策略模式在 API 模块层面处理。`adapter.ts` 定义 `RequestAdapter { request<TResponse>(config): Promise<TResponse> }`，`adapter.web.ts` 用 Axios、`adapter.uni.ts` 用 uni.request 实现；401 单飞刷新，刷新失败时只在凭据被服务端明确否定（刷新接口 4xx，408 / 429 除外）才清令牌回登录页，无响应 / 5xx / 408 / 429 这类临时故障保留令牌只提示（小程序端被否定时先尝试会话自动恢复）；uniapp 需手动拼 GET query string。

小程序模板的完整实现见 `frontend/minigram/src/api/adapter.uni.ts`；要点与双平台 `request.ts` 导出方式见 [adapter-implementation.md](references/adapter-implementation.md)，当实现/修改适配器或排查双平台请求问题时再读。

### 步骤 3：创建模块文件（5 个文件）

以**管理后台工程（web）**的 `order` 模块为例，按顺序创建 5 个文件（web 布局：模块收在 `manager/` 子目录、文件名 `{module}.ts`）。换到小程序工程时落点与命名按下表换，URL 前缀改 `/api/app/...`，且业务端点一律 POST + JSON body（见下方「URL 命名规范」）。

| 文件 | web（本文示例） | 小程序（`frontend/minigram/`） |
|---|---|---|
| 类型定义 | `api/types/order.ts` | `api/types/order.ts` |
| 接口契约 | `api/interfaces/order.ts` | `api/interfaces/orderApi.ts` |
| Real + 工厂 | `api/modules/manager/order.ts` | `api/modules/orderApi.ts` |
| Mock 数据 | `mock/data/manager/order.ts` | `mock/data/order.ts` |
| Mock 实现 | `mock/api/manager/order.ts` | `mock/api/orderApi.ts` |
| Mock 开关来源 | `@/config`（`MOCK_ENABLED`） | `@/env`（`MOCK_ENABLED`） |

#### URL 命名规范

| 操作 | URL 模式 | 方法 |
|------|---------|------|
| 列表 | `/api/{endpoint}/{module}/list` | GET |
| 详情 | `/api/{endpoint}/{module}/{id}` | GET（id 为路径段，与后端 `[HttpGet("{id}")]` 一致） |
| 创建 | `/api/{endpoint}/{module}/create` | POST |
| 更新 | `/api/{endpoint}/{module}/update` | POST |
| 删除 | `/api/{endpoint}/{module}/delete/{id}` | POST（id 为路径段，与后端 `[HttpPost("delete/{id}")]` 一致） |
| 批量删除 | `/api/{endpoint}/{module}/delete-batch` | POST |
| 自定义 | `/api/{endpoint}/{module}/{action}` | POST |

`{endpoint}` 由**工程所属端**决定（admin 工程=`manager`、小程序工程=`app`、驾驶舱工程=`cockpit`、第三方=`third`），小写、与后端路由前缀一致——是工程级常量，并非目录维度。

**App 端（小程序工程）规则**：业务端点**仅 POST + JSON body**——列表、详情也是（如 `POST /api/app/announcement/list`、`POST /api/app/announcement/detail`），上表的 GET 列表 / 路径段详情只适用于管理后台工程。登录前可调的端点（`auth/login`、`auth/refresh`、`auth/methods`、`config/info`）由 `adapter.uni.ts` 的 `isBasicEndpoint(url)` 自动加 AppBasic 签名，模块内不手写签名；新增此类端点要同步该函数。

#### DTO 命名：`{Entity}QueryParams`、`{Entity}CreateParams`、`{Entity}UpdateParams`、`{Entity}Item`、`{Entity}Detail`（详情接口的返回类型，对应后端 `{Entity}Detail{Endpoint}Map`）

#### 3.1 类型定义 — `api/types/order.ts`

```typescript
import type { PaginationParams } from './common'

// ---- 枚举 ----
// 纯前端常量枚举（不依赖后端字典）；字典字段见 #7——纯展示用 number + useDict，业务判断用镜像 enum。

/** 订单状态枚举 */
export enum OrderStatusEnum {
  /** 待支付 */
  Pending = 'pending',
  /** 已支付 */
  Paid = 'paid',
  /** 已取消 */
  Cancelled = 'cancelled',
  /** 已完成 */
  Completed = 'completed',
}

// ---- 出入参类型 ----

export interface OrderQueryParams extends PaginationParams {
  status?: OrderStatusEnum
  order_no?: string
}

export interface OrderCreateParams {
  product_id: number
  quantity: number
  remark?: string
}

export interface OrderItem {
  order_id: number
  order_no: string
  product_id: number
  quantity: number
  amount: number
  status: OrderStatusEnum
  created_at: string
}

/** 订单详情：列表项 + 详情独有的字段 */
export interface OrderDetail extends OrderItem {
  address: string
}
```

**要点**：
- 枚举和出入参类型集中在此文件，全部 `export`
- `import type` 引入基础类型，`import` 引入其他模块的 enum（enum 是值）
- 模块专属类型放 `api/types/{module}.ts`，通用基础类型放 `api/types/common.ts`

#### 3.2 接口契约 — `api/interfaces/order.ts`

```typescript
import type { OrderQueryParams, OrderCreateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'

export interface IOrderApi {
  getOrderList(params: OrderQueryParams): Promise<PaginatedResponse<OrderItem>>
  getOrderDetail(id: number): Promise<OrderDetail>
  createOrder(data: OrderCreateParams): Promise<OrderItem>
}
```

**要点**：
- 只放接口定义，不放任何实现
- 所有方法签名中的参数和返回值类型都引用 `api/types/` 中的类型
- 导出接口供 Real 实现、Mock 实现、页面组件引用

#### 3.3 Real 实现 + 工厂 — `api/modules/manager/order.ts`

```typescript
import { request } from '@/api/request'
import { MOCK_ENABLED } from '@/config'
import type { IOrderApi } from '@/api/interfaces/order'
import type { OrderQueryParams, OrderCreateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'
import { MockOrderApi } from '@/mock/api/manager/order'

// ---- Real 实现（适配 HTTP）----

class RealOrderApi implements IOrderApi {
  async getOrderList(params: OrderQueryParams) {
    return request<PaginatedResponse<OrderItem>>({
      url: '/api/manager/order/list', method: 'GET', params,
    })
  }
  async getOrderDetail(id: number) {
    return request<OrderDetail>({ url: `/api/manager/order/${id}`, method: 'GET' })
  }
  async createOrder(data: OrderCreateParams) {
    return request<OrderItem>({ url: '/api/manager/order/create', method: 'POST', data })
  }
}

// ---- 工厂函数（Simple Factory）----

export function createOrderApi(): IOrderApi {
  return MOCK_ENABLED ? new MockOrderApi() : new RealOrderApi()
}

// ---- 模块实例（模块级单例）----

export const orderApi = createOrderApi()
```

**要点**：
- 文件只包含 Real 实现类、工厂函数、模块单例
- 工厂函数返回接口类型：调用方只看到 `IXxxApi`，不知道具体实现
- 模块实例是单例：`export const orderApi = createOrderApi()` 模块加载时执行一次
- Mock 实现通过 `import { MockOrderApi } from '@/mock/api/manager/...'` 引入

#### 3.4 Mock 数据 — `mock/data/manager/order.ts`

```typescript
import type { OrderItem, OrderDetail } from '@/api/types/order'
import { OrderStatusEnum } from '@/api/types/order'

export const mockOrderList: OrderItem[] = [
  {
    order_id: 1, order_no: 'ORD202401001', product_id: 101,
    quantity: 2, amount: 598.00, status: OrderStatusEnum.Paid,
    created_at: '2024-01-15 10:30:00',   // 口径同后端输出：yyyy-MM-dd HH:mm:ss（本地时间，不是 ISO 串）
  },
  {
    order_id: 2, order_no: 'ORD202401002', product_id: 102,
    quantity: 1, amount: 299.00, status: OrderStatusEnum.Pending,
    created_at: '2024-01-16 14:20:00',
  },
]

export const mockOrderDetail: OrderDetail = {
  order_id: 1, order_no: 'ORD202401001', product_id: 101,
  quantity: 2, amount: 598.00, status: OrderStatusEnum.Paid,
  created_at: '2024-01-15 10:30:00',
  address: '北京市朝阳区示例路 1 号',
}
```

**要点**：
- 只放纯数据导出，不放任何业务逻辑
- `import type` 引入类型，`import` 引入枚举（enum 是值，不用 `import type`）
- 枚举字段必须使用 enum 值（如 `OrderStatusEnum.Paid`），禁止硬编码字符串或裸数字
- 从 `@/api/types/` 导入类型和枚举（不依赖 api/modules 或 api/interfaces）

#### 3.5 Mock 实现 — `mock/api/manager/order.ts`

```typescript
import type { IOrderApi } from '@/api/interfaces/order'
import type { OrderQueryParams, OrderCreateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'
import { OrderStatusEnum } from '@/api/types/order'
import { mockOrderList, mockOrderDetail } from '@/mock/data/manager/order'

export class MockOrderApi implements IOrderApi {
  async getOrderList(params: OrderQueryParams): Promise<PaginatedResponse<OrderItem>> {
    const { page_index = 1, page_size = 10 } = params
    const start = (page_index - 1) * page_size
    return { list: mockOrderList.slice(start, start + page_size), total: mockOrderList.length, index: page_index, pages: Math.ceil(mockOrderList.length / page_size) }
  }
  async getOrderDetail(id: number): Promise<OrderDetail> {
    if (id !== mockOrderDetail.order_id) throw new Error(`Order ${id} not found`)
    return mockOrderDetail
  }
  async createOrder(data: OrderCreateParams): Promise<OrderItem> {
    return {
      order_id: Date.now(), order_no: `ORD${Date.now()}`, ...data,
      amount: 0, status: OrderStatusEnum.Pending, created_at: '2024-06-01 09:30:00', // yyyy-MM-dd HH:mm:ss，不用 toISOString()
    }
  }
}
```

**要点**：
- 只放 Mock 实现类，不硬编码数据（数据从 `@/mock/data/` 导入）
- 实现 `IXxxApi` 接口，方法签名与接口契约一致
- 使用 `export class` 导出，供 `api/modules/` 中的工厂函数引用
- **Mock 数据只在 `MockXxxApi` 的方法 / 构造函数（或惰性初始化的函数）里读，不在模块顶层展开**（`let stored = [...mockOrderList]` 这类语句不能写在模块顶层）：生产构建把 `@/mock/data/` 换成空桩后，模块顶层语句不随 Mock 类被 tree-shaking，桩的形状对不上时页面 chunk 一加载就抛 `TypeError`、白屏——只在生产包出现，开发服务器与跑在 dev server 上的 E2E 都复现不了（来由见 [mock-stripping.md](references/mock-stripping.md)「桩的形状为什么重要」）

#### 不同工程的 URL 前缀

随工程变化的是 Real 实现里的 **URL 前缀**与契约层落点（见「前端按工程分端」）：

- **管理后台工程（`frontend/web/`）**：URL 用 `/api/manager/...`，如 `/api/manager/notice/list`。Admin 模板整站属此工程。
- **小程序工程（`frontend/minigram/`）**：URL 用 `/api/app/...`，如上面的 `/api/app/order/list`。
- **驾驶舱工程（`frontend/cockpit/`，按需）**：URL 用 `/api/cockpit/...`；契约层布局照 web 或小程序的既有约定择一。
- **第三方对接**：通常无前端工程（后端被动接收回调/推送）；若需前端调用，URL 用 `/api/third/...`。
- **其他扩展端**：后端按项目新增端（如 `openapi` 开放接口、`iot` 设备端）时，对应前端工程 URL 用对应前缀；契约层布局同上。

### 步骤 4：配置

```typescript
// src/config/index.ts
export const MOCK_ENABLED = import.meta.env.VITE_MOCK_ENABLED === 'true'
// API_BASE_URL 默认空串：Real 实现的 url 已写完整前缀（/api/...），适配器直接 baseURL+url 拼接——
// 若默认设 '/api' 会拼出 /api/api/manager/... 双前缀（与 digital-twin 范例 config 一致）
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''
```

```typescript
// 小程序工程：src/env.ts（没有 config/index.ts，统一从 @/env 取）
export const API_TARGET: string = import.meta.env.VITE_API_TARGET ?? 'http://localhost:5000'
export const APP_KEY: string = import.meta.env.VITE_APP_KEY ?? ''       // App Basic 认证的应用标识（非机密）
export const APP_SECRET: string = import.meta.env.VITE_APP_SECRET ?? '' // App Basic HMAC-SM3 签名密钥（随前端 / 小程序包下发、可被提取，只作 App Basic 防误用，不当保密凭据）
export const MOCK_ENABLED: boolean = import.meta.env.VITE_MOCK_ENABLED === 'true'
```

> env 文件、各 mode 的 Mock 行为与凭据分层是模板事实，只在 `framework-guide` 手册写全：[web-template.md](../framework-guide/references/web-template.md)「项目根目录」「构建模式」、[minigram-template.md](../framework-guide/references/minigram-template.md)「构建模式与 env 矩阵」。安装与本地覆盖文件（`.env.local` / `.env.development.local`）的写法见 `flow-scaffold` 的 [web-creation.md](../flow-scaffold/references/web-creation.md) 与 [minigram-creation.md](../flow-scaffold/references/minigram-creation.md)。

#### 生产构建排除机制

生产构建（`vite build`）**且 Mock 关闭**时，自定义 Vite 插件 `mockDataStripPlugin()` 拦截 `/mock/data/` 导入，按原导出的形状替换为空桩（数组 → `[]`、对象 → `{}`、函数 / 类 → 空壳、`Map` / `Set` → 空容器；管理后台工程的实现是 `vite-plugins/` 下的两个文件，脚手架模板自 `create-thirdnet-admin` 0.0.49 起，0.0.44 ~ 0.0.48 一律 `{}`、0.0.43 及更早一律 `[]`；小程序工程目前仍一律 `{}`），配合 `MOCK_ENABLED` 静态为 `false` 让 `new MockXxxApi()` 分支成为死代码被打包器 tree-shaking 移除（Vite 8 的打包器是 Rolldown）；开发模式与 Mock 开启的生产构建（原型/演示）插件不启用。交不出同形状的桩就让构建失败并点名这条导入——读不到原文件、`?raw` 以外的 query、`.json` 模块（`create-thirdnet-admin` 0.0.52 起；0.0.51 及更早只试原路径 / `.ts` / `.js`，读不到静默回 `export {}`），详见 [mock-stripping.md](references/mock-stripping.md)「导入路径怎么解析」。

插件源码、桩的形状规则、tree-shaking 原理与开发辅助文案剥离示例见 [mock-stripping.md](references/mock-stripping.md)，当修改 `vite.config.ts` 或排查 tree-shaking 问题时再读。

## 认证模块（`auth.ts`）

认证模块同样采用策略工厂模式和文件拆分，两个工程各有一份：

- **管理后台工程（web）**：接口契约 `api/interfaces/auth.ts`、实现 `api/modules/manager/auth.ts`、Mock `mock/api/manager/auth.ts` + `mock/data/manager/auth.ts`。登录走 `POST /api/manager/auth/public-login`、刷新走 `public-refresh`——浏览器直登，**不做 Basic 签名**；`client_id`（`AUTH_CLIENT_ID`）是公开的应用标识，不是密钥。请求体是普通 JSON（非 form-urlencoded、无 `grant_type`），`login` / `refreshToken` 必须设 `skipAuthRefresh: true` 否则 401 死循环；`getCurrentUser` 走 `GET /api/manager/auth/info`（普通 Bearer）。
- **小程序工程**：接口契约 `api/interfaces/authApi.ts`（`login` / `refresh` / `bindPhone` / `captcha` / `loginMethods`）。登录前端点的 AppBasic 签名（`Authorization: Basic base64(appkey:Base64(HMAC-SM3(path+query)))`）由 `adapter.uni.ts` 自动完成，模块内不手写。

`IAuthApi` 的完整方法清单、Real / Mock 实现要点、`token.ts` 与小程序 401 单飞刷新见 [auth-module.md](references/auth-module.md)，当新增/修改认证模块或排查 refresh 死循环时再读。

## 页面调用

> → Admin 模板 CRUD 页面统一用 `useCrudTable`，见 `fe-admin`（含 `useCrudTable`/`useActionLoading`/`withLoading` 强制规则与 [crud-page-development-guide](../fe-admin/references/crud-page-development-guide.md)）。

### 手动调用（非 `useCrudTable` 场景）

> 以 web 工程为例；小程序工程的模块在 `@/api/modules/orderApi`。

```typescript
import { orderApi } from '@/api/modules/manager/order'
import { OrderStatusEnum } from '@/api/types/order'
import type { OrderItem } from '@/api/types/order'

const loading = ref(false)
const orderList = ref<OrderItem[]>([])

async function loadOrders() {
  loading.value = true
  try {
    const result = await orderApi.getOrderList({ page_index: 1, page_size: 10 })
    orderList.value = result.list
  } finally {
    loading.value = false
  }
}
```

**要点**：
- `orderApi` 从 `@/api/modules/manager/`（小程序为 `@/api/modules/`）导入（模块单例）
- 类型和枚举从 `@/api/types/` 导入
- 接口类型（`IOrderApi`）一般不在页面中使用，仅在实现层引用

## 代码审查清单

- [ ] 五个文件齐（类型、接口契约、Real 实现 + 工厂 + 单例、Mock 实现、Mock 数据），落点照同工程邻近模块：web 收在 `manager/` 子目录、文件名 `{module}.ts`；小程序扁平、文件名带 `Api` 后缀；没有新造第三种命名
- [ ] `I{Entity}Api` + `Real{Entity}Api` + `Mock{Entity}Api` + `create{Entity}Api` 工厂 + 模块单例都在；工厂返回接口类型，页面只看到 `IXxxApi`
- [ ] 各文件职责干净：接口文件只有定义，模块文件只有 Real 类、工厂与单例，Mock 数据只有纯数据导出，Mock 实现不硬编码数据
- [ ] 只用 GET / POST：`request.ts` 没有导出 PUT / DELETE / PATCH 便捷方法，`RequestConfig.method` 限定 `'GET' | 'POST'`
- [ ] 字段名全部 snake_case（入参、出参、Mock 数据），没有 camelCase；响应无包装，错误走 HTTP 状态码
- [ ] URL 写完整前缀并在 Real 实现里写死（web `/api/manager/...`、小程序 `/api/app/...`）；管理后台按 `/list`、`/{id}`、`/create`、`/update`、`/delete/{id}`，小程序业务端点一律 POST + JSON body
- [ ] `API_BASE_URL` 默认空串，没有设成 `/api` 造成 `/api/api/...` 双前缀
- [ ] DTO 命名 `{Entity}QueryParams` / `{Entity}CreateParams` / `{Entity}UpdateParams` / `{Entity}Item` / `{Entity}Detail`，与后端 `Map` 逐字段对得上
- [ ] 枚举：命名 `{Entity}{Property}Enum`，每个成员加 JSDoc；只有「纯前端常量」和「业务判断用的后端枚举镜像」两种用途用 TS enum，判断写枚举成员、没有裸数字；纯展示 / 提交 / 筛选的字典字段维持 `number` / `string`
- [ ] Mock 开关取自本工程（web `@/config`、小程序 `@/env` 的 `MOCK_ENABLED`）；生产构建 Mock 剥离没被破坏，Mock 数据没有在模块顶层展开
- [ ] 认证：`login` / `refreshToken` 设 `skipAuthRefresh: true`；小程序的 AppBasic 签名由 `adapter.uni.ts` 完成，模块内没有手写，新增登录前端点已同步 `isBasicEndpoint(url)`
- [ ] 全面 TypeScript：`.ts` 与 `<script setup lang="ts">`，没有 `.js`

## 相关规则

- `flow-frontend`：前端开发环节的流程与端通用约定——契约五件套先行并冻结、接口调用与加载、按钮防重复点击、外部技能依赖、代码注释规范。
- `framework-guide`：两个模板的工程目录树、env 文件与构建模式只在手册写全（[web-template.md](../framework-guide/references/web-template.md)、[minigram-template.md](../framework-guide/references/minigram-template.md)）；手册的契约层落点对齐本技能「前端按工程分端」。
- `flow-scaffold`：安装与本地覆盖文件（`.env.local` / `.env.development.local`）的写法在它的 [web-creation.md](../flow-scaffold/references/web-creation.md)、[minigram-creation.md](../flow-scaffold/references/minigram-creation.md)。
- `fe-admin` / `fe-miniapp`：页面怎么调用模块单例（Admin CRUD 页统一 `useCrudTable`）、小程序页面的请求层约定。
- `fe-dict`：字典字段的选项来源、`*_label` 与业务判断用的镜像 TS enum（核心约定第 7 条的展开）。
- `be-api`（对端）：后端 Controller / Service / DTO 的写法——契约先行的对接方，URL 与 DTO 命名两侧要对齐（跨端比对在 `flow-review`）。
