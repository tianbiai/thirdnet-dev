# 生产构建 Mock 数据剥离机制

> 何时需要读：当你要修改 `vite.config.ts` 中的 `mockDataStripPlugin`、排查生产包是否真正不含 Mock 数据、为新前端工程（Web / 小程序 minigram——这些是**构建目标/工程目录**，与端无关；前端按工程分端、契约层照各工程的既有布局）配备该插件，或排查 tree-shaking 失效问题时再读。日常切换 Mock 开关无需读。

生产构建（`vite build`）**且 Mock 关闭**时，通过自定义 Vite 插件 `mockDataStripPlugin()`（`vite.config.ts`）剥离 Mock 数据，配合 `MOCK_ENABLED` 静态为 `false` 让 Mock 分支成为死代码被 tree-shaking 移除。Mock 开启的生产构建（原型/演示）不剥离。

**桩必须保持原导出的形状。** 管理后台工程（参考工程与脚手架模板）按原导出逐个生成同形状的空值——数组 → `[]`、对象 → `{}`、函数 / 类 → 空壳、`Map` / `Set` → 空容器（脚手架模板自 `create-thirdnet-admin` 0.0.49 起；0.0.44 ~ 0.0.48 一律 `{}`，0.0.43 及更早一律 `[]`）。小程序工程自 `create-thirdnet-uniapp` 0.0.11 起同实现（`vite-plugins/` 下同样两个文件；0.0.10 及更早一律 `{}`，靠「Mock 数据只在方法里读」不出事，见「桩的形状为什么重要」）。

## 插件在哪、怎么挂载

管理后台工程的实现是两个文件，参考工程 `frontend/web/` 与脚手架模板（`create-thirdnet-admin` 生成项目的 `vite-plugins/`）是同一份：

| 文件 | 职责 |
|---|---|
| `vite-plugins/mock-data-strip-plugin.ts` | Vite 插件本体：拦截导入、读原文件、把生成桩的事交给下一个文件（全文见下节） |
| `vite-plugins/mock-data-stub.ts` | 纯函数 `generateMockDataStub(code, fileName?)`：用 TypeScript 编译器 API 读顶层导出，源码进、桩源码出（形状规则见「桩的形状规则」） |

`vite.config.ts` 里的挂载（参考工程与脚手架模板的 override 文件写法相同）：

```typescript
import { mockDataStripPlugin } from './vite-plugins/mock-data-strip-plugin'

export default defineConfig(({ command, mode }) => {
  // 取 loadEnv 的结果：.env 文件与命令行变量都生效
  const env = loadEnv(mode, process.cwd(), '')
  const mockEnabled = env.VITE_MOCK_ENABLED === 'true'
  return {
    plugins: [
      // 生产构建时剥离 Mock 数据（开启 Mock 的构建不剥离，否则页面拿到的是空桩数据）
      command === 'build' && !mockEnabled ? mockDataStripPlugin(path.resolve(__dirname, 'src')) : null,
      // Mock 关闭的构建删除仅供 mock 使用的 public 文件
      command === 'build' && !mockEnabled ? stripMockPublicFilesPlugin(mockEnabled) : null,
      viteCompression({ algorithm: 'gzip', threshold: 10240, deleteOriginFile: false }),
    ].filter(Boolean) as Plugin[],
  }
})
```

- `loadEnv(mode, process.cwd(), '')`：第三参给空串，`.env` 文件与命令行变量都读得到。不要改成读 `process.env`——Vite 的 `loadEnv` 不会把 `.env` 文件里的值写进 `process.env`，那样只在命令行设了变量时生效。
- `stripMockPublicFilesPlugin(mockEnabled)`：两个 `vite.config.ts` 各自定义一份，Mock 关闭的构建在 `closeBundle` 里删掉 `dist/` 中来自 `public/` 的文件（changelog 阅读器等演示文件）。
- `viteCompression`：生产构建预压缩（gzip）。

## mock-data-strip-plugin.ts 全文

下面是 `frontend/web/vite-plugins/mock-data-strip-plugin.ts` 的全文（框架仓 `main` 当前版本，随 `create-thirdnet-admin` 0.0.52 下发）。给新工程配备时连同 `mock-data-stub.ts` 一起拷进 `vite-plugins/`，不要重新实现：

```typescript
// ============================================================================
// 生产构建 Mock 数据剥离插件 —— 参考工程与模板的 vite.config.ts 共用
// ============================================================================
// 生产构建且 VITE_MOCK_ENABLED=false 时，拦截 @/mock/data/ 导入，读取原文件的导出，
// 按原导出的形状生成空桩模块（./mock-data-stub.ts），让 Mock 实现成为死代码被
// tree-shaking 裁掉。
//
// 桩的形状必须与原导出一致：此前一律生成 `{}`，Mock API 模块里
// `let stored = [...mockXxxList]` 这类顶层语句在 Mock 类被裁掉后仍留在 chunk 里，
// 求值成 `[...{}]` 直接抛 TypeError，页面 chunk 加载失败白屏
// （2026-12-19 回归，create-thirdnet-admin 0.0.44 起）。
//
// 交不出同形状的桩就让构建失败、点名这条导入（2026-12-24 起）：原文件找不到、带了 ?raw
// 以外的 query、是 .json 模块。此前找不到时静默回 `export {}`，消费方的具名导入要到
// Rollup 链接期才报「is not exported by」，报错落在消费方，指不到真正读不到的那个 mock 数据文件。
//
// 用法：plugins 里按需挂载——`command === 'build' && !mockEnabled ? mockDataStripPlugin(srcDir) : null`。
// dev / 单测 / 开启 Mock 的构建都不经过本插件，种子数据照常加载。
// ============================================================================

import fs from 'fs'
import path from 'path'
import type { Plugin } from 'vite'

/** 虚拟模块 ID 前缀：每个数据模块对应一个唯一的桩模块 */
const STUB_PREFIX = '\0mock-stub:'

/** 导入路径末尾的 query / hash（`?raw` 这类后缀）：解析文件路径前先摘掉，原样留在虚拟 ID 末尾 */
const SUFFIX_RE = /[?#].*$/

/**
 * 不带扩展名的导入补哪些扩展名：与 Vite 默认的 `resolve.extensions` 同一组、同一顺序
 * （不含 `.json`，见 load 里的说明）。同名多个扩展名时 dev 下加载的也是排在前面的那个，桩要与它一致。
 */
const EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx']

function isFile(file: string): boolean {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false
}

/**
 * @param srcDir 项目 src 目录绝对路径（`@` 别名指向的目录；importer 缺失时的解析基准）
 */
export function mockDataStripPlugin(srcDir: string): Plugin {
  return {
    name: 'mock-data-strip',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!source.includes('/mock/data/')) return null
      const suffix = SUFFIX_RE.exec(source)?.[0] ?? ''
      // 从 importer 推算真实路径，生成唯一虚拟 ID
      const fileSource = source.slice(0, source.length - suffix.length)
      const resolved = path.resolve(path.dirname(importer || srcDir), fileSource.replace('@/', ''))
      return STUB_PREFIX + resolved + suffix
    },
    load: async (id) => {
      if (!id.startsWith(STUB_PREFIX)) return null
      const stubId = id.slice(STUB_PREFIX.length)
      const suffix = SUFFIX_RE.exec(stubId)?.[0] ?? ''
      const realPath = stubId.slice(0, stubId.length - suffix.length)
      const query = suffix.split('#')[0]

      // 找原文件：原路径、补扩展名、目录下的 index.*
      const candidates = [
        realPath,
        ...EXTENSIONS.map((ext) => realPath + ext),
        ...EXTENSIONS.map((ext) => path.join(realPath, `index${ext}`)),
      ]
      const found = candidates.find(isFile)
      if (!found) {
        throw new Error(
          `[mock-data-strip] 读不到 mock 数据模块，无法按原导出形状生成桩。\n  导入：${stubId}\n  已尝试：${candidates.join('、')}`,
        )
      }
      const unsupported = (reason: string) =>
        new Error(
          `[mock-data-strip] ${reason}。本插件接管所有 /mock/data/ 下的导入，但只为脚本模块（.mjs / .js / .mts / .ts / .jsx / .tsx 与目录 index）和 ?raw 生成桩；请调整这条导入，或把文件挪出 mock/data/。\n  导入：${stubId}`,
        )
      if (query && query !== '?raw') {
        throw unsupported(`不支持带 ${query} 的 mock 数据导入`)
      }
      // ?raw 模块的导出是 default 字符串（源码全文）：剥离后是空串
      if (query) return "export default ''"
      if (/\.json$/i.test(found)) {
        throw unsupported(`不支持 JSON 形式的 mock 数据模块（${path.relative(srcDir, found)}）`)
      }

      // 按原导出的形状生成空桩。TypeScript 只在这里按需加载——只在真正剥离数据的生产
      // 构建里付这份启动开销
      const { generateMockDataStub } = await import('./mock-data-stub')
      return generateMockDataStub(fs.readFileSync(found, 'utf-8'), found)
    },
  }
}
```

> 上文是框架仓 `main` 当前的文件（2026-12-24 对照，随 `create-thirdnet-admin` 0.0.52 下发）。头注释里的「Rollup 链接期」是框架仓原话——
> Vite 8 的打包器是 Rolldown（工程里已经没有 `rollup` 依赖），本文其余地方只写「打包器」。导入路径的解析规则见下一节。



## 导入路径怎么解析（`create-thirdnet-admin` 0.0.52 起）

插件接管所有 `/mock/data/` 下的导入（`resolveId` 只看路径里有没有这个子串），`load` 里按下面的次序找原文件，找到了才按形状生成桩：

1. 导入路径末尾的 query / hash（`?raw` 这类后缀）先摘掉，解析文件时不带它，原样留在虚拟模块 ID 的末尾。
2. 候选文件依次是：原路径 → 补扩展名 `.mjs` / `.js` / `.mts` / `.ts` / `.jsx` / `.tsx`（与 Vite 默认的 `resolve.extensions` 同一组、同一顺序）→ 目录下的 `index.<扩展名>`。同名多个扩展名时 dev 下加载的也是排在前面的那个，桩要与它一致。
3. 一个候选文件都找不到 → **构建失败**：抛 `[mock-data-strip] 读不到 mock 数据模块…`，报错里点名这条导入与已试过的全部路径——错误落在真正读不到的那个 mock 数据文件上，不在消费方。
4. 带了 `?raw` 以外的 query（如 `?url`、`?inline`）→ 构建失败（`不支持带 ?xxx 的 mock 数据导入`），提示调整这条导入或把文件挪出 `mock/data/`。
5. `?raw` → 桩是 `export default ''`（源码全文剥离后是空串）。
6. 原文件是 `.json` → 构建失败（`不支持 JSON 形式的 mock 数据模块`）；扩展名候选里没有 `.json`，只有导入路径自己写了 `.json` 才会命中。

版本差异：`create-thirdnet-admin` 0.0.51 及更早只试原路径、`.ts`、`.js` 三个候选，读不到原文件时静默回 `export {}`——消费方的具名导入要到链接期才报「is not exported by」，报错落在消费方、指不到真正读不到的那个文件；那时也不摘 query，带 `?raw` 的导入同样落到「读不到」。0.0.52 起按上面的口径解析与失败，脚手架模板随 `frontend/create-thirdnet-admin/overrides/vite.config.ts` 下发（Web 前端 v0.3.32）。

## 桩的形状规则（mock-data-stub.ts）

用 TypeScript 编译器 API 读原文件的顶层导出（注释与字符串里的 `export`、多行声明都处理正确），逐个生成同形状的空值；TypeScript 只在真正剥离数据的生产构建里按需加载。源码以工程里 `vite-plugins/mock-data-stub.ts` 为准，规则如下：

| 原导出 | 桩 |
|---|---|
| 类型注解为数组（`T[]` / `readonly T[]` / `Array<T>` / `ReadonlyArray<T>`）；或初始化是数组字面量、`Array` / `Array.from` / `Array.of` / `Object.keys` / `Object.values` / `Object.entries` 的调用、对接收者为数组 / 字符串的 `map` / `filter` / `slice` 等序列方法的调用 | `[]` |
| 对象字面量；`new X()`（`X` 不是数组或容器）；推断不出形状的 | `{}` |
| 字符串 / 数字 / 布尔 / bigint 字面量，或类型注解就是这几种基本类型 | `''` / `0` / `false` / `0n` |
| `null` | `null` |
| 箭头函数 / 函数表达式 / 函数声明 | `() => {}` / `function 名() {}` |
| 类声明 / 类表达式 | `class 名 {}` / `class {}` |
| `new Map()` / `new Set()` / `new WeakMap()` / `new WeakSet()` | 同类空容器 |
| 枚举 | `{}` |
| `export const a = b`（别名） | 沿用 `b` 的形状 |

- `interface` / `type` 等纯类型导出不产出；没有任何运行时导出时桩为 `export {}`。
- **不处理的写法**：`export * from`、`export { x } from './y'`、解构导出、`namespace`、`export import`。桩里没有这个名字，消费方一导入就在构建期报「not exported」——宁可构建失败，不留运行期隐患。
- `export default`：指向顶层名字时沿用它的形状；匿名函数 / 类给空壳；其余 `export default {}`。

## 桩的形状为什么重要

2026-12-19 的回归（影响 `create-thirdnet-admin` 0.0.44 ~ 0.0.48）：剥离插件一律生成 `{}`，而某个 Mock API 模块顶层写了 `let stored = [...mockList]`。生产构建里 Mock 类被 tree-shaking 裁掉了，这条模块顶层语句却还留在 chunk 里，求值成 `[...{}]` → `TypeError: {} is not iterable`，页面 chunk 一加载就抛错、白屏。只在生产包出现——开发服务器与跑在 dev server 上的 E2E 都复现不了，E2E 全绿盖不住。两条结论：

- **给新工程配备剥离时复用上面两个文件**，不要用正则提导出名再一律写 `{}` 或 `[]`（`[]` 同样错：按对象访问导出的消费方会坏）。
- **Mock 数据只在 `MockXxxApi` 的方法 / 构造函数（或惰性初始化的函数）里读，不在模块顶层展开。** 模板两端的 Mock API 模块都是这么写的：管理后台工程是 `let storedX: T[] | null = null` 的惰性副本，小程序工程在方法里 `[...MOCK_ANNOUNCEMENTS]`。`create-thirdnet-uniapp` 0.0.10 及更早的剥离一律 `{}`，靠的就是这一条。

## 拦截范围（重要）

插件**只拦截 `/mock/data/`**（Mock 数据文件），**不拦截 `/mock/api/`**。

- `/mock/data/**`：被替换为空桩模块（两个模板工程都保持原导出的形状），真实 Mock 数据不进生产包。
- `/mock/api/**`（`MockXxxApi` 类）：不靠本插件。它通过 `MOCK_ENABLED=false` 让工厂函数中 `new MockXxxApi()` 所在分支不可达，再由打包器 tree-shaking 移除整个类（Vite 8 的打包器是 Rolldown）。

开发模式（`command !== 'build'`）插件不启用，Mock 模块正常加载。**Mock 开启的生产构建**（`command === 'build'` 且 `VITE_MOCK_ENABLED=true`，即原型/演示构建）也不启用——此时 Mock 分支存活，需保留真实 Mock 数据。

## 原理

生产构建**且 Mock 关闭**时（`command === 'build' && !mockEnabled`），所有 `/mock/data/**` 的导入被 `mockDataStripPlugin` 拦截，替换为「每个具名导出 = 同形状空桩」的虚拟桩模块。由于 `MOCK_ENABLED` 静态为 `false`，工厂函数中 `new MockXxxApi()` 所在分支不可达，打包器 tree-shaking 移除该分支；Mock 数据本身已被桩替换，最终产物中不含真实 Mock 数据。若 Mock 开启（原型/演示构建），插件不挂载，`/mock/data/**` 原样保留供演示。

**切换流程**：通过环境变量 `VITE_MOCK_ENABLED`（开发期 `.env`）控制，无需手动改配置。工厂函数在模块初始化时执行一次，运行期间不再切换。

## Web 与小程序端一致性

`fe-api` 覆盖 Web 与 uniapp 小程序两端，`mockDataStripPlugin` 因此**两端都要有**；`create-thirdnet-uniapp` 0.0.11 起两端同一套实现（两侧 `vite-plugins/` 副本由框架仓的 `vite-plugins-sync.test.js` 守卫同步）：

- **管理后台工程**：`vite-plugins/` 里的两个文件（见上），按形状生成桩。
- **小程序工程**（`frontend/minigram/vite.config.ts`）：函数形式 `defineConfig(({ command, mode }) => …)`、`loadEnv(mode, process.cwd(), '')`，同样从 `./vite-plugins/mock-data-strip-plugin` 导入并传 `path.resolve(__dirname, 'src')`。另挂 `stripMockStaticFilesPlugin({ mockEnabled, outputDir: uniOutputDir() })`（`./vite.plugins.ts`），剔除仅供 mock / 演示使用的 static 文件；生产构建且 Mock 关闭时先过 `validateProdBuildEnv(env)`（`./build-guards.ts`，缺必需变量直接终止构建）。`create-thirdnet-uniapp` 0.0.10 及更早的模板是把无参插件直接写在 `vite.config.ts` 里、每个具名导出的桩是 `{}`。

给新的 uniapp 工程、或 `create-thirdnet-uniapp` 0.0.10 及更早生成的存量工程配备时，照管理后台工程的做法：把 `vite-plugins/` 两个文件拷进来，按上文的写法挂载。`vite.config.ts` 常写成对象形式 `defineConfig({...})`，对象形式拿不到 `command` / `mode`，插件守卫失效——必须用函数形式：

```typescript
// frontend/minigram/vite.config.ts
import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import path from 'path'
import { mockDataStripPlugin } from './vite-plugins/mock-data-strip-plugin'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const mockEnabled = env.VITE_MOCK_ENABLED === 'true'
  return {
    plugins: [
      uni(),
      command === 'build' && !mockEnabled ? mockDataStripPlugin(path.resolve(__dirname, 'src')) : null,
    ].filter(Boolean),
  }
})
```

> 两个模板工程的 `defineConfig` 都已是函数形式；只有存量 uniapp 工程要改成函数形式（并解构 `mode`）。

## 生产包验证

> 仅适用于 **Mock 关闭**的正式/测试构建。原型/演示构建（`VITE_MOCK_ENABLED=true`）产物**应含** Mock 数据，本验证不适用。

构建后验证生产包确实不含 Mock 数据：在产物目录（如 `dist/`）grep 一个**只存在于 `mock/data/**`** 的特征字面量（如某条 mock 订单号、测试手机号），应**无命中**。

> 注意：`mock/api/**` 的 Mock 类方法体中硬编码的值（如某些测试手机号）即使成为死代码也可能在 tree-shaking 阶段残留——这是 Mock 类死代码遗留（与 web 一致）。因此验证字面量应挑选 `mock/data` 文件**独有**的，而非 `mock/api` 类方法体里的。

「不含 Mock 数据」不等于「产物能加载」。参考工程 `npm run build` / `npm run build:proto` 在 `vite build` 之后还会跑 `scripts/check-prod-bundle.mjs`（逐个 import 产物的 chunk，加载期抛错即构建失败）；脚手架模板的 `build` 脚本只有 `vite build`（2026-12-21 看 `frontend/create-thirdnet-admin/template/package.json`），生成项目没有这一步——改过 `vite.config.ts`、Mock 实现或路由懒加载之后，生产包要在真实后端上把关键页面点开看一遍，开发服务器与跑在 dev server 上的 E2E 都走不到只在构建期执行的逻辑。

## 生产环境剥离开发辅助文案

帮助气泡文案、操作提示、开发辅助说明等仅用于演示/调试的文本，不能仅靠 `v-if` 隐藏——字符串本身仍会进入生产 JS bundle。必须通过 `MOCK_ENABLED` 条件守卫，让 Vite 在生产构建时通过 dead code elimination 彻底移除：

```typescript
// ✅ 正确：MOCK_ENABLED 生产构建时静态为 false，整个分支被 tree-shake 掉
const helpContent = MOCK_ENABLED
  ? '本页面用于管理订单，支持筛选、导出和批量操作'
  : ''

// ❌ 错误：字符串字面量会被直接打包进生产 bundle
const helpContent = '本页面用于管理订单，支持筛选、导出和批量操作'
```

适用于所有仅面向开发/演示的辅助文本，包括但不限于 HelpBubble 的 `content` prop。

## 通用性

该实现不绑定具体项目或模块：

- `source.includes('/mock/data/')` 按路径子串拦截——任何模块只要数据放在 `mock/data/` 下都自动覆盖，**新增模块无需改插件**。
- `srcDir` 由挂载处传入（`path.resolve(__dirname, 'src')`）：`@` 别名指向的目录，只在 importer 缺失时作解析基准；其余导入从 importer 所在目录推算。
- 候选扩展名按 Vite 默认的 `resolve.extensions` 同一组、同一顺序（`.mjs` / `.js` / `.mts` / `.ts` / `.jsx` / `.tsx`），再试目录下的 `index.*`；交不出同形状的桩（读不到原文件、`?raw` 以外的 query、`.json` 模块）就让构建失败并点名这条导入——见上文「导入路径怎么解析」（`create-thirdnet-admin` 0.0.52 起）。
- `@/`→`src/` 是所有 ThirdNet 前端标准别名。

唯一前提是项目布局约定：vite.config 在工程根、源码在 `src/`、mock 数据在 `src/mock/data/`、别名 `@/`→`src/`——这正是 `fe-api` 在「目录结构」中规定的标准布局，所有遵循该技能的项目都满足。
