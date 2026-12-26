---
name: tool-config-export
description: >
  按环境导出部署配置的工具：从 deploy/.env.example 生成 config/env/<env>/ 下的空值填写件，检查未填/占位的键名（只报键名，不回显值），
  比对两版配置键，并生成给运维的配置交接单。上线前准备各环境配置、把配置交给运维、改了配置键要核对差异时使用。
  不生成键清单本身（用 tool-env-config-extract），不连 Jenkins 或目标机，不输出配置值（check 只读填写件来判定是否已填）。
license: MIT
metadata:
  version: "0.1.2"
  author: thirdnet
---

# 配置导出与交接（tool-config-export）

> **定位**：键清单的唯一出处是项目里的 `deploy/.env.example`（多宿主时 `deploy/<Service>.env.example`，由 `tool-env-config-extract` 生成）。本技能把键清单变成按环境、按宿主的**空值填写件**，检查未填项，导出**不含任何值**的配置交接单。

## 何时进入

- 上线/发测试前要准备 `test`/`prod` 各环境的配置填写件。
- 要检查哪些必填配置还没填（只列键名，值由人在编辑器里填，不在对话里填）。
- 修改了配置键，要对比新旧 `deploy/.env.example` 的差异，或给运维一份配置交接单。
- 不负责：从代码扫描生成 `deploy/.env.example`（走 `tool-env-config-extract`）；Jenkins 侧配置导出（走 `tool-jenkins-admin export`）；目标机落盘（运维按交接单和填写件操作）。

## 步骤

1. **确认键清单存在**：`deploy/.env.example`（多宿主各有 `deploy/<Service>.env.example`）。没有就先加载 `tool-env-config-extract` 生成。
2. **生成填写件**：`node <技能目录>/scripts/config-export.mjs gen --env <test|prod> [--host <宿主>] [--dir <项目根>]`。产出 `config/env/<env>/app.env`（或 `<Service>.env`）；已有文件只追加缺失的键，**不覆盖已填的值**。用户在编辑器里填写；把路径告诉用户，不要在对话里索要配置值。
3. **检查未填**：`check --env <test|prod> [--host <宿主>] [--dir <项目根>]`。只输出未填/占位的**键名**（必填未填退出码 1，可选未填单列）；不打印任何值。必填项没填齐时不进入部署。
4. **对比键变化**：`diff --old <旧 .env.example> --new <新 .env.example>`，列出新增/删除/说明变化的键。
5. **导出交接单**：`handover --env <env> [--host <宿主>] [--out deploy/config-handover-<env>.md] [--baseline <旧 .env.example>] [--dir <项目根>]`。交接单含键名、必填/可选、用途、敏感、沿用、填写状态与目标机落点提醒，**不含任何值**；有基线时单列新增/变更键。已有同名文件会被覆盖（脚本会提示），要保留旧的用 `--out` 换名。

`<技能目录>` 是本技能目录；`--dir` 不给时取当前目录，要在项目根下运行或显式传 `--dir <项目根>`（Windows / Git Bash 用 `C:/...` 形式的路径）。

**键清单里一个键都没有**（纯静态站这类没有运行时配置的项目）：`gen` 不生成填写件，`check` 输出「没有配置键（零配置）：不需要填写件与交接单」并直接通过，`handover` 不生成交接单——这是正常结果，不是漏检。这种项目**不需要填写件与交接单**，`release-status` 会判配置就绪；如实告诉用户「本项目没有需要交接的配置」，发布回执的「配置」一项也这么写。

## 产出

| 文件 | 用途 |
|---|---|
| `config/env/<env>/app.env`（或 `<Service>.env`） | 空值填写件，被忽略不入 SVN；由人在编辑器填写，运维拷到目标机 `config/app.env` |
| `deploy/config-handover-<env>.md` | 给运维的配置交接单，只含键名与状态，可入库/随交付 |
| 终端输出 | 未填键名清单 / 配置差异 / 填写统计 |

## 边界与安全

- **只输出键名与说明**：`check`、`diff`、`handover` 不回显、不写回任何配置值（读填写件只为判已填 / 未填，只输出键名与状态）。
- 填写件只写空值（必填 `KEY=`、可选 `#KEY=`），不把示例里的占位符或默认值抄进去。
- 不提交 `config/env/`（`tool-svn-release` 的 `ignores ensure --yes`（先看计划、确认后）或 `commit apply` 会给 `config/` 设 `svn:ignore env`）；`deploy/.env.example` 与交接单可提交。
- 不连 Jenkins、不碰目标机；目标机 `config/app.env` 由运维按交接单放置并设权限 `600`。

## 用到的技能

| 技能 | 关系 |
|---|---|
| [flow-release](../flow-release/SKILL.md) | 环节 8 发布编排：发布前调用本技能做配置检查与交接；凭据与确认规则见[共享规则](../flow-release/references/shared-rules.md) |
| [tool-env-config-extract](../tool-env-config-extract/SKILL.md) | 上游：从项目代码生成 `deploy/.env.example` 与 `docs/deployment-config.md` |
| [tool-svn-release](../tool-svn-release/SKILL.md) | 提交时由它保证 `config/env/` 被忽略、拒绝误提交 |

## 参考文件

- [config-fill-and-handover.md](references/config-fill-and-handover.md)：填写件路径、交接单格式、与 `tool-env-config-extract` 格式的对应关系。
- [verification.md](references/verification.md)：本地测试与试验台验证状态。

## 完成判据

- [ ] 已生成对应环境的填写件并告知用户路径，用户被明确要求在编辑器里填写。
- [ ] `check --env <env>` 必填项全部已填（退出码 0），输出里没有配置值。
- [ ] 需要交给运维时已导出交接单，确认其中不含任何真实值。
- [ ] 键清单为空（0 个键）时已告诉用户本项目没有需要交接的配置，没有留下只有文件头的填写件让人误以为还没填。
