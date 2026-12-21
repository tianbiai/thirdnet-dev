# `docs/deployment-config.md` 模板

固定文件名（不套交付套件的 `{类型}-{日期}` 命名），放项目的 `docs/` 下；项目有既定的部署文档位置（如 `deploy/README.md`）时写在那里，或在那里加一行指向本文。`[方括号]` 是占位，生成时替换；「填写说明」在最终文档里删掉。

```markdown
# 部署配置说明

> 适用：<项目名>（<Admin 主工程名> [+ <Service 名>…]），配置清单见 `deploy/.env.example`[、`deploy/<Service>.env.example`]。
> 生成日期：[YYYY-MM-DD]；依据代码版本：[提交号 / 分支]。

## 1　配置分三层

| 层 | 文件 | 入库 | 谁维护 | 放什么 |
|---|---|---|---|---|
| 配置模板 | `appsettings.json` | 是 | 开发 | 全部配置节的结构；敏感值是说明性占位串，非敏感值是默认值 |
| 本地开发 | `appsettings.Development.json` | **否** | 每个开发者自己 | 本机连接串、密钥等真实值，覆盖模板对应项 |
| 正式服务器 | `deploy/.env`（权限 600） | **否** | 运维 | 生产真实值，经 docker compose `env_file` 注入为环境变量 |

- 开发只在 `appsettings.Development.json` 里改配置，不改入库的 `appsettings.json`（那是模板）。
- 服务器上**只**维护 `deploy/.env`；不把 `appsettings.Production.json` 放到服务器、不入库。
- `appsettings.json` 只保留公共非敏感默认值与占位串——出现真实密码、密钥、连接串即是事故。

## 2　启动加载顺序

同一个键在多处出现时，后加载的覆盖先加载的：

```
appsettings.json  <  appsettings.{ASPNETCORE_ENVIRONMENT}.json  <  环境变量（.env 注入）  <  命令行
```

- `.env` 由 docker compose 的 `env_file` 转成容器环境变量；.NET 把环境变量名里的 `__` 还原成配置键的 `:`。
- 当前 compose 的注入方式：[`env_file` 直读 `deploy/.env` / `${VAR}` 插值 + `environment:` 映射]。[后者时写明：应用键在 compose 的 environment 段映射，新增键要同时改 compose。]

## 3　配置项一览

### 3.1 生产必填（不填启动失败）

| 变量 | 对应 appsettings | 用途 | 敏感 | 沿用 |
|---|---|---|---|---|
| `ConnectionString` | `ConnectionString` | 业务库连接串 | 是 | 建议沿用 |
| … | | | | |

### 3.2 按现场可选

| 变量 | 对应 appsettings | 默认行为 | 什么时候要设 |
|---|---|---|---|
| `KnownProxies__0` | `KnownProxies` | 只信任回环地址 | 网关与应用不同机 |
| … | | | |

### 3.3 用 appsettings.json 默认值的键

[逐行列出：键、默认值、一句话用途]

### 3.4 前端构建时变量（`VITE_*`）

**这一节与服务器 `.env` 无关。** Vite 的 `.env` / `.env.production` 在 `npm run build` 时读取，以 `import.meta.env.VITE_*` 的形式打进静态 JS；改了要重新构建、重新发布。`VITE_*` 会出现在浏览器里，**不能当保密凭据**。

| 变量 | 用途 | 哪个文件提供 | 敏感 |
|---|---|---|---|
| `VITE_MOCK_ENABLED` | Mock 开关，生产必须 `false` | `.env.production` | 否 |
| `VITE_API_BASE_URL` | 后端地址 / 反代前缀 | `.env.production` | 否 |
| … | | | |

[前端工程没有运行时 `.env` 需求时写：前端没有运行时环境变量，所有配置在构建时确定。]

## 4　必填项缺失时的行为

启动期就拒绝的（看日志能直接定位）：

| 键 | 缺失 / 占位时 |
|---|---|
| `CryptoOptions:sm4_key` / `sm3_pepper` | 启动守卫抛异常，进程退出 |
| `Storage:Local:RootPath` | 模板值指向不存在的盘符时 `DirectoryNotFoundException` |
| `DisplayTimeZone` 与进程 `TZ` 不一致 | `DisplayTimeZoneStrict=true` 时拒绝启动 |
| `AppAuth:WeChatApiBase`（Production） | 配了非默认值启动即失败 |
| `KnownProxies` / `KnownIPNetworks` 非法 IP / 网段 | `FormatException` |

启动能过、用到时才失败的（更隐蔽）：

| 键 | 缺失时 |
|---|---|
| `ConnectionString` / `DefaultConnectionString` | `Startup.ConfigureServices` null 引用——实际也是启动期 |
| `RedisExtension:Connection` | 首次使用缓存时抛出 |
| `JwtOptions:*` | 首次签发 / 验证令牌时抛出 |
| `HelpPage:Url` | 每个请求（含 `/health/ready`）抛 `UriFormatException` |

## 5　上线验证

1. 起服务后看启动日志没有上面的异常。
2. `curl http://<host>:<port>/health/ready` 返回 200。
3. 登录一次管理后台：验证 JWT 密钥对正确；旧服务器迁移来的密钥对应当能验证迁移前签发的令牌。
4. 打开一个带手机号的用户详情、触发一次微信登录：验证 `sm4_key` / `sm3_pepper` 与存量数据匹配。
5. 上传一个文件再访问它的 URL：验证 `Storage:Local:RootPath` 与 `BaseUrl`。
6. 从外网经网关访问一次，看访问日志里的客户端 IP 是真实 IP：验证 `KnownProxies`。
7. 用错误密码访问 Swagger：验证 `SwaggerAuth` 已启用（如果设了）。

## 6　运维交付步骤

### 6.1 首次部署

1. 拿到 `deploy/.env.example`，复制为 `deploy/.env`：`cp deploy/.env.example deploy/.env`。
2. `chmod 600 deploy/.env`，属主改为运行账户。
3. 逐项填写：注释里标「必填」的全部填；标「可选」的按现场需要。
4. 可以重新生成的值按注释生成；标「必须沿用旧值」的键首次部署时随机生成并**妥善保管**（以后迁移要用同一份）。
5. 自查：`grep -n '<' deploy/.env` 不应再有占位符。
6. 按第 5 节验证。

### 6.2 从旧服务器迁移

1. 同上 1–2。
2. **必须原样迁移**的值从旧服务器配置里逐个复制，不重新生成；只比对不回显，不把值贴进聊天工具。
3. 其余按首次部署的 3–6。

[有差异表时在这里引用或贴上]

### 6.3 密钥保管

- 真实密钥只放服务器的 `deploy/.env`（或凭据管理），不写进 Jenkinsfile、部署脚本、日志、命令历史、聊天记录。
- `.env` 已被忽略规则盖住：[git：`.gitignore` / SVN：`svn:global-ignores`]；提交前用 `git status` / `svn status` 确认它不在待提交列表里。
- `deploy/.env.example` 可以入库：里面只有占位符与默认值。

## 7　待确认项

[扫描到但拿不准用途的键，逐条写：键、读到的位置、疑问。由开发确认后补进上面的表。]
```

## 写这份文档时

- 表里的每一行都要能对到 `.env.example` 里的一个变量或「用默认值」段里的一行；两边不一致就是漏了。
- 「前端构建时变量」一节不能省——即使前端没有 `VITE_*`，也要写一句「前端无环境变量」。
- 第 4 节只列项目实际有的键；`known-keys.md` 里有、项目没有的不写。
- 第 5 节的验证步骤按项目实际用到的功能裁剪；用不到微信登录就不写那条。
