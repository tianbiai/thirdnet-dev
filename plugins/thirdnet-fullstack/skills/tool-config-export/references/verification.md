# 验证状态

- 脚本单测：`node --test plugins/thirdnet-fullstack/skills/tool-config-export/scripts/config-export.test.mjs`（解析、gen/check/diff/handover、不回显值、零配置项目；全用临时目录；7 个用例）。
- 本地试验台（`deploy-framework/tests/manual/lab/pilot.sh`，对 `tool-deploy-standard` 生成的 demo 项目的真实 `deploy/.env.example`）：

| 场景 | 状态 | 说明 |
|---|---|---|
| `.env.example` 解析 | 已覆盖 | 分组、必填/可选、敏感、沿用、用途、注释块 |
| gen 追加不覆盖 | 已覆盖 | 已有值保留，新键追加 |
| check 只报键名 | 已覆盖 | 输出与退出码；断言不含任何值 |
| diff / handover | 已覆盖 | 交接单不含值；基线标新增/变更 |
| 多宿主文件命名 | 已覆盖 | `config/env/<env>/app.env` 与 `<Service>.env` |
| 零配置项目（键清单里没有键） | 已实测 | 技能冒烟用的静态站项目：`gen` 不生成填写件、`check` 输出「没有配置键（零配置）」并返回 0、`handover` 不生成交接单；`release-status` 判配置就绪（单测另有覆盖） |
| gen → 填写 → check → handover（真实项目） | 已实测 | test、prod 两个环境各生成 `config/env/<env>/app.env`；填写后 `check` 返回 0（必填 2/2，可选 0/1）；交接单写到 `deploy/config-handover-<env>.md`，断言不含配置值 |
| 填写件不入库 | 已实测 | `tool-svn-release` 的 `ignores ensure --yes` 给 `config/` 设 `svn:ignore env` 后，`status` 与 `commit plan` 都不出现 `config/env/` |
| 多宿主（`deploy/<Service>.env.example`）真实项目 | 待验证 | 只有单测覆盖 |
| 基线比对（`--baseline`）真实两版 example | 待验证 | 只有单测覆盖 |
