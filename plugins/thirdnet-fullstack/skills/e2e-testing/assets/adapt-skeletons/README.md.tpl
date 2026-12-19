# {{项目名}} E2E UI 测试套件

纯 UI 驱动的 Playwright（Python）端到端测试。**测试代码不直连后端**——所有业务操作通过驱动真实 UI（开弹窗 → 按 label 填表 → 提交 → 从 DOM 文本回验），请求一律由被测前端自身发出。

> **这套件在哪跑**：真实 URL/账号/密码由执行者在运行时用环境变量或 `config.py` 默认值提供（生成阶段已做活校准的，校准状态见下方「产物」与 `reports/calibration.md`）。`run_all.py` 先健康检查轮询，再驱动真实 UI；分阶段执行，单个失败不中断后续。

## 环境与安装

```bash
pip install playwright
playwright install chromium
```

配置（改 `config.py` 或用环境变量覆盖，环境变量优先）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `E2E_WEB_URL` | http://localhost:3000 | 后台地址 |
| `E2E_MOBILE_URL` | http://localhost:5173 | 移动端 H5 地址（无则忽略） |
| `E2E_ADMIN_USER` / `E2E_ADMIN_PWD` | admin / ... | 种子超管 |
| `E2E_HEADLESS` | true | 无头模式 |
| `E2E_TIMEOUT` | 20000 | 单步超时(ms) |

## 运行

交互式（本机手动跑，启动时选运行模式与起始阶段）：

```bash
python run_all.py                # 菜单选模式与起始阶段；健康检查轮询后开跑
python run_all.py --skip-ready   # 服务已起好时跳过健康检查
```

非交互（CI / e2e-testing 的编排器后台执行）：

```bash
E2E_MODE=3 python run_all.py                                  # 一气跑完，不暂停
E2E_MODE=3 E2E_START=2 python run_all.py                      # 从阶段 2 开始（前置主数据在 run_state.json）
E2E_MODE=3 E2E_ONLY=tests.test_s2_10_a,tests.test_s2_11_b python run_all.py   # 只跑列出的模块
```

或经 e2e-testing 的编排器统一调度（产物落 `testing/.e2e-runtime/orchestrator/<轮次>/`，与 ThirdNet 通道同一套 start / wait / report / cleanup）：

```bash
node e2e-orchestrator.mjs start <项目根>                       # 全量
node e2e-orchestrator.mjs start <项目根> --stage 2             # 从阶段 2 开始
node e2e-orchestrator.mjs start <项目根> --only tests.test_s2_10_a   # 只跑一个模块
node e2e-orchestrator.mjs start <项目根> --compose             # 先用项目 compose 起依赖再跑（见技能 environment.md 的确认三点）
```

## 产物

- `reports/stage_NN.md` —— 各阶段报告
- `reports/TEST_REPORT.md` —— 滚动总报告（截至当前全部已跑阶段；手动跑完看这份）
- `reports/plan.json` —— 本轮声明的阶段与模块（编排器判定「声明了但没跑到」的依据）
- `reports/findings.json` —— 原始结果（每条带 module 字段）+ findings + state（编排器 report 读这份）
- `reports/calibration.md` —— 活校准报告（生成阶段跑过 `lib/calibrate.py` 才有）
- `artifacts/screenshots/*.png` —— 回验/失败截图（不入库）

运行产物目录（`.e2e-runtime/`、`artifacts/`、`__pycache__/`、`.venv/`、`run_state.json`）已由套件自带的 `.gitignore` 忽略；`reports/` 入库。

## 5 条原则（每条用例都遵守）

1. **纯 UI 驱动**——开真实弹窗、按 label 填表、提交、从 DOM 回验；测试代码不直连后端。
2. **写入即回验**——每次 create/update/delete 后立即在同端 DOM 确认。
3. **跨端一致性**——数据在一端产生后，在相关端断言可见/状态。
4. **多角色 + 数据范围 + 负向**——越权断言按钮/菜单 DOM **不存在**（非 403）。
5. **被动监听**——console / pageerror / requestfailed / unhandledrejection / 4xx-5xx 只观察；预期失败（如冲突 409）在代码里标记为预期。
   页面冒烟用例在收尾用 `h.findings.assert_clean_since(mark)` 断言「导航后无报错」——白屏、chunk 加载失败、路由组件加载失败都算失败；
   渲染断言用主内容区里该页特有的元素（侧边栏的菜单文字不行，主内容为空时它照样可见）。

## 校准点（首次真跑需重点核对）

这些交互天生脆弱，换环境复跑时优先核对（生成阶段做过活校准的会少一批）：

- **原生 `<picker>`（日期/时间/单选滚轮）**：H5 渲染为 `<uni-picker>` 滚轮，列数/项文本/确认按钮 class 随版本变化。首次可能落点偏一格 → 微调 `lib/minigram_ui.py` 的 `_select_in_column` 或改用键盘输入兜底。
- **文件上传（如照片/文件）**：`expect_file_chooser` 机制稳健，但触发器（按钮 / ActionSheet / 头像点击）与成功提示文案随页而异 → 核对触发方式与 toast 文案。
- **一次性绑定关系**：一人一绑（如账号↔移动访客）须用「每用例独占的 idx」，否则重跑撞车。各用例占用的 idx 见 `TEST_PLAN.md`。
- **系统生成/只读数据**：事件日志、审计记录、设备遥测等页只在真实管线有数据；测试环境可能为空 → 断言「页面正常渲染（表格或空态）无报错」，而非「有数据行」。
- **状态依赖异步**：需后端管线推进的状态（如某记录停在「待同步/处理中」直到外部系统拉取）在测试环境可能停在中间态 → 后续动作做成**条件式**（元素可见才点，否则记 info finding）。

## 已知边界

- 本套件为「纯 UI 验证」，不覆盖单元/组件测试。
- 越权负向基于前端权限指令「隐藏控件」，断言用 `to_be_hidden()`（移除元素与 `display:none` 两种实现都成立）；若项目是「禁用」而非隐藏，需换成禁用态断言。
- {{ADAPT}} 补充本项目其它已知边界（如某模块依赖外部门禁硬件、某流程需短信网关等）。
