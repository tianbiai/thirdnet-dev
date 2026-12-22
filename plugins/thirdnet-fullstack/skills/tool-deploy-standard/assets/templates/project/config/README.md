# config/ 目录说明（不入库真实配置）

- 真实环境配置放目标机 `<部署根>/config/app.env`（Linux 权限 `600`，属主为部署账号），**不提交到 SVN、不进 Jenkins、不进构建产物**。
- 发布流程里的按环境配置填写件放 `config/env/<env>/`（如 `config/env/test/app.env`、`config/env/prod/app.env`），由 `tool-config-export` 从 `deploy/.env.example` 生成，由人在编辑器里填写。该目录由 `config/` 的 `svn:ignore` 忽略（值 `env`），不要提交。
- 本文件只用于占位 `config/` 目录、让 `svn:ignore` 有地方设置；这里不放任何配置值。
