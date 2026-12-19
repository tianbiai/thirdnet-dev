# 生产构建 Mock 数据剥离机制

> 何时需要读：当你要修改 `vite.config.ts` 中的 `mockDataStripPlugin`、排查生产包是否真正不含 Mock 数据、为新前端工程（Web / 小程序 minigram——这些是**构建目标/工程目录**，与端无关；前端按工程分端、契约层照各工程的既有布局）配备该插件，或排查 tree-shaking 失效问题时再读。日常切换 Mock 开关无需读。

生产构建（`vite build`）**且 Mock 关闭**时，通过自定义 Vite 插件 `mockDataStripPlugin()`（`vite.config.ts`）剥离 Mock 数据，配合 `MOCK_ENABLED` 静态为 `false` 让 Mock 分支成为死代码被 tree-shaking 移除。Mock 开启的生产构建（原型/演示）不剥离。

## 完整插件源码（可直接粘贴运行）

下面是一份完整、可直接运行的通用实现——含 `fs` 读文件、`@/` 别名解析、导出名提取、空桩生成、`loadEnv` 读 Mock 开关、`command === 'build' && !mockEnabled` 双守卫、`.filter(Boolean)` 挂载。它**不是** `frontend/web/vite.config.ts` 的逐字拷贝，与真实文件的差异如下：

- **桩值**：本块统一给空数组 `[]`；`frontend/web/vite.config.ts` 与脚手架所用 `frontend/create-thirdnet-admin/overrides/vite.config.ts` 均统一给空对象 `{}`（空数组会破坏消费方对导出的对象访问类型）。**两种统一写法都不安全**：数组导出的桩是 `{}`、或对象导出的桩是 `[]`，生产包加载该 chunk 就抛错、页面白屏，见下文「桩必须保持导出形状」。
- **`resolveId`**：本块对 `@/` 别名基于 `srcDir` 解析；两处真实文件均为 `source.replace('@/', '')` 后按 importer 目录解析。
- **`loadEnv`**：本块为 `loadEnv(mode, process.cwd())`（默认只读 `VITE_` 前缀）；两处真实文件均为 `loadEnv(mode, process.cwd(), '')`。
- **额外插件**：两处真实文件（参考工程与脚手架 override）都另配有 `stripMockPublicFilesPlugin`（Mock 关闭的构建删除 `dist/` 中来自 `public/` 的文件）与 `viteCompression`（gzip 预压缩）；只有下面这份通用粘贴示例没有。

照抄本块即可运行（桩值是统一的，有上面说的已知风险——新工程照抄后按「桩必须保持导出形状」一节补上形状判断）；要与现有工程逐字一致时，以该工程的 `vite.config.ts` 为准：

```typescript
// vite.config.ts
import { defineConfig, loadEnv, type Plugin } from 'vite'
import path from 'path'
import fs from 'fs'

/**
 * 生产构建 Mock 数据剥离插件
 *
 * 仅在「生产构建（command === 'build'）且 Mock 关闭（VITE_MOCK_ENABLED !== 'true'）」时由
 * defineConfig 挂载。挂载后拦截 @/mock/data/ 导入，读取原文件导出名称，生成等价的空数组桩模块。
 * 配合 MOCK_ENABLED=false 让 new MockXxxApi() 分支成为死代码，被 tree-shaking 移除。
 *
 * Mock 开启的生产构建（原型/演示，VITE_MOCK_ENABLED=true）不挂载本插件——此时 Mock 分支是
 * 存活分支，剥离 /mock/data/ 会让演示界面拿不到数据。
 *
 * 拦截范围仅 /mock/data/（数据层）；/mock/api/（Mock 类）靠 MOCK_ENABLED + tree-shaking。
 */
function mockDataStripPlugin(): Plugin {
  const prefix = '\0mock-stub:'
  // 注：__dirname 在 vite.config.ts 中可用 —— vite 加载配置时会 shim（非 Node 原生 ESM 行为）。
  const srcDir = path.resolve(__dirname, 'src')

  return {
    name: 'mock-data-strip',
    enforce: 'pre',
    resolveId(source, importer) {
      // 只拦截路径含 /mock/data/ 的导入
      if (!source.includes('/mock/data/')) return null
      // @/ 别名基于 srcDir 解析；其余按 importer 相对解析
      const resolved = source.startsWith('@/')
        ? path.resolve(srcDir, source.slice(2))
        : path.resolve(path.dirname(importer || srcDir), source)
      return prefix + resolved
    },
    load(id) {
      if (!id.startsWith(prefix)) return null
      const realPath = id.slice(prefix.length)

      // 尝试读取原 mock 文件
      const candidates = [realPath, realPath + '.ts', realPath + '.js']
      let content: string | null = null
      for (const p of candidates) {
        try { content = fs.readFileSync(p, 'utf-8'); break } catch { /* next */ }
      }
      if (!content) return 'export {}'

      // 提取所有具名导出
      const names = [...content.matchAll(/export\s+(?:const|let|var|function|class)\s+(\w+)/g)]
        .map(m => m[1])
      if (names.length === 0) return 'export {}'

      // 生成空桩。桩值影响正确性——它不是「死代码的占位」：消费方在模块顶层读它时（如 Mock 实现里的
      // `let stored = [...list]`），桩的形状不对，生产包的 chunk 一求值就抛错、页面白屏。
      // 本块与真实模板（web 参考工程与 create-thirdnet-admin override）都是统一桩值（这里 []，真实文件 {}）——
      // 已知风险，按原导出的形状给的做法见下文「桩必须保持导出形状」；与现有工程逐字一致时以工程文件为准
      return names.map(n => `export const ${n} = []`).join('\n')
    },
  }
}

export default defineConfig(({ command, mode }) => {
  // 仅「生产构建 + Mock 关闭」时启用剥离：
  //   MOCK_ENABLED=false（正式/测试）→ 剥离 /mock/data/，配合 tree-shaking 移除 Mock 类
  //   MOCK_ENABLED=true（原型/演示构建）→ 不剥离，保留真实 Mock 数据供演示
  //
  // 注：MOCK_ENABLED（import.meta.env.VITE_MOCK_ENABLED）在 vite.config.ts 作用域不可用，
  //     配置期必须用 loadEnv(mode, process.cwd()) 读 .env。
  const env = loadEnv(mode, process.cwd())
  const mockEnabled = env.VITE_MOCK_ENABLED === 'true'
  return {
    plugins: [
      // 其它插件保持不变：
      //   web      → vue() / AutoImport / Components ...
      //   minigram → uni()
      command === 'build' && !mockEnabled ? mockDataStripPlugin() : null,
    ].filter(Boolean),
  }
})
```

## 拦截范围（重要）

插件**只拦截 `/mock/data/`**（Mock 数据文件），**不拦截 `/mock/api/`**。

- `/mock/data/**`：被替换为空桩模块（上面这份示例与两处真实文件目前都是统一的桩值——已知风险，见下文「桩必须保持导出形状」），真实 Mock 数据不进生产包。
- `/mock/api/**`（`MockXxxApi` 类）：不靠本插件。它通过 `MOCK_ENABLED=false` 让工厂函数中 `new MockXxxApi()` 所在分支不可达，再由 Rollup tree-shaking 移除整个类。

开发模式（`command !== 'build'`）插件不启用，Mock 模块正常加载。**Mock 开启的生产构建**（`command === 'build'` 且 `VITE_MOCK_ENABLED=true`，即原型/演示构建）也不启用——此时 Mock 分支存活，需保留真实 Mock 数据。

## 原理

生产构建**且 Mock 关闭**时（`command === 'build' && !mockEnabled`），所有 `/mock/data/**` 的导入被 `mockDataStripPlugin` 拦截，替换为「每个具名导出 = 空桩（模板为 `{}`）」的虚拟桩模块。由于 `MOCK_ENABLED` 静态为 `false`，工厂函数中 `new MockXxxApi()` 所在分支不可达，Rollup tree-shaking 移除该分支；Mock 数据本身已被桩替换，最终产物中不含真实 Mock 数据。若 Mock 开启（原型/演示构建），插件不挂载，`/mock/data/**` 原样保留供演示。

**切换流程**：通过环境变量 `VITE_MOCK_ENABLED`（开发期 `.env`）控制，无需手动改配置。工厂函数在模块初始化时执行一次，运行期间不再切换。

## Web 与小程序端一致性

`api-typescript-spec` 覆盖 Web 与 uniapp 小程序两端，`mockDataStripPlugin` 因此**两端都需配备**：`frontend/web/vite.config.ts` 与 `frontend/minigram/vite.config.ts` 直接复用同一个 `mockDataStripPlugin` 函数即可。

**小程序端关键差异**：`frontend/minigram/vite.config.ts` 默认常写成对象形式 `defineConfig({...})`，对象形式拿不到 `command`/`mode`，插件守卫失效。必须改为**函数形式** `defineConfig(({ command, mode }) => ({...}))` 才能既按 `command === 'build'` 启用插件、又用 `loadEnv(mode, ...)` 读 Mock 开关：

```typescript
// frontend/minigram/vite.config.ts
import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
// mockDataStripPlugin 定义同上文（两端可共享一个文件导入，或各自内联同一函数）

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd())
  const mockEnabled = env.VITE_MOCK_ENABLED === 'true'
  return {
    plugins: [
      uni(),
      command === 'build' && !mockEnabled ? mockDataStripPlugin() : null,
    ].filter(Boolean),
  }
})
```

> Web 端 `defineConfig` 已是函数形式；只在小程序端需注意从对象形式改为函数形式（并解构 `mode`）。

## 桩必须保持导出形状

桩替换的是「同一个 import」，消费方按原来的形状用它。**桩的值不是占位，会影响正确性**——「`MOCK_ENABLED=false` 时 Mock 分支
是死代码，桩给什么都无所谓」只对**不可达**的代码成立；模块顶层的语句不是死代码，打包器不会删。

反例（真实漏检）：桩被统一成 `{}`，而某个 Mock API 模块顶层写着

```typescript
// src/mock/api/manager/order.ts
import { mockList } from '@/mock/data/manager/order'
let stored = [...mockList] // 模块顶层：chunk 一被加载就执行
```

生产包里成了 `[...{}]`——用户打开该页面，chunk 求值即抛 `TypeError: {} is not iterable`，页面白屏。开发服务器不挂载剥离插件，
E2E 全绿；只有生产构建才复现。反过来统一成 `[]` 也一样出事，只是换成按对象访问导出的消费方遭殃。所以桩按**原导出的形状**给：

| 原导出 | 桩 | 不能给 |
|---|---|---|
| `export const list = [...]` | `export const list = []` | `{}`——`[...list]`、`list.map()` 在 chunk 求值时抛错 |
| `export const map = {...}` | `export const map = {}` | `[]`——按对象访问的消费方类型与运行时都不对 |

实现上要做的判断：读不出形状的导出（函数、`[].map(…)` 这类以字面量开头的表达式）不剥离、报构建错误——宁可构建失败，不要生产包白屏。
判断形状别用正则数括号：字符串里的括号、`as const`、`satisfies` 都会骗过它，把合法导出误判成「读不出形状」，构建直接失败（试过，四种写法全中）；
用 TypeScript 编译器 API（`ts.createSourceFile` 读变量声明的类型标注与初始化表达式）才稳。上面的粘贴示例没有做这一步，照抄到新工程时要补。
消费方那一侧同样要守：**Mock 实现只在 `MockXxxApi` 的方法 / 构造函数里读 Mock 数据，不在模块顶层展开**——那样 Mock 分支被消除时，
语句一起消失。

构建配置要有**静态检查或单测**，让改插件、模板升级时先红：

- 单测（Vitest 或 `node --test`）：对一个同时含数组、对象导出的夹具 mock 文件调用插件的 `load`，断言每个桩与原导出形状一致
  （数组导出的桩可迭代）、读不出形状时报错；
- 构建产物上逐页冒烟：桩的形状错误只在运行时暴露，下面的特征字面量检查查不出来——做法见
  [e2e-testing 的 production-build](../../e2e-testing/references/production-build.md)。

两处真实文件的 `vite.config.ts` 仍是统一 `{}` 的写法，上面的粘贴示例是统一 `[]`。真实文件是模板下发的 brand 文件，升级时按合并协议吸收模板的构建配置变更——
在项目里改桩的形状只撑到下一次升级。出了这类问题回报，由模板仓修。

## 生产包验证

> 仅适用于 **Mock 关闭**的正式/测试构建。原型/演示构建（`VITE_MOCK_ENABLED=true`）产物**应含** Mock 数据，本验证不适用。

构建后验证生产包确实不含 Mock 数据：在产物目录（如 `dist/`）grep 一个**只存在于 `mock/data/**`** 的特征字面量（如某条 mock 订单号、测试手机号），应**无命中**。

> 注意：`mock/api/**` 的 Mock 类方法体中硬编码的值（如某些测试手机号）即使成为死代码也可能在 tree-shaking 阶段残留——这是 Mock 类死代码遗留（与 web 一致）。因此验证字面量应挑选 `mock/data` 文件**独有**的，而非 `mock/api` 类方法体里的。

特征字面量检查只证明「Mock 数据没进包」，证明不了「进了包的桩不会让页面白屏」——那要在构建产物上逐页冒烟
（[e2e-testing 的 production-build](../../e2e-testing/references/production-build.md)）。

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

该实现完全通用，不绑定具体项目或模块：

- `source.includes('/mock/data/')` 按路径子串拦截——任何模块只要数据放在 `mock/data/` 下都自动覆盖，**新增模块无需改插件**。
- `srcDir = path.resolve(__dirname, 'src')` 中 `__dirname` 是 vite.config.ts 自身位置，`src` 是 ThirdNet 全前端统一的源码目录约定——约定依赖，非硬编码。
- `@/`→`src/` 是所有 ThirdNet 前端标准别名；`.ts`/`.js` 候选扩展名不限定文件名。

唯一前提是项目布局约定：vite.config 在工程根、源码在 `src/`、mock 数据在 `src/mock/data/`、别名 `@/`→`src/`——这正是 `api-typescript-spec` 在「目录结构」中规定的标准布局，所有遵循该技能的项目都满足。
