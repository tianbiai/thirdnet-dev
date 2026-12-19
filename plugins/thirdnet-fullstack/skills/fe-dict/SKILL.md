---
name: fe-dict
description: >
  ThirdNet 前端字典使用规则：枚举字典（int，useDict）与自定义字典（string，getDictDataByType）两条路径，
  覆盖表单下拉、表单提交、表格列显示、筛选下拉、业务分支判断（镜像 TS enum），附速查对照表与代码审查清单。
  在 ThirdNet 模板工程里做下拉选项、字典翻译、*_label、字典字段提交，或遇到枚举判断、魔法数字时用。
  只管前端 TS / Vue 侧：后端枚举定义与字典表归 be-dict，页面模板归 fe-admin / fe-miniapp，流程与通用约定在 flow-frontend。
license: MIT
metadata:
  version: "1.2.0"
  author: thirdnet
---

# ThirdNet 枚举字典与自定义字典（前端）

## 适用范围

- 仅适用于 ThirdNet 模板生成的项目（工程根目录有 .template-version.json）或使用 ThirdNet.Vibe 框架的项目。
- 只管前端 TS / Vue 侧；后端 C# 枚举定义、`[EnumMeta]`、`EnumHelper` / `DictCache`、字典表落库归 `be-dict`。"加个下拉"、"int 还是 string"先看要改哪端：
  只动前端选项来源走本技能，要新增 C# 枚举或自定义字典类型走 `be-dict`（两端都要动时先定后端、再接前端）。
- 覆盖五个场景（表单下拉 A / A'、表单提交 B、表格列显示 C、筛选下拉 D、业务分支判断 E）、两类选项类型的定义与前后端速查对照。
- 不在这里：后端怎么定义枚举、同步字典表、在响应 DTO 里带 `*_label`——在 `be-dict`；字典列所在的 CRUD 页面模板——在 `fe-admin` / `fe-miniapp`；TS enum 的两种合法用途的出处——在 `fe-api` 核心约定第 7 条。

> 后端配套规范见 **`be-dict`** 技能。
>
> 兼容性：Vue 3 + TypeScript + Element Plus（Web 端）。本技能规范基于 Web 端（`/api/manager` + Element Plus）；小程序工程（`frontend/minigram`，ThirdNet 小程序模板，无 Element Plus）的字典场景勿照搬本文 Element Plus 用法——App 端目前没有字典端点，字典驱动字段需后端在 `/api/app/*` 提供或由业务接口带 `*_label`。

## 概览：两条路径不混用

前端处理「下拉选项 / 表格翻译 / 表单提交」时，必须先判断字段属于哪一类字典，走对应接口和类型（两条路径的接口、选项类型与字段写法见文末「前后端速查对照表」）：

**核心原则**：

1. **禁止硬编码下拉选项数组**——选项必须从后端取，否则改枚举/字典会漏。
2. **禁止提交 label 字符串或枚举名**——提交数值（枚举）或编码（自定义），类型与后端 DTO 对齐。
3. **表格列直接用后端 `*_label`**——不要前端翻译，不要在表格列用 `useDict.formatLabel`。
4. **两类字典不可混用接口**——枚举字典走 `/options`（int），自定义字典走 `/data/type`（string），混用会导致 int/string 错配、下拉无法回显选中态。
5. **业务判断用枚举成员，禁裸数字**——`if` / `switch` / 三元 / `v-if` / `:disabled` / `computed` 按字典字段值分支时，枚举字典（int）字段必须用**镜像后端枚举的 TS enum** 成员比较（见场景 E），禁止 `=== 0`/`=== 1` 裸数字或硬编码字符串；自定义字典（string）字段**不参与**业务分支判断。

## 决策准则（前端视角）

判断一个字段属于哪类字典：

- 字段类型是 `number`、选项来自 `useDict` → **枚举字典**（int）。
- 字段类型是 `string`、选项来自 `getDictDataByType` → **自定义字典**（string）。
- 不确定 → 看后端实体/DTO 字段类型，判断会不会在不发版的情况下由运营改动：不会→枚举，会→自定义。

## 场景 A：表单下拉（枚举字典）

用 `useDict(dictType)` 从 `/dict/options` 取选项（store 自动幂等缓存，登出时清空）。`options` 是 `EnumItem[]`（`ComputedRef<EnumItem[]>`），`value: number`。

```vue
<script setup lang="ts">
import { useDict } from '@/composables/useDict'
const { options } = useDict('priority')   // GET /api/manager/dict/options/priority
const form = reactive({ priority: 0 as number })   // ← number
</script>

<template>
  <el-select v-model="form.priority">
    <!-- :value 是 int，与 form.priority(number) 严格相等，勿写成字符串 -->
    <el-option
      v-for="o in options"
      :key="o.value"
      :value="o.value"
      :label="o.label"
    />
  </el-select>
</template>
```

❌ 禁止：

```ts
// 禁止：前端硬编码下拉选项（改枚举会漏，违反唯一事实来源）
const PRIORITY_OPTIONS = [
  { value: 0, label: '低' },
  { value: 1, label: '中' },
]
```

## 场景 A'：表单下拉（自定义字典）

用 `dictApi.getDictDataByType`（**不是 `useDict`**）从 `/dict/data/type` 取选项。表单字段声明为 `string`。

```vue
<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { dictApi } from '@/api/modules/manager/dict'
import type { DictOption } from '@/api/types/dict'

const sourceOptions = ref<DictOption[]>([])
const form = ref({ user_source: '' as string })   // ← string，初始空串

onMounted(async () => {
  sourceOptions.value = await dictApi.getDictDataByType('user_source')
  // 返回 [{ dict_label: '网页', dict_value: 'web', tag_type: '...' }, ...]
})
</script>

<template>
  <el-select v-model="form.user_source" placeholder="请选择来源">
    <!-- :value 是 string，与 form.user_source(string) 严格相等 -->
    <el-option
      v-for="o in sourceOptions"
      :key="o.dict_value"
      :value="o.dict_value"
      :label="o.dict_label"
    />
  </el-select>
</template>
```

> ⚠️ **字段名易错**：枚举字典选项 `EnumItem` 是 `value/label`；自定义字典选项 `DictOption` 是 `dict_value/dict_label`。混用会导致 `:value` 绑空。

## 场景 B：表单提交

提交**数值（枚举）或编码（自定义）**，不提交 label 字符串、不提交枚举名。

```ts
// ✅ 枚举字典：form.priority 是 number，直接提交
await api.create({ name: '任务A', priority: form.priority })   // priority: 2

// ✅ 自定义字典：form.user_source 是 string，直接提交
await userApi.create({ user_name: form.value.user_name, user_source: form.value.user_source })   // user_source: "web"

// ❌ 禁止
{ priority: '高' }      // label 字符串
{ priority: 'High' }    // 枚举名
{ user_source: '网页' } // label 字符串
```

## 场景 C：表格列显示

**规则**：直接用后端返回的 `*_label` 字段，**不要**前端翻译。枚举字典、自定义字典都一样（后端响应 DTO 都已附 `*_label`，详见 `be-dict` §4 / §7.1）。

```vue
<!-- ✅ 枚举字典：直接绑 label 字段 -->
<el-table-column prop="business_type_label" label="操作类型" />

<!-- ✅ 自定义字典：同样直接绑 label 字段 -->
<el-table-column prop="user_source_label" label="用户来源" />
```

> ❌ 表格列禁止用 `useDict.formatLabel`——多余请求，store 未加载时会空；直接用后端 `*_label` 性能最优、口径最一致。`useDict.formatLabel` 仅用于**非表格**的零星场景（如详情弹窗中后端未给 label 的字段）。

## 场景 D：筛选下拉（查询条件）

取选项同场景 A / A'，v-model 绑查询参数。

**枚举字典**（`number | undefined`，后端查询 DTO 是 `int?`，传 number 或不传都对）：

```vue
<script setup lang="ts">
import { reactive } from 'vue'
import { useDict } from '@/composables/useDict'
const { options } = useDict('business_type')
const queryParams = reactive({ business_type: undefined as number | undefined })
</script>

<template>
  <el-select v-model="queryParams.business_type" clearable>
    <el-option v-for="o in options" :key="o.value" :value="o.value" :label="o.label" />
  </el-select>
</template>
```

**自定义字典**（`string | undefined`）：

```vue
<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { dictApi } from '@/api/modules/manager/dict'
import type { DictOption } from '@/api/types/dict'

const sourceOptions = ref<DictOption[]>([])
const queryParams = reactive({ user_source: undefined as string | undefined })
onMounted(async () => {
  sourceOptions.value = await dictApi.getDictDataByType('user_source')
})
</script>

<template>
  <el-select v-model="queryParams.user_source" clearable>
    <el-option v-for="o in sourceOptions" :key="o.dict_value" :value="o.dict_value" :label="o.dict_label" />
  </el-select>
</template>
```

## 场景 E：业务分支判断（枚举字典专用）

枚举字典（int）字段参与前端逻辑分支（`if` / `switch` / 三元、模板 `v-if` / `:disabled`、`computed`）时，**必须定义镜像后端枚举的 TS enum**，判断写枚举成员，禁止裸数字：

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { StatusEnum } from '@/api/types/enums'   // 模板已有的通用状态枚举，镜像后端 StatusEnum，数值与 [EnumMeta] 显式值一致

// ✅ 枚举成员判断：读得懂，后端调值时 TS enum 同步改、漏改有类型/评审兜底
const canDisable = computed(() => row.value.status === StatusEnum.Normal)
</script>

<template>
  <el-button :disabled="row.status !== StatusEnum.Normal">禁用</el-button>
  <!-- ❌ 禁止：row.status !== 0 —— 魔法数字：读不懂语义，后端枚举调整赋值/插值时静默错位 -->
</template>
```

镜像 TS enum 的约定：

- 优先复用模板已有的通用枚举（`api/types/enums.ts`：`StatusEnum`、`MenuTypeEnum`、`VisibleEnum` 等），不够用时再新建。新建的命名 `{Entity}{Property}Enum`（如 `OrderStatusEnum` 镜像后端 `OrderStatusEnum`），**成员数值与后端 `[EnumMeta]` 显式赋值逐一一致**，每个成员加 JSDoc 并标注「镜像后端 XxxEnum，调整须两端同步」；放 `api/types/enums.ts`（通用）或 `api/types/{module}.ts`（模块专属）。
- 仅**参与业务判断**的字段才需要镜像 enum；纯展示 / 提交 / 筛选场景维持 `number` + `useDict` 即可（与 `fe-api` 核心约定 #7 一致）。
- 表格列的显示**仍走后端 `*_label`**，不要因为有了镜像 enum 就改回前端翻译。

**自定义字典（string）不参与业务分支判断**——运营可随时增删改字典值，前端硬编码分支会静默失效（与后端决策准则一致：自定义字典「代码只存值不做逻辑判断」）。发现需要按自定义字典值分支时，回到 `be-dict` 决策准则重新评估——该选项集应改为枚举字典（后端写 C# 枚举）；仅需展示差异的场景用 `*_label` 或 `tag_type` 驱动样式，不做值分支。

## 前后端速查对照表

| 操作 | 枚举字典（`dict_source=0`，int） | 自定义字典（`dict_source=1`，string） |
|------|------------------|----------------------|
| 取选项 | `useDict('status')` | `dictApi.getDictDataByType('user_source')` |
| 接口 | `GET /api/manager/dict/options/{dict_type}` | `GET /api/manager/dict/data/type/{dict_type}` |
| 选项类型 | `EnumItem { value, label }` | `DictOption { dict_label, dict_value, css_class, tag_type }`（`getDictDataByType` 的返回类型；完整项 `DictDataItem` 只出现在 `getDictDataList` 分页列表） |
| 表单字段类型 | `number` | `string` |
| el-option `:value` | `o.value` | `o.dict_value` |
| el-option `:label` | `o.label` | `o.dict_label` |
| 提交 | number | string |
| 业务判断 | 镜像 TS enum 成员比较（场景 E） | **不参与**业务分支判断 |
| 后端 label 来源 | `EnumHelper.GetLabel(enumType, int)` | `DictCache.GetDictData(type)` + LINQ 查找 |
| 前端缓存 | `useDict` 自带（dict store） | 需自行 `ref` 缓存（或仿 `useDict` 封装一个 string 版） |

## 类型定义

两类选项类型不同，注意导入路径与字段名：

```ts
// 枚举字典选项（来自 /dict/options，useDict 内部使用）
interface EnumItem {
  value: number      // 枚举数值，int
  label: string      // 显示文字
  name?: string      // 枚举成员名
}

// 自定义字典完整数据项（getDictDataList 分页列表的返回项）
// 从 @/api/types/dict 导入 DictDataItem
interface DictDataItem {
  id: number
  dict_type: string
  dict_label: string      // 显示文字
  dict_value: string      // 实际存储值，string
  dict_sort: number
  css_class: string       // CSS 样式类名
  tag_type: string        // el-tag 的 type
  status: number          // 0=正常 1=停用
  status_label?: string
  remark: string
  // ... 以及 created_by/created_time/updated_by/updated_time 等审计字段
}


// 自定义字典选项（getDictDataByType 的返回类型，来自 /dict/data/type，对齐后端 DictOptionMap）
// 仅这四个字段，不含 id / dict_sort / status 等；下拉/筛选用 DictOption
// 从 @/api/types/dict 导入 DictOption
interface DictOption {
  dict_label: string      // 显示文字
  dict_value: string      // 实际存储值，string
  css_class: string | null  // CSS 样式类名（后端未设置为 null）
  tag_type: string | null   // el-tag 的 type（后端未设置为 null）
}
```

## 端到端示例：新增「用户来源 user_source」（自定义字典）

| # | 角色 | 动作 |
|---|------|------|
| 1 | 运营 | 字典管理页建类型 `user_source`（dict_source=1），添加：网页=`web`、APP=`app`、小程序=`mini_program` |
| 2 | 后端实体 | `SysUserModel` 加 `public string user_source` |
| 3 | 后端 EF 配置 | text 列 + 注释 |
| 4 | 后端响应 DTO | `UserItemMap` 加 `user_source` + `user_source_label`，Service 用 `DictCache.GetDictData("user_source")` 建查找表回填 |
| 5 | 后端创建/更新 DTO | 加 `string user_source` |
| 6 | 后端查询 DTO + Service | 加 `string? user_source`，Service 按 string 匹配 |
| 7 | 前端表单 | `getDictDataByType('user_source')` 取选项，`form.user_source: string`，`:value="o.dict_value"` |
| 8 | 前端表格 | `prop="user_source_label"` |
| 9 | 前端提交 | 直接发 string |

> 后端各步骤细节见 `be-dict` §7。

## 常见坑

1. **别用 `useDict` 取自定义字典**——`useDict` 打 `/options`（枚举反射），自定义字典不在 `SystemEnumRegistry` 里，返回空数组。必须用 `getDictDataByType`。
2. **字段名别搞混**：`EnumItem` 是 `value/label`，`DictOption` 是 `dict_value/dict_label`。混用会导致 `:value` 绑空。
3. **前端别用 `EnumHelper` / `DictDataView.GetLabel` 概念**——那是后端工具（`EnumHelper` 只认 C# 枚举，`DictDataView` 是后端 POCO 无查询方法）。前端拿到的 `*_label` 后端已经填好，直接用即可。
4. **表单字段类型必须匹配**：枚举字典→`number`，自定义字典→`string`。混用会导致 el-select 的 `v-model` 与 `:value` 类型不等、下拉无法回显选中态。
5. **别硬编码 `XXX_OPTIONS` 选项数组**——唯一事实来源是后端枚举/字典，前端硬编码改了会漏。
6. **表格列别用 `useDict.formatLabel` 翻译**——直接用后端 `*_label` 字段；`formatLabel` 仅用于后端未给 label 的零星非表格场景。
7. **TS `enum` 的取舍**——后端字典驱动字段**默认不定义** TS enum（纯展示 / 提交 / 筛选用 `number`/`string` + `useDict`/`getDictDataByType`）；但**参与业务判断**的枚举字典（int）字段**必须**定义镜像后端的 TS enum 并用成员比较（场景 E），禁止 `=== 0` 裸数字。纯前端常量照旧用 TS enum（与 `fe-api` 核心约定 #7 一致）。

## 代码审查清单

- [ ] 下拉选项没有硬编码：枚举字典用 `useDict(dictType)`、自定义字典用 `dictApi.getDictDataByType(type)`；没有用 `useDict` 取自定义字典，也没有 `XXX_OPTIONS` 写死的数组
- [ ] 两类字典没有混用接口：枚举字典走 `/options`（int）、自定义字典走 `/data/type`（string）；选项字段名对（`EnumItem` 用 `value` / `label`，`DictOption` 用 `dict_value` / `dict_label`）
- [ ] 表单字段类型匹配：枚举字典 `number`、自定义字典 `string`；提交的是数值 / 编码，没有提交 label 字符串或枚举名
- [ ] 表格列直接用后端 `*_label`，没有前端翻译，没有用 `useDict.formatLabel`
- [ ] 参与业务判断的枚举字典字段定义了镜像后端的 TS enum（成员数值与后端 `[EnumMeta]` 显式赋值一致、每个成员有 JSDoc），判断写枚举成员，没有 `=== 0` 这类裸数字或硬编码字符串
- [ ] 纯展示 / 提交 / 筛选的字典字段没有定义 TS enum（维持 `number` / `string`）；自定义字典的值没有参与业务分支判断
- [ ] 小程序工程没有照搬本文的 Element Plus 用法（App 端目前没有字典端点，字典驱动字段由业务接口带 `*_label`）

## 相关规则

- `be-dict`：后端枚举字典与自定义字典规范——前后端配套，字段类型与接口先由它定。
- `flow-frontend`：前端开发环节的流程与端通用约定（接口调用与加载、代码注释规范）。
- `fe-api`：TS 枚举规范（纯前端常量与业务判断镜像 enum 用 TS enum；纯展示字典字段用 `number` / `string`）——本技能场景 E 与常见坑第 7 条的出处。
- `fe-admin` / `fe-miniapp`：含字典列的表格、表单所在的页面模板。
