// 本文件为 tool-digital-twin 技能提供的可拷贝模板（assets/api/mock/api/digital-twin.ts），
// 生成时照搬、仅按需对齐 import 路径；勿手写改动字段。源：references/dynamic-data-api.md §7。

import type { IDigitalTwinApi, DigitalTwinRequestOptions } from '@/api/interfaces/digital-twin'
import type {
  BuildingQueryParams, BuildingRuntimeItem,
  FloorDetail, FloorDetailQueryParams,
  PoiQueryParams, PoiRuntimeItem,
  PoiDetail, PoiDetailQueryParams,
} from '@/api/types/digital-twin'
import { mockBuildings, mockFloorDetails, mockPois, mockPoiDetails } from '@/mock/data/digital-twin'

/**
 * Mock 抛出的错误：带 HTTP 语义的 status（404 数据不存在、0 调用方取消）。
 * 不从 `@/api/request` 导入 ApiError——Admin 模板宿主的 request 不导出它。组件侧一律按 status 鸭子判定
 * （useTwinData.ts 的 errMsg）：独立最小项目里 Real 抛 ApiError、Admin 宿主里 Real 抛 axios 错误，status 都读得到。
 */
class MockApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}
export class MockDigitalTwinApi implements IDigitalTwinApi {
  async getBuildings(_params?: BuildingQueryParams, _opts?: DigitalTwinRequestOptions): Promise<BuildingRuntimeItem[]> {
    return mockBuildings
  }

  async getFloorDetail(params: FloorDetailQueryParams, opts?: DigitalTwinRequestOptions): Promise<FloorDetail> {
    // v2.1: mockFloorDetails 为数组形态（generate_data.py 产物），按 building_id + floor_id 查找
    const detail = mockFloorDetails.find(
      (d) => d.building_id === params.building_id && d.floor_id === params.floor_id,
    )
    // v1.8: 抛带 status 的错误而非裸 Error——与 Real 一致，组件按 status 判定（见文件头）
    if (!detail) throw new MockApiError(404, `Floor ${params.building_id}:${params.floor_id} not found`)
    // v1.8: 响应调用方取消（Mock 也尊重 signal，便于测试 race）
    if (opts?.signal?.aborted) throw new MockApiError(0, 'aborted')
    return detail
  }

  async getPois(params?: PoiQueryParams, _opts?: DigitalTwinRequestOptions): Promise<PoiRuntimeItem[]> {
    let list = mockPois
    if (params?.building_id) list = list.filter(p => p.building_id === params.building_id)
    if (params?.type) list = list.filter(p => p.type === params.type)
    return list
  }

  async getPoiDetail(params: PoiDetailQueryParams, opts?: DigitalTwinRequestOptions): Promise<PoiDetail> {
    // v2.15: mockPoiDetails 按 poi_id 索引（generate_data.py 产物），缺失抛 404——与 getFloorDetail 同款
    const detail = mockPoiDetails[params.poi_id]
    if (!detail) throw new MockApiError(404, `POI ${params.poi_id} 的业务详情不存在`)
    if (opts?.signal?.aborted) throw new MockApiError(0, 'aborted')
    return detail
  }
}
