# Python 通道：首次生成与迭代补用例

非 ThirdNet 项目没有现成套件时的完整生成流程（四步），以及既有 `testing/` 套件怎么迭代补用例。入口 SKILL.md 只留指引，细节都在这里。

## 铁律（只约束本通道生成的 Python 套件）

**纯 UI 驱动**：测试绝不从测试代码直连后端。每一个业务动作都通过驱动真实 UI 完成——打开弹窗 → 按 label/placeholder 填表 → 提交 → 从表格/列表 DOM 文本读回结果；唯一会发请求的是被测前端自己。测试代码里出现 `requests` / `urllib` / `fetch` / 直连后端的 `ApiClient` 就是违背铁律。唯一允许的后端访问是被动探活（健康检查）与被动观察前端自己发出的请求（监听器）。ThirdNet 项目的 `e2e/` 底座是接口与界面混合口径，不受这条约束，也不要拿它去评判那个底座。

其余 4 条原则（写入即回验 / 跨端一致 / 多角色+数据范围+负向 / 被动监听）见 `principles.md`。

## 生成流程（四步）

### 第 0 步——范围确认（问清楚，别猜；环境信息是必问项）

用 `AskUserQuestion` 确认：

- **代码库在哪**：待测项目的根目录路径（生成只读这里的源码）。
- **存在哪些端**：B 端 web 后台？C 端移动（H5 / uni-app 编译到 H5 的形态；小程序原生容器不在 Playwright 范围内）？大屏/驾驶舱？
- **要测哪些角色**：有哪些权限有别的账号（如超管 + 范围受限的角色 A/B）。
- **测试环境地址**：Web URL（必要）、移动端 URL（如有）。问清是否「生成机能直接访问的真实地址」——这决定第 4 步走「可达强制活校准」还是「不可达降级」。
- **各角色账号/密码**：逐个问清；用户只给用户名不给密码或说「用现成的」时，追问到拿到能登录的完整凭据为止——**绝不编造账号密码**（编造的账密让活校准连登录都过不去，是过去「跑不过」的首要原因）。
- 确认输出位置（默认 `<project>/testing/`）。
- 项目根有 compose 文件且 Docker 可用时，按 SKILL.md 阶段 1 的三点确认决定要不要 compose 起依赖。

### 第 1 步——探索代码库（这是引擎）

按 `discovery.md` 的五个维度探索代码库（组件/UI 原子、字段 label/placeholder/按钮文案/表头、业务流与状态机、认证与权限/数据范围、移动端）——默认在主会话里逐维度读源码，代码库很大时才派 Explore 子代理分头读（并发会触发 API 限流，默认不派）。目标：从真实代码里提取真实的 selector/label/流程/权限——绝不猜。产出：探索笔记 + 选择器登记表草稿（即项目的 `lib/selectors.py`）。

### 第 2 步——设计计划

写 `testing/TEST_PLAN.md`：业务流映射成用例，应用写入即回验 / 跨端 / 多角色+负向。敲定 `lib/` 分层与选择器登记表（分层见 `architecture.md`）。
其中带一节**功能清单**——覆盖对账的分母（口径见 `coverage.md`）：探索时发现的每个模块 / 页面 / 业务流一行，写明对应的用例编号；
当时决定不自动化的也要列，写原因编码与手工测试建议。任意技术栈的清单枚举不了，`coverage` 的分母完全靠这一节。

**划分测试阶段（提候选、让用户选）**：套件分阶段执行，阶段清单写进 `TEST_PLAN.md` 与 `run_all.py` 的 `STAGES`。先按项目实际的业务流/模块/角色/端，从下面挑 2–3 个最贴合的方案，用 `AskUserQuestion` 讲清取舍让用户选（可组合）：

- **按业务模块**——每模块一个阶段，阶段内 admin 建数据 → 各 scoped 角色验证可见性/数据范围/越权负向。适合模块边界清晰、想「一个模块一份报告」。
- **按依赖层**——基础（登录/账号/角色/权限）→ 主数据 → 各业务流转 → 跨端/驾驶舱汇总。适合强依赖链、想「早阶段失败就不浪费后续时间」。
- **按角色**——每角色一个阶段，验证该角色全流程 + 越权负向。适合 RBAC 为主。
- **按端**——Web / 移动 / 大屏各一个阶段。适合多端按交付端验收。
- **按测试类型**——基础认证 → CRUD 正向 → 跨端一致 → 越权负向 → 性能/边界。

评判四条：(a) 每阶段是可独立报告的单元；(b) 顺序尊重数据依赖（主数据由 `run_state.json` 跨阶段携带）；(c) 阶段是合理的失败隔离边界；(d) 阶段数适中，通常 3–7 个。

**阶段里留一个「逐页冒烟」**：不管按哪种方案划分，都要有一个用例（或一个阶段）把每个页面打开一遍——断言页面特有的标识可见、收尾 `h.findings.assert_clean_since(mark)`，不做业务操作（写法见 `test_template.py.tpl` 的第 0 段，标识登记在 `selectors.py` 的 `PAGE_ROOT`）。它同时是生产构建产物验证的载体：前端有构建期转换（Mock 剥离、条件编译、分包等）时，把被测地址换成构建产物的地址重跑它（`--env E2E_WEB_URL=<静态服务地址>`），见 [production-build](production-build.md) 第 3 节。

### 第 3 步——生成套件

- **拷骨架**（`assets/lib-skeletons/` + `assets/testing.gitignore`），落点以骨架代码的 import 为准：
  - 套件根：`config.py`（← config.py.tpl）、`run_all.py`（← run_all.py.tpl）、`.gitignore`（← testing.gitignore）、`TEST_PLAN.md`；
  - `lib/`：`__init__.py`（空文件）、`state.py`、`data_factory.py`（← data_factory.py.tpl）、`harness.py`、`sessions.py`、`calibrate.py`（← calibrate.py.tpl）、`selectors.py`（← adapt-skeletons/selectors.py.tpl）、`web_crud.py` / `web_login.py` / `web_entities.py`（按变体适配）；
  - `tests/`：每条业务流一个文件（← adapt-skeletons/test_template.py.tpl）；
  - `testing/README.md`（← adapt-skeletons/README.md.tpl）。
- **把阶段 0 用户给的测试地址与各角色账密填进 `config.py` 默认值**（环境变量优先级仍最高）。仓库多人可见时默认值留占位符，凭据只走环境变量，README 注明凭据不入库。
- **适配层按变体参考生成**（见下「变体选择」）；构建实体构造器（开→填→提交→断言→返回）、角色准备、可选的驾驶舱校验器。
- **每条业务流一个测试文件**，文件名带阶段前缀 `test_s<N>_*`（如 `test_s2_10_module_a_admin.py`）。
- **把用例按阶段 2 商定的方案填入 `run_all.py` 的 `STAGES`**（替换骨架示例），顺序即执行顺序——阶段编排的唯一事实源。
- **活校准环境已可达时顺手装依赖**：`pip install playwright && playwright install chromium`（不可达时跳过，README 写清复验步骤）。

### 第 4 步——验证（静态 → 活校准门 → 交付）

按三层顺序，前一层过了才进下一层。细节见 `verification.md`。

- **4a 静态检查**：对每个生成的 `.py` 跑 `python -m py_compile`——必须全过。抓语法层，抓不到 selector/label 对不对——那是 4b 的活。
- **4b 活校准门（环境可达时强制）**：跑 `python lib/calibrate.py` 探针——admin 登录 → 逐条驱活 UI 验证 selectors.py 的每条 selector/label/菜单名/列头真的命中；产出 `reports/calibration.md`，未命中项附 DOM 里实际找到的最近似文本。**修生成代码而非削弱测试**：改 selectors.py / 实体构造器对齐真实 DOM，重跑直到退出码 0。最小通过线：登录能过、每个被测模块的菜单能点进、至少一个新增弹窗能开 + 一个表单 label 命中、至少一个列表表头读得到。
- **4c 降级分支（环境不可达时）**：跳过 4b，但必须在 README 顶部与 `TEST_PLAN.md` 显式标注 `⚠️ UNVERIFIED — 套件未对真实 DOM 校准，需在可连通环境跑 lib/calibrate.py 复验`，附复验命令。不要默默跳过、不要装作验过。
- **4d 交付**：写 `testing/README.md`——怎么跑（交互 / 非交互环境变量 / 编排器命令）、校准状态、复验步骤、已知边界。

### 变体选择（速查）

| 目标前端 | 读这份参考 | 用这些骨架 |
|---|---|---|
| Vue3 + Element Plus 后台 | `web-element-plus.md` | `web_crud.py.tpl`、`web_login.py.tpl`、`selectors.py.tpl` |
| uni-app H5 移动端（小程序原生容器不在 Playwright 范围内） | `mobile-uniapp.md` | `minigram_ui.py.tpl`、`minigram_login.py.tpl` |
| 大屏 / 驾驶舱 | （探索驱动） | `web_crud.py.tpl` + 自定义校验器 |
| 其它任何框架 | `discovery.md`（从零搭原子） | 仅 `test_template.py.tpl` |

一个项目有多个端时组合变体（如 Element Plus 后台 + uni-app 移动端）——常见的 B 端 + C 端多端形态。

## 迭代补用例（既有 testing/ 套件）

功能迭代给已有套件补用例，与 ThirdNet 通道的「补业务用例」同一触发时机（功能开发完成后、审查前）：

1. **定范围**：从本次改动（新端点 / 新页面 / 变更的校验规则）与既有 `TEST_PLAN.md`、`selectors.py` 出发，列出要补的用例；推不出的（缺权限配置、缺角色账号）写进缺口并回报。
2. **写用例**：新模块放 `tests/test_s<N>_<模块>.py`（照 `test_template.py.tpl` 的形态：`ID, NAME, run(h)`，模块级只声明不执行）；既有模块行为变了就改那条用例，并在 TEST_PLAN.md 标「变更」。复用既有 lib 原子与实体构造器；selector 有变就改 `lib/selectors.py`——它是唯一事实源。
3. **过静态检查**：`python -m py_compile` 全过；模块名加进 `run_all.py` 对应阶段的 `STAGES`。
4. **子集验证**：`node e2e-orchestrator.mjs start <项目根> --only tests.test_s<N>_<模块>`（或环境可达时直接 `E2E_MODE=3 E2E_ONLY=... python run_all.py`），绿了再全量。
5. **覆盖对账**：全量 `report` 之后跑 `coverage`，把 TEST_PLAN.md 功能清单里的每个功能点写进 `coverage-notes.json` 的 `add`（`by` 指向本轮通过的用例编号；没自动化的写 `uncovered` + 原因编码 + 手工测试建议），退出码 0 才算对账完成——见 `coverage.md`。前端有构建期转换而本轮被测地址是 dev server 时，没在构建产物上验证过的页面按 `coverage.md` 第 4 节改判未覆盖（`env-missing`）。
6. **同步文档**：TEST_PLAN.md 的用例映射与功能清单（新模块 / 新页面补一行）、README 的已知边界、环境有变时 config.py 说明。

## 输出形态（正确落点，与骨架 import 一致）

```
<project>/testing/
├── config.py            # 可被环境变量覆盖的 URL/账号/超时（套件根）
├── run_all.py           # 分阶段调度器：E2E_MODE/E2E_START/E2E_ONLY + plan.json + 退出码行（套件根）
├── .gitignore           # 运行产物不入库（← assets/testing.gitignore）
├── TEST_PLAN.md         # 业务流 → 用例 + 阶段划分（降级时顶部标 UNVERIFIED）
├── README.md            # 运行说明 + 校准状态 + 已知边界
├── lib/
│   ├── __init__.py
│   ├── state.py         # 跨用例共享状态（run_state.json 落套件根，被 .gitignore 忽略）
│   ├── data_factory.py  # 确定性测试数据生成器
│   ├── harness.py       # Playwright 引擎 + Findings 被动监听器 + 页面冒烟断言（mark / assert_clean_since）+ 失败截图
│   ├── sessions.py      # 身份缓存登录 + 每访客独立移动端上下文
│   ├── calibrate.py     # 活校准探针（第 4b 步用）
│   ├── selectors.py     # 项目的选择器/路由登记表（适配，唯一事实源）
│   ├── web_crud.py / web_login.py / web_entities.py   # web 适配层
│   └── [mobile_ui.py / mobile_login.py / role_builder.py / verify.py]
├── tests/               # 每条业务流一个文件 test_s<N>_*.py
├── fixtures/            # 二进制测试素材
└── reports/             # 入库：stage_NN.md、TEST_REPORT.md、plan.json、findings.json、calibration.md
                          # （artifacts/、.e2e-runtime/、__pycache__/、.venv/、run_state.json 不入库）
```

注意：骨架旧版曾把 `state.py` / `data_factory.py` 的落点写成套件根，与 `harness.py` 里 `from lib import state` 矛盾（导入直接失败）——以本文件的落点为准（lib/ 下）。
