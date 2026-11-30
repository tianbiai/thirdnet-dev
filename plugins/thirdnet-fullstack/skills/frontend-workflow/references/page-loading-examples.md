# 页面加载示例（page-loading-examples）

> 何时需要读：新建或改造首页 / 仪表盘 / 工作台 / 概览等含多个数据区块的页面时。规则以 `frontend-workflow`「项目特定规范 → 接口调用与加载」为准，本文只是照着规则写的示例；接口模块（类型 / 契约 / Real / Mock）的写法见 `api-typescript-spec`，本文只写页面一侧，示例里的接口名均为示意。

## 1. 首页改仪表盘：一个汇聚接口

模板首页 `src/views/welcome/index.vue` 不发任何业务请求——四个统计卡全部读 `useAuthStore`。项目要把它改成业务仪表盘时，页面进入所需的数据由**一个**汇聚接口取回（后端写法见 `net-api-developer` 的 [controller-service-examples](../../net-api-developer/references/controller-service-examples.md)「汇聚接口」）。

```ts
// src/views/welcome/index.vue（节选：只保留数据加载部分）
import { onActivated, ref } from 'vue'
import { dashboardApi } from '@/api/modules/manager/dashboard'
import type { DashboardInit } from '@/api/types/dashboard'

/** 首页汇聚数据：待办数、超期数、最近公告、趋势等全部由一次请求取回 */
const init = ref<DashboardInit | null>(null)
/** 加载态：与骨架屏 / 空态绑定 */
const loading = ref(false)

/** 上次加载的时间戳（毫秒）：切回页面时据此判断是否需要刷新 */
let loadedAt = 0
/** 刷新阈值（毫秒）：切回页面时距上次加载超过它才重拉，避免每次切回都发请求 */
const STALE_MS = 60_000

/**
 * 加载首页数据：整个页面只有这一个业务请求
 */
async function loadInit(): Promise<void> {
  loading.value = true
  try {
    init.value = await dashboardApi.getInit()
    loadedAt = Date.now()
  } finally {
    loading.value = false
  }
}

// AdminLayout 的 keep-alive 缓存了本页：onActivated 在首次进入和每次切回时都会触发，
// 所以不必再写 onMounted。只想首次加载一次时，把 onActivated 换成 onMounted(loadInit)
onActivated(async () => {
  if (Date.now() - loadedAt > STALE_MS) {
    await loadInit()
  }
})
```

契约形状（`api/types/dashboard.ts`，snake_case，只放页面要用的字段）：

```ts
/** 首页汇聚接口出参 */
export interface DashboardInit {
  /** 待办数量 */
  todo_count: number
  /** 超期数量 */
  overdue_count: number
  /** 最近公告 */
  recent_notices: DashboardNotice[]
  /** 近 7 天趋势 */
  trend: DashboardTrendPoint[]
}
```

## 2. 请求瀑布 → 并行

```ts
// ❌ 反例：三个请求互不依赖，却逐个 await——总耗时是三者之和
// （形如模板「数据分析」页的写法。该页是受保护的内置模块，不去改它；新页面不要照着写）
onMounted(async () => {
  overview.value = await statApi.getOverview()
  trend.value = await statApi.getTrend({ from, to })
  rank.value = await statApi.getRank()
})
```

```ts
// ✅ 正例：并行发起，各自兜底——总耗时约等于最慢的一个；单块失败不拖垮整页
onMounted(async () => {
  const [overviewRes, trendRes, rankRes] = await Promise.all([
    statApi.getOverview().catch(() => null),
    statApi.getTrend({ from, to }).catch(() => []),
    statApi.getRank().catch(() => []),
  ])
  overview.value = overviewRes
  trend.value = trendRes
  rank.value = rankRes
})

// 只有「后一个请求的参数取自前一个的响应」时才串行
const dept = await deptApi.getDefault()
const members = await userApi.listByDept(dept.id)
```

## 3. 重复请求 → 读 store / 共享 Promise

```ts
// ❌ 反例：登录后 /auth/info 已经取回用户与权限，页面再请求一遍；两处又各自取同一份选项
const user = await authApi.getCurrentUser()
const options1 = await optionApi.getAll()
const options2 = await optionApi.getAll()
```

```ts
// ✅ 正例：用户 / 菜单 / 权限读 auth store（Pinia 一律 storeToRefs）；字典用 useDict（写法见 vue-enum-dict）
import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/stores/auth'

const { currentUser, permissions } = storeToRefs(useAuthStore())

// ✅ 正例：页面私有的数据用共享 Promise 做并发去重（范本：stores/auth.ts 的 loadingPromise）
let optionsPromise: Promise<OptionItem[]> | null = null

/**
 * 取下拉选项：并发调用共享同一个请求，完成后清掉引用
 * @returns 选项列表
 */
function loadOptions(): Promise<OptionItem[]> {
  optionsPromise ??= optionApi.getAll().finally(() => {
    optionsPromise = null
  })
  return optionsPromise
}
```

## 4. 轮询要能停

```ts
import { onActivated, onDeactivated, onUnmounted } from 'vue'

/** 轮询间隔（毫秒）：与页面 spec「定时 / 轮询」写的一致 */
const POLL_MS = 30_000
let timer: ReturnType<typeof setInterval> | null = null

/** 启动轮询 */
function start(): void {
  timer ??= setInterval(loadProgress, POLL_MS)
}

/** 停止轮询 */
function stop(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

/** 页面可见性变化：隐藏时暂停，恢复可见时续上（范本：useHeartbeat） */
function handleVisibilityChange(): void {
  if (document.visibilityState === 'visible') start()
  else stop()
}

onActivated(() => {
  start()
  document.addEventListener('visibilitychange', handleVisibilityChange)
})
// 页面被 keep-alive 缓存：切走即停，切回由 onActivated 恢复
onDeactivated(() => {
  stop()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
onUnmounted(() => {
  stop()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
```

## 5. 重型库按需加载

```ts
// 重组件：用到时才加载，落在独立 chunk（范本：components/RichTextEditor.vue）
const HeavyPanel = defineAsyncComponent(() => import('./HeavyPanel.vue'))

// 图表：用模板的 useECharts（从 echarts/core 按需注册、惰性初始化、卸载 dispose）
// 不要写 import * as echarts from 'echarts'
const chartEl = ref<HTMLElement>()
const { setOption } = useECharts(chartEl)
```

`main.ts`、`App.vue`、`layouts/`、`router/` 里不要静态引入业务页面或重型库——模板已经通过 `import.meta.glob` 让 `views/**` 按菜单懒加载，静态引入会把它们拉进入口 chunk。
