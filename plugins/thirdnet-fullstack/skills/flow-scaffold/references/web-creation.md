# 管理后台前端（Web）创建参考（web-creation）

> 本文件是 `flow-scaffold` 技能的安装参考：用 `create-thirdnet-admin` 新建管理后台前端工程（`frontend/web/`）时用 Read 打开，按步骤执行。生成后的目录结构、页面清单与 API 模块清单见 `framework-guide` 手册的 [web-template.md](../../framework-guide/references/web-template.md)；页面开发规则在 `fe-admin`。

## 前置条件

| 条件         | 要求                                             |
| ------------ | ------------------------------------------------ |
| Node.js      | `^20.19.0 \|\| >=22.12.0`（推荐 22，与模板 `web/.nvmrc` 一致；这是生成项目所用 Vite 8 的 `engines` 要求，`create-thirdnet-admin` 0.0.53 起模板与 CLI 的 `engines` 也都是 `>=20.19.0`）                                                                                                        |
| npm          | 随 Node.js 安装                                  |
| npm registry（内网） | Verdaccio 私有仓库 `<NPM_REGISTRY>`（内网不可达时改用外网，见下方说明） |

> **网络环境说明**：模板包同时通过内网和外网两条路径提供，二选一即可。默认使用内网 registry；若处于非内网环境或内网不可达，改用外网 registry（命令中替换 `--registry` 后的地址即可）。两条路径均能访问 `create-thirdnet-admin` 包。内外网地址唯一来源：[registries](../../framework-guide/references/registries.md)。

## 安装步骤

> **落点约束（ThirdNet 全栈布局，默认）**：必须在 `frontend/` 目录内执行安装命令，项目名固定传 `web`（落地为 `frontend/web/`，npm 包名 `web`）。即先 `mkdir -p frontend && cd frontend` 再执行 `create-thirdnet-admin web ...`。`create-thirdnet-admin` 的项目名即目录名，无 `--out-dir` 参数，只能用 cwd 控制落点。仅当用户明确要求独立目录（非全栈布局）时才可传自定义项目名。

### 创建项目

使用 `npm exec` 命令从私有 registry 安装并执行模板脚手架：

```bash
# 基础安装（使用默认品牌 ThirdNet）；<NPM_REGISTRY> 内网不可达时替换为外网地址（唯一来源：framework-guide 的 registries.md）
npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin web

# 带品牌定制
npm exec --registry <NPM_REGISTRY> -- create-thirdnet-admin web \
  --brand MyApp --initial M --abbr MA
```

**命令说明：**

- `--registry` — 指定从私有 npm registry 获取模板包（`<NPM_REGISTRY>`，内外网地址唯一来源：[registries](../../framework-guide/references/registries.md)，内网不可达时替换为外网地址）
- `--` — 分隔 npm 参数和包名参数
- `web` — 项目名称（会成为目录名和 npm 包名）；全栈布局固定传 `web`，见上方落点约束
- `--brand` — 品牌名称，出现在登录页、侧边栏、导航栏、HTML 标题
- `--initial` — 品牌首字母，显示在 Logo 图标方块内
- `--abbr` — 品牌缩写，侧边栏折叠时显示
- `--api-target` — 后端 API 服务地址（开发代理目标），默认 `http://localhost:5000`。脚手架 0.0.44 起该值写入生成项目 `.env` 的 `VITE_API_TARGET`，`vite.config.ts` 的代理 target 读它（为空才回退默认地址）。后端不在本机时，带这个参数创建、或装完后直接改 `.env` 的 `VITE_API_TARGET`，两种做法等效

### 品牌定制参数详解

| 参数             | 占位符                   | 默认值                    | 说明         | 影响范围                                             |
| ---------------- | ------------------------ | ------------------------- | ------------ | ---------------------------------------------------- |
| `--brand`      | `__BRAND_NAME__`       | `ThirdNet`              | 品牌名称     | 登录页标题、侧边栏、导航栏、欢迎页、HTML `<title>` |
| `--initial`    | `__BRAND_INITIAL__`    | `T`                     | 品牌首字母   | Logo 图标方块（导航栏 + 侧边栏）                     |
| `--abbr`       | `__BRAND_ABBR__`       | `TN`                    | 品牌缩写     | 侧边栏折叠状态的 Logo                                |
| `--api-target` | `__API_PROXY_TARGET__` | `http://localhost:5000` | 开发代理目标 | 写入 `.env` 的 `VITE_API_TARGET`（占位符只出现在 override 的 `.env` 里；`vite.config.ts` 不含占位符，代理 target 读 `env.VITE_API_TARGET`，为空才回退默认地址）                   |
| （项目名）       | `__PROJECT_NAME__`     | —                        | npm 包名     | `package.json` 的 name 字段                        |

> **注意**：所有品牌参数可独立使用，未指定的参数保持默认值。`--brand`、`--initial`、`--abbr` 三者独立替换，不会联动推导（例如仅传 `--brand MyApp` 不会自动将 `--initial` 改为 `M`）。

### 安装依赖并启动

```bash
cd frontend/web
npm install
npm run dev
```

开发服务器默认在端口 3000 启动（`vite.config.ts` 的 `server.port`；3009 只是模板参考工程 `web/` 自身的端口，脚手架用 override 覆盖为 3000），访问 `http://localhost:3000` 即可看到登录页。

## 安装后验证清单

模板安装完成后，逐项验证：

- [ ] `npm install` 无错误
- [ ] `npm run dev` 启动成功，终端显示 `Local: http://localhost:3000/`
- [ ] 浏览器访问 `http://localhost:3000`，登录页正常显示
- [ ] 品牌名称在登录页标题正确显示（非默认 `ThirdNet`）
- [ ] 品牌首字母在 Logo 图标方块内正确显示
- [ ] 浏览器访问 `/viewer.html` 与 `/marked.min.js` 确认可访问（changelog 渲染依赖）
- [ ] API 代理指向正确的后端地址（检查项目 `.env` 的 `VITE_API_TARGET`，默认 `http://localhost:5000`，创建时的 `--api-target` 就写在这里；`vite.config.ts` 的 proxy target 读它）
- [ ] Mock 模式：在 `.env` 中将 `VITE_MOCK_ENABLED` 设为 `true`，重启 `npm run dev`，可无后端独立运行全部管理功能
- [ ] 切换为真实 API：在 `.env` 中将 `VITE_MOCK_ENABLED` 设为 `false`（脚手架默认值），需后端服务已启动且 `.env` 的 `VITE_API_TARGET` 指向它

若后端 API 已启动且 `.env` 的 `VITE_API_TARGET` 配置正确，还可验证：

- [ ] Mock 模式下可直接登录进入管理页面（无需输入凭据，Mock 数据直接放行）
- [ ] 侧边栏菜单正常加载
- [ ] 系统管理页面（用户、角色、菜单等）可正常访问

## 常见问题

### npm registry 不可达

**现象**：`npm exec` 报错 `ERR! 404 Not Found` 或连接超时。

**解决**：

模板包提供内网、外网两条路径，二选一即可。**先尝试内网，内网不可达时改用外网：**

1. 确认 Verdaccio 服务器可达——内网 `<NPM_REGISTRY>` 或外网地址（内外网地址唯一来源：[registries](../../framework-guide/references/registries.md)）
2. 在浏览器中访问 `<NPM_REGISTRY>/create-thirdnet-admin` 确认包存在（将 `<NPM_REGISTRY>` 替换为实际 registry 地址）
3. 若当前网络无法访问内网，直接在命令中将 `--registry` 替换为外网地址（见 [registries](../../framework-guide/references/registries.md)）

### 前端代理 404

**现象**：前端启动正常，但 API 请求返回 404。

**解决**：

1. 确认后端 API 服务已启动（默认 `http://localhost:5000`）
2. 检查项目 `.env` 的 `VITE_API_TARGET` 是否指向正确的后端地址（`vite.config.ts` 的 proxy target 读它，为空才回退默认地址）
3. 若后端不在本机，把 `.env` 的 `VITE_API_TARGET` 改为后端地址后重启 `npm run dev`；也可以在创建时用 `--api-target <地址>` 直接写进 `.env`，两种做法等效

### 登录页品牌名称仍显示 ThirdNet

**现象**：使用了 `--brand` 参数但登录页仍显示默认品牌。

**解决**：

1. 检查 `src/config/brand.ts` 中的常量值是否已替换
2. 若值仍为 `__BRAND_NAME__`，说明替换未生效，重新执行模板安装命令
