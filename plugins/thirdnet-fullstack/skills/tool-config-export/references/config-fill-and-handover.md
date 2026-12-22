# 填写件与交接单格式

## 输入：`deploy/.env.example`

格式由 `tool-env-config-extract` 固定（见它的 [env-example-format.md](../../tool-env-config-extract/references/env-example-format.md)）：

- 三段分组：`# ============ 一、生产必填 ============`、`按现场可选`、`Compose 部署变量`。
- 每个变量上方注释块含 `用途：`、`必填 / 可选：`、`对应 appsettings：`、`来源：`、`敏感：是|否`、`沿用：...`。
- 必填键是普通赋值行 `KEY=<占位值>`；可选键是注释掉的 `#KEY=<占位值>`。
- 多宿主：Admin 用 `deploy/.env.example`（宿主名 `app`），每个 Service 用 `deploy/<Service>.env.example`（宿主名 `<Service>`）。

## 输出：`config/env/<env>/<host>.env`

- 宿主 `app` → `config/env/<env>/app.env`；宿主 `<Service>` → `config/env/<env>/<Service>.env`。
- 文件目录 `config/env/` 被 `config/` 的 `svn:ignore`（值 `env`）忽略，不入 SVN。
- 生成规则：必填键写 `KEY=`，可选键写 `#KEY=`（保留原注释块与分组标题），**值一律留空**；已有文件只追加缺失键，不动已有行和值。
- 用户自行在编辑器填写；可选键需要时去掉行首 `#` 再填。
- 占位判定：空值、`<...>` 形式或含 `<某个占位>` 的值、`CHANGE_ME` 都视为未填。

## 输出：`deploy/config-handover-<env>.md`

默认写 `deploy/config-handover-<env>.md`，可 `--out` 指定。内容只有：

- 标题与提醒（不含值；目标机 `config/app.env` 权限 `600`、属主部署账号）。
- 每宿主一节：必填/可选统计 + 表格 `键名 | 必填/可选 | 用途 | 敏感 | 沿用 | 填写状态 | 相对基线`。
- 状态：`已填` / `未填` / `未启用（可选）` / `未填（可选）`。
- `--baseline <旧 .env.example>` 时，新增或说明变化的键在「相对基线」列标 `新增/变更`。

## 命令与退出码

| 命令 | 说明 | 退出码 |
|---|---|---|
| `gen --env <env> [--host] [--dir]` | 生成/追加空值填写件 | 0 成功；1 找不到 `.env.example` 或参数错误 |
| `check --env <env> [--host] [--dir]` | 查未填键（只输出键名） | 0 必填已填齐；1 有必填未填或填写件缺失 |
| `diff --old <file> --new <file>` | 键新增/删除/说明变化 | 0 |
| `handover --env <env> [--host] [--dir] [--out] [--baseline]` | 生成交接单 | 0 |
