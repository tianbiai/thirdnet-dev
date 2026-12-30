# 契约五件套示例（`order` 模块）

> 本文件是 `fe-api`「步骤 3：创建模块文件」的配套示例：五个文件的完整代码。写新模块时照它拷贝改名；每个文件的职责与要点在正文，这里只有代码。

方法名照模板模块的短名（`src/api/modules/manager/` 的 `role.ts` / `user.ts` / `dept.ts` 都是 `getList / getById / create / update / remove`），不把实体名拼进方法名；文件名、类型名、类名才带实体名。以管理后台工程（web）为例，小程序工程的落点与命名见正文「前端按工程分端」，URL 前缀改 `/api/app/...` 且业务端点一律 POST + JSON body。

## 类型定义 — `api/types/order.ts`

```typescript
import type { PaginationParams } from './common'

// ---- 枚举 ----
// 纯前端常量枚举（不依赖后端字典）；字典字段见正文「核心约定」——纯展示用 number + useDict，业务判断用镜像 enum。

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

export interface OrderUpdateParams {
  order_id: number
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

## 接口契约 — `api/interfaces/order.ts`

```typescript
import type { OrderQueryParams, OrderCreateParams, OrderUpdateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'

export interface IOrderApi {
  getList(params: OrderQueryParams): Promise<PaginatedResponse<OrderItem>>
  getById(id: number): Promise<OrderDetail>
  create(data: OrderCreateParams): Promise<OrderItem>
  update(data: OrderUpdateParams): Promise<void>
  remove(id: number): Promise<void>
}
```

## Real 实现 + 工厂 — `api/modules/manager/order.ts`

```typescript
import { request } from '@/api/request'
import { MOCK_ENABLED } from '@/config'
import type { IOrderApi } from '@/api/interfaces/order'
import type { OrderQueryParams, OrderCreateParams, OrderUpdateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'
import { MockOrderApi } from '@/mock/api/manager/order'

// ---- Real 实现（适配 HTTP）----

class RealOrderApi implements IOrderApi {
  async getList(params: OrderQueryParams) {
    return request<PaginatedResponse<OrderItem>>({
      url: '/api/manager/order/list', method: 'GET', params,
    })
  }
  async getById(id: number) {
    return request<OrderDetail>({ url: `/api/manager/order/${id}`, method: 'GET' })
  }
  async create(data: OrderCreateParams) {
    return request<OrderItem>({ url: '/api/manager/order/create', method: 'POST', data })
  }
  async update(data: OrderUpdateParams) {
    return request<void>({ url: '/api/manager/order/update', method: 'POST', data })
  }
  async remove(id: number) {
    return request<void>({ url: `/api/manager/order/delete/${id}`, method: 'POST' })
  }
}

// ---- 工厂函数（Simple Factory）----

export function createOrderApi(): IOrderApi {
  return MOCK_ENABLED ? new MockOrderApi() : new RealOrderApi()
}

// ---- 模块实例（模块级单例）----

export const orderApi = createOrderApi()
```

## Mock 数据 — `mock/data/manager/order.ts`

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

## Mock 实现 — `mock/api/manager/order.ts`

```typescript
import type { IOrderApi } from '@/api/interfaces/order'
import type { OrderQueryParams, OrderCreateParams, OrderUpdateParams, OrderItem, OrderDetail } from '@/api/types/order'
import type { PaginatedResponse } from '@/api/types/common'
import { OrderStatusEnum } from '@/api/types/order'
import { mockOrderList, mockOrderDetail } from '@/mock/data/manager/order'

export class MockOrderApi implements IOrderApi {
  async getList(params: OrderQueryParams): Promise<PaginatedResponse<OrderItem>> {
    const { page_index = 1, page_size = 10 } = params
    const start = (page_index - 1) * page_size
    return { list: mockOrderList.slice(start, start + page_size), total: mockOrderList.length, index: page_index, pages: Math.ceil(mockOrderList.length / page_size) }
  }
  async getById(id: number): Promise<OrderDetail> {
    if (id !== mockOrderDetail.order_id) throw new Error(`Order ${id} not found`)
    return mockOrderDetail
  }
  async create(data: OrderCreateParams): Promise<OrderItem> {
    const created: OrderItem = {
      order_id: Date.now(), order_no: `ORD${Date.now()}`, ...data,
      amount: 0, status: OrderStatusEnum.Pending, created_at: '2024-06-01 09:30:00', // yyyy-MM-dd HH:mm:ss，不用 toISOString()
    }
    mockOrderList.unshift(created)
    return created
  }
  async update(data: OrderUpdateParams): Promise<void> {
    const item = mockOrderList.find(o => o.order_id === data.order_id)
    if (!item) throw new Error(`Order ${data.order_id} not found`)
    Object.assign(item, data)
  }
  async remove(id: number): Promise<void> {
    const index = mockOrderList.findIndex(o => o.order_id === id)
    if (index < 0) throw new Error(`Order ${id} not found`)
    mockOrderList.splice(index, 1)
  }
}
```
