// 本文件为 tool-digital-twin 技能提供的可拷贝模板（assets/api/modules/digital-twin.ts），
// 生成时照搬、仅按需对齐 import 路径；勿手写改动字段。源：references/dynamic-data-api.md §8。

import { request } from '@/api/request'        // 自适应宿主：admin 模板复用其自带 request；独立项目用 §10 最小封装
import { MOCK_ENABLED } from '@/config'
import type { IDigitalTwinApi, DigitalTwinRequestOptions } from '@/api/interfaces/digital-twin'
import type {
  BuildingQueryParams, BuildingRuntimeItem,
  FloorDetail, FloorDetailQueryParams,
  PoiQueryParams, PoiRuntimeItem,
  PoiDetail, PoiDetailQueryParams,
} from '@/api/types/digital-twin'
import { MockDigitalTwinApi } from '@/mock/api/digital-twin'

/**
 * 自适应宿主：Admin 模板宿主的 request 不支持取消（RequestConfig 没有 signal，直接写进对象字面量会报多余属性），
 * 独立最小项目的 request 支持。signal 只在调用方给了时才挂到配置对象上——Admin 宿主下请求不会被取消，
 * 防串显只靠调用方的 ctrl.signal.aborted（见 references/dynamic-data-api.md §10a）。
 */
function withSignal<T extends { url: string; method: 'GET' | 'POST'; params?: unknown }>(cfg: T, signal?: AbortSignal): T {
  if (signal) (cfg as T & { signal?: AbortSignal }).signal = signal
  return cfg
}

class RealDigitalTwinApi implements IDigitalTwinApi {
  async getBuildings(params?: BuildingQueryParams, opts?: DigitalTwinRequestOptions): Promise<BuildingRuntimeItem[]> {
    return request<BuildingRuntimeItem[]>(withSignal({ url: '/api/manager/park/buildings', method: 'GET', params }, opts?.signal))
  }
  async getFloorDetail(params: FloorDetailQueryParams, opts?: DigitalTwinRequestOptions): Promise<FloorDetail> {
    return request<FloorDetail>(withSignal({ url: '/api/manager/park/floor-detail', method: 'GET', params }, opts?.signal))
  }
  async getPois(params?: PoiQueryParams, opts?: DigitalTwinRequestOptions): Promise<PoiRuntimeItem[]> {
    return request<PoiRuntimeItem[]>(withSignal({ url: '/api/manager/park/pois', method: 'GET', params }, opts?.signal))
  }
  async getPoiDetail(params: PoiDetailQueryParams, opts?: DigitalTwinRequestOptions): Promise<PoiDetail> {
    return request<PoiDetail>(withSignal({ url: '/api/manager/park/poi-detail', method: 'GET', params }, opts?.signal))
  }
}

// ---- 工厂函数（Simple Factory）----

export function createDigitalTwinApi(): IDigitalTwinApi {
  return MOCK_ENABLED ? new MockDigitalTwinApi() : new RealDigitalTwinApi()
}

// ---- 模块实例（模块级单例，模块加载时执行一次）----

export const digitalTwinApi = createDigitalTwinApi()
