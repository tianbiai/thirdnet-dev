---
name: api-typescript-spec
description: >
  ThirdNet 前端 API 接口 TypeScript 规范（Interface Contract/Strategy Factory）：RealXxxApi/Mock、createXxxApi，Real/Mock 互换；在 ThirdNet 项目里涉及 api/、mock/ 或 API 层架构时必须使用。
  触发词：API、接口、Mock、请求、adapter、类型定义、DTO、策略模式、工厂模式、接口契约、IXxxApi、管理端、用户端、驾驶舱、第三方对接、管理后台、小程序、frontend/web、frontend/minigram、frontend/cockpit、按工程分端、URL 前缀、public-login、App 端接口。
  只管前端 `src/api/`、`src/mock/` 的 TypeScript 契约层（IXxxApi / 类型 / Real / Mock / 工厂）；"接口 / API / DTO"落在后端 C#（Controller / Service / DTO）时归 `net-api-developer`。
  仅适用于 ThirdNet 模板生成的项目（工程根目录有 .template-version.json）或使用 ThirdNet.Vibe 框架的项目。
license: MIT
metadata:
  version: "2.7.6"
  author: thirdnet
---

> **兼容性**：Vue 3 + TypeScript + Vite 项目，支持 Web（Element Plus）和小程序（ThirdNet 小程序模板 uni-app，发布为微信小程序 mp-weixin 与 H5）。**前端按工程分端**（`frontend/web/` 管理后台、`frontend/minigram/` 小程序是独立工程），每个工程的契约层照自己的既有布局落点（web 在 `manager/` 子目录，小程序用 `{entity}Api.ts` 命名）——详见「前端按工程分端」。

> **适用范围**：本规范仅适用于 ThirdNet 模板生成的项目（工程根目录有 `.template-version.json`）或使用 ThirdNet.Vibe 框架的项目。非 ThirdNet 项目不套用「仅 GET/POST」「必须策略工厂 + 五件套」等强制约定，按项目自身既定约定执行。

# 前端 API 接口 TypeScript 规范（策略工厂模式）

API 层采用**接口契约的策略工厂模式**——组合策略（`IXxxApi` + Real/Mock 可互换）、简单工厂（`createXxxApi` 按 `MOCK_ENABLED` 选实例）、适配器（Real/Mock 适配 HTTP 与本地数据）三种设计模式：通过 TypeScript 接口定义 API 契约，工厂函数根据 `.env` 配置自动选择 Real 或 Mock 实例。每个模块的职责拆分到独立文件：类型定义、接口契约、真实实现、Mock 数据、Mock 实现各占一个文件；完整约定与示例见下方「文件职责分离」与「创建步骤」。

## 核心约定

来自后端架构和网关限制，不可违反：

1. **仅 GET / POST**：网关限制，不使用 PUT/DELETE/PATCH。禁止在 request.ts 中导出 PUT/DELETE/PATCH 的便捷方法。adapter 接口中的 HttpMethod 类型应限定为 `'GET' | 'POST'`
2. **字段名强制 snake_case**：所有 API 入参、出参、Mock 数据的字段名必须使用 `snake_case`（如 `order_id`、`created_at`、`user_name`），与后端 DTO 保持一致，**禁止使用 camelCase**
3. **响应无包装**：成功直接返回实体 JSON 或 `PaginatedResponse<T>`，不用 `{ code, message, data }` 包装
4. **错误走 HTTP 状态码**：通过 401/403/404/500 等区分错误
5. **API 与 Mock 文件对应**：`api/modules/` 下的模块文件对应 `mock/api/` 的 Mock 实现 + `mock/data/` 的 Mock 数据（落点与命名照同工程邻近模块，见「前端按工程分端」；端由工程本身决定）
6. **全面 TypeScript**：所有前端代码必须使用 `.ts` 扩展名，Vue 组件必须使用 `<script setup lang="ts">`
7. **TS 枚举的两种合法用途**：(a) **纯前端常量**（不来自后端字典、不会由运营改动）；(b) **镜像后端枚举字典供业务判断**——枚举字典（`dict_source=0`，int）字段参与 `if`/`switch`/三元/`v-if`/`:disabled` 等分支判断时，定义数值与后端 `[EnumMeta]` 一致的镜像 TS enum，判断写枚举成员，**禁止 `=== 0` 裸数字**。两种用途每个成员都加 JSDoc，禁止 union type / const object 替代。**纯展示/提交/筛选的后端字典字段仍不定义 TS enum**：枚举字典下拉走 `useDict(dictType)`、显示走后端 `*_label`、提交 number；自定义字典（`dict_source=1`，string）走 `dictApi.getDictDataByType`、提交 string，类型直接用 `number`/`string`，且自定义字典值**不参与**业务分支判断。详见 `vue-enum-dict` 技能（场景 E）

## 前端按工程分端（按模板既有布局）

前端工程本身就按端拆分：`frontend/web/` 是管理后台工程、`frontend/minigram/` 是小程序工程，各自只服务一个端。**工程即端**——契约层不需要再按端建目录；但两个模板的落点是历史形成的，彼此并不相同：web 的模块收在 `manager/` 子目录、文件名 `{module}.ts`；小程序是扁平目录、文件名带 `Api` 后缀。

**规则一句话：新模块照同工程邻近模块的落点与命名。** 不要把小程序文件改名成 web 的样子，也不要在 web 里新建 `api/modules/xxx.ts` 这种不在 `manager/` 下的模块（插件的五件套配套检查按这两套布局核对）。

这与后端不同：后端是**单代码库服务所有端**，用 `Controllers/Manager/`、`Controllers/App/` 分目录隔离不同端的权限与字段（见 `net-api-developer`「端类型分层组织」）。前端既已按工程物理隔离，工程内再按端分组就是冗余。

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

**web（管理后台工程，模块收在 `manager/` 子目录）**：

```
src/
├── config/index.ts                    # MOCK_ENABLED、API_BASE_URL、AUTH_CLIENT_ID、LOGIN_SCOPE
├── api/
│   ├── types/
│   │   ├── common.ts                  # 基础类型（PaginationParams、PaginatedResponse<T>、RequestConfig 等）
│   │   ├── enums.ts                   # 通用枚举
│   │   └── {module}.ts                # 模块专属：枚举 + 出入参类型
│   ├── interfaces/
│   │   └── {module}.ts                # I{Module}Api 接口契约
│   ├── adapter.ts                     # RequestAdapter 接口
│   ├── adapter.web.ts                 # Axios 实现
│   ├── request.ts                     # 统一 request<T>() 导出
│   └── modules/
│       └── manager/
│           └── {module}.ts            # Real{Module}Api + 工厂函数 + 模块单例
└── mock/
    ├── api/
    │   ├── helpers.ts                 # Mock 公共辅助（非模块文件）
    │   └── manager/
    │       └── {module}.ts            # Mock{Module}Api 实现（引用 mock/data/ 数据）
    └── data/
        └── manager/
            └── {module}.ts            # 纯 Mock 数据导出
```

**小程序（`frontend/minigram/`，扁平目录 + `Api` 后缀）**：

```
src/
├── env.ts                             # API_TARGET、APP_KEY、APP_SECRET、MOCK_ENABLED
├── api/
│   ├── types/
│   │   ├── common.ts                  # ApiError（含 code）与基础类型
│   │   └── {entity}.ts                # 模块专属类型
│   ├── interfaces/
│   │   └── {entity}Api.ts             # I{Entity}Api 接口契约
│   ├── adapter.ts                     # RequestAdapter 接口
│   ├── adapter.uni.ts                 # uni.request 实现（含 AppBasic 签名注入、401 单飞刷新）
│   ├── request.ts                     # 统一 request<T>() 导出
│   └── modules/
│       └── {entity}Api.ts             # Real{Entity}Api + 工厂函数 + 模块单例
└── mock/
    ├── api/
    │   └── {entity}Api.ts             # Mock{Entity}Api 实现
    └── data/
        └── {entity}.ts                # 纯 Mock 数据导出
```

URL 前缀由工程所属端决定（web 用 `/api/manager/...`、小程序用 `/api/app/...`），在 Real 实现里写死；两个工程的目录差异只是历史落点，不表达端。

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
  data?: TData
  params?: Record<string, unknown>
  /** 自定义请求头（如 Basic 认证头），与默认头合并 */
  headers?: Record<string, string>
  /**
   * 跳过 401 时的 token 自动刷新流程。
   * 登录 / 刷新接口（凭据错误也是 401）必须设 true，否则会陷入「刷新 → 再 401 → 再刷新」死循环。
   */
  skipAuthRefresh?: boolean
}

interface ApiError {
  status: number
  message: string
  /** 后端错误码（响应体 error 字段，由适配器透传 WebApiException 的 error，如 captcha_required）；没有则缺省 */
  code?: string
}
```

> **日期时间是字符串**：框架输出进程本地时间 `yyyy-MM-dd HH:mm:ss`（不是 ISO 8601，没有时区后缀）。展示直接用字符串；要做时间运算或比较，先与后端约定时区口径，不要按 UTC 解析。

**枚举规范**：命名格式 `{Entity}{Property}Enum`，每个成员加 JSDoc。何时用 enum 见核心约定 #7（纯前端常量，或业务判断用的后端枚举镜像——数值与后端一致；纯展示字典字段直接 `number`/`string`，详见 `vue-enum-dict` 场景 E）。通用枚举放 `api/types/enums.ts`，模块专属放 `api/types/{module}.ts`。完整枚举示例见下方 3.1。

### 步骤 2：请求适配器

适配器层实现双平台统一，业务代码只调用 `request<T>()`。Mock 拦截不在适配器层，由策略模式在 API 模块层面处理。`adapter.ts` 定义 `RequestAdapter { request<TResponse>(config): Promise<TResponse> }`，`adapter.web.ts` 用 Axios、`adapter.uni.ts` 用 uni.request 实现；401 触发 refreshToken 失败后 clearToken 跳登录；uniapp 需手动拼 GET query string。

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
- **Mock 数据只在类的方法 / 构造函数里读，不在模块顶层展开**（如 `let stored = [...mockOrderList]` 不能写在模块顶层）：生产构建会把
  `mock/data/**` 换成空桩，模块顶层语句不随 Mock 类被 tree-shaking，桩的形状对不上时页面 chunk 一加载就抛错、白屏——只在生产包
  出现，开发服务器与跑在 dev server 上的 E2E 都复现不了（见 [mock-stripping.md](references/mock-stripping.md)「桩必须保持导出形状」）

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
export const APP_SECRET: string = import.meta.env.VITE_APP_SECRET ?? '' // App Basic HMAC-SM3 签名密钥
export const MOCK_ENABLED: boolean = import.meta.env.VITE_MOCK_ENABLED === 'true'
```

#### 环境文件

| 文件 | 值 | 用途 |
|------|-----|------|
| web：`.env` | `VITE_MOCK_ENABLED`、`VITE_API_BASE_URL`、`VITE_AUTH_CLIENT_ID`、`VITE_API_TARGET`、`VITE_LOGIN_SCOPE` | 共享默认值（模板只下发这一个；手动改 `VITE_MOCK_ENABLED` 切换） |
| web：`.env.local` / `.env.production` | 模板不下发，按需自建 | `.env.local` 本地覆盖不入库；`.env.production` 生产覆盖 |
| 小程序：`.env` | 共享默认值：Mock 关、三项凭据留空 | 所有模式的底座 |
| 小程序：`.env.development` | `VITE_MOCK_ENABLED=true` + 演示凭据 | 日常开发（走 Mock，无需后端） |
| 小程序：`.env.prototype` | `VITE_MOCK_ENABLED=true` + 演示凭据 | 原型演示构建（走 Mock） |
| 小程序：`.env.production` | `VITE_MOCK_ENABLED=false`，凭据留空由构建环境注入 | 生产构建（连真实 API） |

> 两个模板都不使用「`.env.development` 连真实 API」的通用矩阵。小程序的 `.env.development` 有意开启 Mock（App 端日常开发以前端独立联调为主），演示凭据只落 `.env.development` / `.env.prototype`，`.env` 与 `.env.production` 的凭据留空；连真实后端时写 `VITE_MOCK_ENABLED=false` 与真实地址 / 凭据：管理后台写 `.env.local`，小程序写 `.env.development.local`（均不入库；小程序的 `.env.local` 会被 `.env.development` 盖掉，不生效）。安装步骤与写法见 `admin-template-setup` / `uniapp-template-setup`。

#### 构建模式

| 工程 | 命令 | mode | Mock 行为 | 构建优化 |
|------|------|------|-----------|---------|
| web | `dev` | development | 取决于 `.env` / `.env.local` 的 `VITE_MOCK_ENABLED` | 无 |
| web | `build:proto` | prototype | 正常加载，使用 MockApi | 有（只有参考工程 `web/` 带这个脚本；`create-thirdnet-admin` 生成的项目 `package.json` 暂未带，没有就不要调用。生成项目的 Mock 剥离去留只看 `VITE_MOCK_ENABLED`，要出 Mock 演示包就在构建时把它置为 `true`，如写进不入库的 `.env.production.local`） |
| web | `build` | production | 排除 mock 代码，使用 RealApi | 有 |
| 小程序 | `dev:h5` / `dev:mp-weixin` | development | 走 Mock（`.env.development` 置 `VITE_MOCK_ENABLED=true`） | 无 |
| 小程序 | `build:h5:proto` / `build:mp-weixin:proto` | prototype | 正常加载，使用 MockApi | 有 |
| 小程序 | `build:h5` / `build:mp-weixin` | production | 排除 mock 代码，使用 RealApi | 有 |

#### 生产构建排除机制

生产构建（`vite build`）**且 Mock 关闭**时，自定义 Vite 插件 `mockDataStripPlugin()` 拦截 `/mock/data/` 导入替换为空桩，配合 `MOCK_ENABLED` 静态为 `false` 让 `new MockXxxApi()` 分支成为死代码被 Rollup tree-shaking 移除；开发模式与 Mock 开启的生产构建（原型/演示）插件不启用。桩必须保持原导出形状（数组导出 → `[]`，对象导出 → `{}`）；模板当前统一给空对象桩（`export const xxx = {}`），是已知风险，见 [mock-stripping.md](references/mock-stripping.md)「桩必须保持导出形状」。

完整 `mockDataStripPlugin()` 源码、tree-shaking 原理与开发辅助文案剥离示例见 [mock-stripping.md](references/mock-stripping.md)，当修改 `vite.config.ts` 或排查 tree-shaking 问题时再读。

## 认证模块（`auth.ts`）

认证模块同样采用策略工厂模式和文件拆分，两个工程各有一份：

- **管理后台工程（web）**：接口契约 `api/interfaces/auth.ts`、实现 `api/modules/manager/auth.ts`、Mock `mock/api/manager/auth.ts` + `mock/data/manager/auth.ts`。登录走 `POST /api/manager/auth/public-login`、刷新走 `public-refresh`——浏览器直登，**不做 Basic 签名**；`client_id`（`AUTH_CLIENT_ID`）是公开的应用标识，不是密钥。请求体是普通 JSON（非 form-urlencoded、无 `grant_type`），`login` / `refreshToken` 必须设 `skipAuthRefresh: true` 否则 401 死循环；`getCurrentUser` 走 `GET /api/manager/auth/info`（普通 Bearer）。
- **小程序工程**：接口契约 `api/interfaces/authApi.ts`（`login` / `refresh` / `bindPhone` / `captcha` / `loginMethods`）。登录前端点的 AppBasic 签名（`Authorization: Basic base64(appkey:Base64(HMAC-SM3(path+query)))`）由 `adapter.uni.ts` 自动完成，模块内不手写。

`IAuthApi` 的完整方法清单、Real / Mock 实现要点、`token.ts` 与小程序 401 单飞刷新见 [auth-module.md](references/auth-module.md)，当新增/修改认证模块或排查 refresh 死循环时再读。

## 页面调用

> → Admin 模板 CRUD 页面统一用 `useCrudTable`，见 `admin-template-setup`（含 `useCrudTable`/`useActionLoading`/`withLoading` 强制规则与 [crud-page-development-guide](../admin-template-setup/references/crud-page-development-guide.md)）。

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
