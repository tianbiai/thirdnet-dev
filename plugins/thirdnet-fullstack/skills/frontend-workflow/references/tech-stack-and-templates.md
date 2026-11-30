# 技术栈与模板索引（tech-stack-and-templates）

> 本文件是 `frontend-workflow` 技能的技术栈版本矩阵与文档模板索引参考：选型/查版本/找模板时用 Read 打开。强制规则（两类前端都用模板创建、TypeScript 强制）以 SKILL.md 为准。

## 技术栈

**版本原则**：使用稳定生产版本（非 RC/beta/alpha），优先 LTS。具体版本以两个模板的 `package.json` 为准。

| 端                         | 技术栈                                                                      | 模板 |
| -------------------------- | --------------------------------------------------------------------------- | --- |
| **移动端 / 微信小程序** | uni-app（`3.0.0-5030420261029002`）、Vue 3.4.x、Vite 5.x、Pinia 2.x、Sass、`sm-crypto`；请求走 `adapter.uni.ts` 的 `uni.request`（含 AppBasic 签名注入、401 单飞刷新）；UI 只用 uni 内置组件与 `--tn-*` 设计 token，不引第三方组件库 | `create-thirdnet-uniapp`（`uniapp-template-setup`） |
| **Web 端**           | Vue 3.5.x、Vite 8.x、Element Plus 2.x、Vue Router 4.x、Pinia 3.x、Axios 1.x | `create-thirdnet-admin`（`admin-template-setup`） |

- **Pinia 版本选择**：Vue 3.5+ / Vite 8+ 项目使用 Pinia 3.x（以 npm 最新稳定版为准）；Vue 3.4 的小程序模板使用 Pinia 2.x——小程序里不要用 Pinia 3 专属用法，也不要用 Vue 3.5 专属 API（`useTemplateRef`、`useId`、响应式 props 解构）
- **TypeScript 强制**：所有代码 `.ts` 扩展名，Vue 组件 `<script setup lang="ts">`，禁止 `.js`
- **枚举规范**：→ 枚举/字典规范见 `api-typescript-spec`（约定 #7：纯前端常量或业务判断镜像 enum 才用 TS enum）与 `vue-enum-dict`（int/string 字典字段用法、场景 E 业务判断禁裸数字）
- **移动端**：**微信小程序一律 ThirdNet 小程序模板（uni-app），禁止原生小程序 / Taro / mpvue，也禁止用官方脚手架从零搭**；开发用 H5 模式，最终发布微信小程序（`mp-weixin`），代码须兼容 H5 + 小程序
- **主题与样式（小程序）**：浅色 / 深色黑金两套 `--tn-*` token（`styles/tokens.ts` 为唯一色值源）+ 适老化（字号 × `--tn-font-scale`）；页面里不写硬编码色值
- **API 模块**：接口契约策略工厂模式（`IXxxApi` + `RealXxxApi` + `MockXxxApi` + `createXxxApi()`，`VITE_MOCK_ENABLED` 切换；完整规范见 `api-typescript-spec`；契约层落点两个工程不同，见 [project-structure](project-structure.md)）

## 模板文件索引

根据当前任务选择对应模板：

| 场景                 | 模板文件                                                                      | 说明                           |
| -------------------- | ----------------------------------------------------------------------------- | ------------------------------ |
| 创建子项目规格       | [project-spec-template](project-spec-template.md)                     | 子项目级功能说明书             |
| 创建页面规格         | [page-spec-template](page-spec-template.md)                           | 页面级规格（与 .vue 一一对应） |
| 创建变更日志         | [changelog-template](changelog-template.md)                           | 版本历史 + 页面变更记录        |
| 创建 Markdown 查看器 | [markdown-viewer](markdown-viewer.md)                                 | 通用 HTML 页面                 |
| 配置 marked.js       | [marked-js-setup](marked-js-setup.md)                                 | marked.min.js 获取方式         |
| SFC 组件重构         | [sfc-large-component-refactoring](sfc-large-component-refactoring.md) | .vue 行数限制与四步拆分法      |
| 写首页 / 仪表盘 / 多数据区块页面 | [page-loading-examples](page-loading-examples.md)                   | 汇聚接口、并行加载、轮询启停的照写示例 |
