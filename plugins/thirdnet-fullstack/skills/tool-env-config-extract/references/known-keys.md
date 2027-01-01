# 框架 / 模板已知键的部署属性

本文只写「部署时怎么对待这个键」：必填还是可选、敏不敏感、换了值会不会出事、和别的键有什么约束。**键是什么、读到哪里、属于哪个配置节**以 `framework-guide` 手册的 admin-template.md「Admin 主工程 appsettings.json 配置节」与 service-template.md「配置文件管理」为准，这里不复述。

对照框架仓源码整理（2026-12-24 复核，基线版本统一记在 framework-guide「校准基线」）。以项目实际代码为准——扫描出来的键在这里没有，就按「项目自定义键的判别」处理，不要硬套。

## 0　先判版本：这张表适不适用于手上的项目

表里的键以现行 Admin 模板为准。框架版本老的项目可能没有其中一部分——**没有的键不要凭表加进清单**：列成「生产必填」，运维照着生成密钥填上去，应用根本不读；更糟的是让人以为迁移时必须带上一个并不存在的旧值。

- **2026-11 之后才进框架的键**：`CryptoOptions:*` 与 `AppAuth:*`（随 App 用户认证体系进入，框架仓 `backend/changelog.md` 记在 Admin 模板 0.0.57；0.0.68 起 Admin 模板的开发配置带 `CryptoOptions` 并在启动时强校验）、`DisplayTimeZone` / `DisplayTimeZoneStrict`（2026-11-27 引入）、`ThirdNetGuard:*`（2026-12-01 引入）。更早模板生成的项目多半没有这些键。`IpBlackList:Enabled` 是另一类：配置节早就有，WebAPI 0.0.41 / Admin 模板 0.0.81 起才真正拦截（见下表那一行的升级提醒）。
- **怎么判**（按可靠程度排）：
  1. 看项目入库的 `appsettings.json` 模板里有没有这个键。模板随包下发的键都会写在里面，没有就不加。「模板文件里没写、代码读」的键（`ThirdNetGuard`、`SwaggerAuth`）与被项目删过的键除外，走第 2 步。
  2. 手上没有框架源码时看二进制：生成项目 `bin/` 下的 `ThirdNet.Vibe.Common.dll` 与 `ThirdNet.Vibe.WebAPI.dll` 里搜键名（.NET 的字符串字面量按 UTF-16 存，Options 类的属性名按 UTF-8 存，两种都搜）。两个 DLL 里都搜不到，这一版框架基本可以判定不读它：

     ```
     node -e "const b=require('fs').readFileSync(process.argv[1]);for(const k of process.argv.slice(2))console.log(k,b.includes(Buffer.from(k,'utf16le'))||b.includes(Buffer.from(k))?'有':'没有')" <bin 目录>/ThirdNet.Vibe.WebAPI.dll CryptoOptions sm4_key DisplayTimeZone
     ```

  3. 对照项目 `.csproj` 里 `ThirdNet.Vibe.WebAPI` 的版本与框架仓 `backend/changelog.md` 引入该键的版本。
- 例：某项目引用 `ThirdNet.Vibe.WebAPI` 0.0.31，`appsettings.json` 里没有 `CryptoOptions`、`AppAuth`、`DisplayTimeZone`、`ThirdNetGuard`，两个 DLL 里也搜不到 → 这些键都不列；它的「必须沿用旧值」只剩 `JwtOptions` 密钥对，第 5 节里 `TZ` 与 `DisplayTimeZone`、`AppAuth:WeChatApiBase` 两条交叉校验不适用。

## 1　生产必填

模板 `appsettings.json` 里是占位串或空值，不覆盖就启动失败 / 首个请求失败：

| 键 | 不覆盖的后果 | 备注 |
|---|---|---|
| `ConnectionString` | `Startup.ConfigureServices` 读到 null 直接崩 | 业务库 |
| `DefaultConnectionString` | 框架库初始化时 null 引用 | 框架库；HealthCheck 也读它 |
| `RedisExtension:Connection` | 首次解析 Redis 时 `ConfigurationOptions.Parse(null)` 抛出 | 格式 `host:port,password=xxx` |
| `JwtOptions:public_key` / `private_key` | 首次签发 / 验证令牌时 `Convert.FromBase64String(null)` 抛出 | SM2 密钥对，Base64 |
| `CryptoOptions:sm4_key` | `PhoneCipher.Configure` 读到空值或占位串**启动即抛** | 至少 16 字符随机串 |
| `CryptoOptions:sm3_pepper` | 同上 | 建议 32 字符以上随机串 |
| `HelpPage:Url` | 占位串不是合法 URI，每个请求（含 `/health/ready`）都抛 `UriFormatException` | 对外访问地址 |
| `Storage:Local:RootPath` | Admin 模板 0.0.83 及更早的模板值是模板作者机器上的本地路径，`Startup.Configure` 读到非空值就无条件 `Directory.CreateDirectory`——服务器没有该路径就崩；0.0.84 起为空串 | 覆盖为空（回退项目内 `uploads/`）或实际路径 |

启动守卫只认「空值」与「模板占位串的字面量」两种形态（`SM4数据加密密钥（至少16字符）` / `SM3查重哈希pepper（建议32字符以上随机串）`）；填了别的说明文字不会被拒，但解密时才出错。所以**不要用「看着像占位」的值糊弄**。

## 2　必须沿用旧值

换了值会让**存量数据出问题**，迁移服务器时必须从旧服务器原样搬过来：

| 键 | 换值的后果 |
|---|---|
| `CryptoOptions:sm4_key` | 手机号密文（`t_app_user.phone`）与微信渠道凭据（`t_app.channel_config`，SM4 密文的 `{appid, secret}`）都解不开——微信登录报 `channel_not_configured`，手机号全废。轮换要先解密存量数据再重新加密 |
| `CryptoOptions:sm3_pepper` | `phone_hash` 查重哈希对不上。轮换要经手机号密文列解密后全量重哈希 |
| `JwtOptions:public_key` / `private_key` | 已发的全部令牌失效（管理端与 App 端同时），所有用户被登出。可以轮换，但要安排在可接受的时机，且 **Admin 与所有 Service 必须同步换同一对** |

这类键在 `.env.example` 的注释里标「必须沿用旧值」，并在 `diff` 输出里以 `advice: keep` 出现；新清单缺了它们 `diff` 退出码为 1。

## 3　建议沿用

换了值不会损坏数据，但等于换了数据位置或入口，迁移时照搬旧值：

| 键 | 说明 |
|---|---|
| `ConnectionString` / `DefaultConnectionString` | 指向旧库还是新库，由运维决定；指向新库意味着数据不迁移 |
| `RedisExtension:Connection` | 换 Redis 实例 = 缓存全失（可接受）+ 分布式锁失效 |
| `RedisExtension:KeyPrefix` / `DefaultDatabase` | **Admin 与所有 Service 必须一致**：Service 启动时要清 Admin 写的 `admin.menu.tree`，前缀或库号对不上就清不到，菜单最长 24 小时不同步 |
| `Storage:Local:RootPath`、`Storage:Local:BaseUrl`、`Storage:Ftp:*`、`Storage:EnterpriseRoot`（项目键） | 上传文件的物理位置；改了路径旧文件就找不到 |
| `AdminSecret` | 系统级管理密钥（请求头 `X-Admin-Secret`）；为空时管理密钥接口**全部拒绝**（fail-closed）。调用方配了旧值就沿用 |
| 项目里的签名私钥类（如 `EdgeBoxArtifact:Signing:PrivateKey`） | 设备上信任的是对应公钥，换了私钥签名校验全失败 |

## 4　按现场可选

有可用默认值，不覆盖就按默认行为；现场有要求再设：

| 键 | 默认 | 什么时候要设 |
|---|---|---|
| `Urls` | Admin `http://*:5000`、Service `http://localhost:5001` | 容器里通常不改；Service 模板值只绑回环，容器外访问不到时要改成 `http://*:5001` |
| `KnownProxies` / `KnownIPNetworks` | 空 = 只信任本机回环地址 | 网关 / 反代与应用**不同机**时必填，否则拿不到真实客户端 IP（限流按 IP 分桶会全算到网关头上）。非法值启动抛 `FormatException` |
| `Cors:AllowedOrigins` | 空数组 = **不放行任何来源**（模板注释写「为空则允许所有来源」是错的，以代码为准） | 前后端不同源时设；支持 `*`、`*.example.com`、`192.168.1.*` |
| `RateLimiting:Enabled` / `Times` | 框架默认 `false` / 500；Admin 模板文件写 5000、Service 写 1000（都没有 `Enabled`，即默认关闭） | 对外暴露时开；`/health*` 探活路径豁免 |
| `IpBlackList:Enabled` | 框架默认 `true`；Admin 模板文件写 `true`、Service 模板文件没写（两个宿主都启用）。WebAPI 0.0.41 起 `UseThirdNetMvc` 自动挂 `BlackIpMiddleware` | 一般不用动；要关设为 `false`（只保留管理功能、不拦截）。**升级提醒**：从 Admin 模板 0.0.78 及更早升上来，库里有未过期封禁记录的来源升级后立即被拦，上线前核对黑名单表。`/health*` 不豁免——封禁了探活来源时健康检查也会 403 |
| `DisplayTimeZone` / `DisplayTimeZoneStrict` | `Asia/Shanghai` / `true` | 进程时区与它不一致且 Strict=true 时**拒绝启动**。容器里设 `TZ=Asia/Shanghai` 与它保持一致 |
| `AppAuth:Enabled` | `true` | 关掉后所有 `/api/app/*` 返回 503 `app_auth_disabled` |
| `AppAuth:access_ttl_minutes` / `refresh_ttl_days` | 120 / 7 | — |
| `AppAuth:WeChatApiBase` | `https://api.weixin.qq.com` | **Production 环境配了非默认值启动即失败**（只许默认值）；非生产可指向 E2E 的微信接口桩 |
| `PublicAuth:DefaultClientId` | Admin 模板 `swkj_web` | 置空则 `public-login` 请求必须显式传 `client_id` |
| `VisitLog:CleanupStrategy` / `CleanupEnabled` / `CleanupRetentionDays` | `Archive` / `true` / `30` | — |
| `HelpPage:CompanyName` / `Title` / `Description` / `ConfigFiles` / `Versions` | 模板值 | 只影响 Swagger 文档页 |
| `ThirdNetGuard:EnablePasswordChangeGuard` 等 | `true` / `password_change_required` / 默认提示文案 | 模板文件里没写这个节，代码读；见 `be-auth` |
| `SwaggerAuth:Username` / `Password` | 都为空 | **模板文件里没写这个节，代码读**：WebAPI 0.0.42 起未配置时只有 Development 匿名放行，其余环境一律 401（更早的版本是任一为空则基本认证不启用、Swagger 裸露）。非开发环境要用帮助页就两个都设 |
| `Storage:Provider` | `local` | `ftp` 时 `Storage:Ftp:Host` 为空会抛 `InvalidOperationException` |

## 5　交叉校验清单

生成清单后逐条核，不一致的在配置说明里写明：

- [ ] 容器 `TZ`（compose 的 `environment:` 或 Dockerfile 的 `ENV`）与 `DisplayTimeZone` 一致
- [ ] Admin 与每个 Service 的 `JwtOptions` 密钥对**同一对**
- [ ] Admin 与每个 Service 的 `RedisExtension:KeyPrefix` 与 `DefaultDatabase` 相同
- [ ] `ASPNETCORE_ENVIRONMENT=Production` 时 `AppAuth:WeChatApiBase` 没有配非默认值
- [ ] compose 里写了 `KnownProxies` 时，网关确实透传了 `X-Real-IP` / `X-Forwarded-For`
- [ ] `Storage:Local:RootPath` 指向的目录在容器里有卷挂载，否则重建容器文件丢失
- [ ] 前端 `VITE_API_BASE_URL` / 反代路径与后端 `Urls`、网关路由对得上

## 6　项目自定义键的判别

扫描出来的键不在上表时，按下面的顺序判断，结论写进注释：

1. **键名含加密 / 签名 / 哈希语义**（`Key`、`Secret`、`Pepper`、`Signing`、`PrivateKey`），且代码用它加解密或签名**存量数据** → 标「必须沿用旧值」，并写明换值后果。读使用处的代码确认它加密的是什么。
2. **键名含连接 / 地址 / 路径语义**（`ConnectionString`、`Connection`、`Url`、`BaseUri`、`RootPath`、`Host`）→ 标「建议沿用」，说明它指向什么。
3. **值是占位串或空、且代码直接读取** → 标「必填」，写明缺了会怎样（看读取处有没有 null 检查、有没有启动校验）。
4. 其余 → 「可选」，写明默认值与用途（看 Options 类的属性初始值）。

拿不准的键在 `.env.example` 里照样列出，注释写「用途待确认：<读到的位置>」，并在配置说明的「待确认项」里汇总——宁可多列一行，不要漏一个。
