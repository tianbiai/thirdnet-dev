# 下篇 8 先认识 skill 和提示词

> **说明**：上篇的 12 条主线提示词（P1、P2a、P2b、P3～P11）已经实跑验证过，照着做能走通。下篇的示例是按 skill 的说明写的，还没有逐条实跑——照着说一般没问题；要是 AI 没按预期响应，换成上篇的写法，或者带上 skill 的名字说（见 8.3）。

## 8.1 三个词：插件、skill、提示词

| 词 | 大白话 |
|----|--------|
| 插件 | 给 AI 装的一整套「工作手册 + 检查员」。装了 thirdnet-fullstack 插件，AI 就知道这个团队的项目该怎么建、代码该怎么写、测试该怎么跑。 |
| skill（技能） | 插件里的一本本「操作手册」。每一本管一类活：建项目、写页面、跑测试、做审查……AI 遇到对应的活就会翻开照着做。插件里有 24 个自有 skill，另外装了 6 个外部通用 skill。 |
| 提示词 | 你在对话框里对 AI 说的话。不用背命令，用平常的话说清楚要做什么就行；想更稳，可以直接叫 skill 的名字（见 8.3）。 |

## 8.2 一张地图：每个阶段谁在干活

| 阶段 | 你可以直接对话的 skill | 背后自动帮忙的 skill | 去哪章细看 |
|------|----------------------|----------------------|-----------|
| 建项 | thirdnet-fullstack、admin-template-setup、backend-workflow、uniapp-template-setup、net-microservice-generator、thirdnet-mcp-setup | — | 第 9 章 |
| 需求 | thirdnet-fullstack | frontend-workflow、backend-workflow | 第 10 章 |
| 开发 | thirdnet-fullstack、frontend-workflow、api-typescript-spec、admin-template-setup、uniapp-template-setup、vue-enum-dict、design-apple、backend-workflow、net-api-developer、net-efcore-developer、net-auth、net-cache-use、net-background-job、net-enum-dict | 子代理 frontend-developer / backend-developer（AI 分出来的子任务） | 第 11 章 |
| 测试 | e2e-testing | — | 第 12 章 |
| 审查与交付 | fullstack-review、thirdnet-doc-generator、md-to-word | 收尾检查（四道门） | 第 13 章 |
| 进阶与专项 | proto-workflow、thirdnet-template-upgrade、token-usage-analysis、thirdnet-digital-twin | — | 第 14 章 |

**24 个 skill 总表**

**总入口（1 个）**

| skill | 它是干什么的 | 去哪章细看 |
|------|-------------|-----------|
| `thirdnet-fullstack` | 全栈开发总入口：建项目、提需求、开发功能、迭代改动，都从这里开始 | 9、10、11 |

**前端（6 个）**

| skill | 它是干什么的 | 去哪章细看 |
|------|-------------|-----------|
| `frontend-workflow` | 前端开发的流程和规范：需求澄清、页面规格、文档 | 11.3 |
| `api-typescript-spec` | 前端接口契约层：把「假数据」和「真接口」做成同一套接口，可以随时切换 | 11.3 |
| `admin-template-setup` | 管理后台模板的安装和页面写法 | 9.2、11.3 |
| `uniapp-template-setup` | 小程序（uni-app）模板的安装和页面写法 | 9.2、11.3 |
| `vue-enum-dict` | 前端用枚举字典、自定义字典（下拉选项、状态显示） | 11.3 |
| `design-apple` | Apple 风格的配色、字体、圆角、按钮等视觉规范 | 11.3 |

**后端（8 个）**

| skill | 它是干什么的 | 去哪章细看 |
|------|-------------|-----------|
| `backend-workflow` | 后端开发的入口和流程：文档驱动、新模块、技能路由 | 9.2、11.4 |
| `net-api-developer` | 写后端接口：Controller / Service / DTO | 11.4 |
| `net-efcore-developer` | 实体、数据库迁移、批量操作 | 11.4 |
| `net-auth` | 登录认证与权限（角色、菜单、按钮权限） | 11.4 |
| `net-cache-use` | Redis 缓存、分布式锁 | 11.4 |
| `net-background-job` | 后台任务（每隔一段时间自动跑） | 11.4 |
| `net-enum-dict` | 后端枚举字典和自定义字典 | 11.4 |
| `net-microservice-generator` | 新建微服务 | 9.2 |

**质量与交付（4 个）**

| skill | 它是干什么的 | 去哪章细看 |
|------|-------------|-----------|
| `e2e-testing` | E2E 测试：补用例、起环境、跑全量、出报告和覆盖率 | 第 12 章 |
| `fullstack-review` | 全栈代码审查：七个维度，出 `review-report.md` | 13.1 |
| `thirdnet-doc-generator` | 生成交付文档：需求规格、系统设计、用户手册、测试用例、数据库表结构 | 13.3 |
| `md-to-word` | Markdown 转 Word（.docx） | 13.4 |

**专项工具（5 个）**

| skill | 它是干什么的 | 去哪章细看 |
|------|-------------|-----------|
| `proto-workflow` | 原型分支同步（SVN）：建原型分支、和主干互相合并 | 14.1 |
| `thirdnet-template-upgrade` | 把旧项目升级到最新模板 | 14.2 |
| `token-usage-analysis` | 分析当前会话的 Token 消耗 | 14.3 |
| `thirdnet-digital-twin` | 生成园区数字孪生 3D 大屏 | 14.4 |
| `thirdnet-mcp-setup` | 给项目装 Postgres 数据库 MCP（让 AI 能直接查库） | 9.3 |

> 另外还有 6 个外部通用 skill（装插件时一起装的 vue-best-practices 等），AI 写 Vue 代码时会自己参考，不用你点名。

## 8.3 让 skill 干活的三种方式

**第一种：直接说要做的事（最常用）**

平时用这种就行。AI 会自己判断该用哪个 skill。比如：

```text
跑一下 E2E
```

```text
审查一下这次改动
```

**第二种：点名 skill**

如果 AI 没理解你的意思，或者你想明确用某个 skill，就写 `/thirdnet-fullstack:<skill 名>` 开头。比如：

```text
/thirdnet-fullstack:thirdnet-template-upgrade
```

```text
/thirdnet-fullstack:thirdnet-fullstack 创建一个社区项目的基础框架，包含后端、管理后台和微信小程序三部分。
```

> 写法就是「插件名:技能名」前面加斜杠。这里插件名都是 `thirdnet-fullstack`，技能名就是上面表里的 skill 名。

**第三种：什么都不说，AI 也会自动用上**

装了插件后，有些事 AI 会自动做，不用你开口：

- 改后端、前端代码前，先加载对应的 skill（插件会拦一下，没加载不让写）；
- 改完代码，给规范提醒；
- 你想收工时，自动做收尾检查（文档、注释、审查、测试四道门，见 6.3）。

## 8.4 把话说清楚的四个要素

一条好用的提示词，一般包含四样东西：

| 要素 | 说的是什么 | 例子 |
|------|-----------|------|
| 做什么 | 要加什么功能、改什么 | 加一个「社区活动」功能 |
| 范围 | 哪个端、哪些页面 | 管理后台的活动管理页面 + 小程序的活动列表、详情、报名 |
| 规则 | 什么能做、什么不能做 | 只有已发布的能看到；名额满了不能报名 |
| 到哪停 | 做到哪一步停下来给你看 | 先不要写代码，出规格文档给我审 |

通用模板（把 `<尖括号>` 里换成你的内容）：

```text
给这个项目加一个「<功能名>」功能，先不要写代码：
1. 管理后台：<页面和按钮>
2. 小程序：<页面和功能>
3. 规则：<谁能看、什么情况不能做>
不清楚的地方先问我，然后出计划和规格文档给我审。
```

**「停一下」「继续」的常用说法**

- 先不要写代码，出规格文档给我审。
- 先不要跑测试和代码审查，开发完向我汇报。
- 出完报告停下来向我汇报。
- 继续。

## 8.5 示例怎么读

下篇第 9～14 章（阶段章）的格式都一样，翻到就会用（第 8 章是总览，没有下面两张表）：

1. 章首的「先看全貌」表：想做什么 → 用哪个 skill → 可以怎么说。
2. 每个 skill 一小节：**什么时候用** → **可以这样说**（`text` 代码块，直接抄）→ **说完会发生什么** → **小提醒**。
3. 章末「提示词示例速查表」：一页看完这一阶段能说的话。

每条示例前面的那句话会说「什么时候用」。看到 `<尖括号>`，换成你自己的内容。
