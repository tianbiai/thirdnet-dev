# `.env.example` 的格式

目标读者是运维：拿到文件就知道每一行填什么、要不要填、填错了会怎样。格式固定，`verify` 子命令按这个格式校验（注释块、必填 / 可选标注、敏感值占位、必填键未注释掉、无 `VITE_*`）。

## 分组顺序

文件从上到下三段，每段一个 `# ============` 标题：

1. **生产必填**——不填启动失败或首请求失败的键
2. **按现场可选**——有默认值、现场有要求再设的键；没列出的键在段末「用默认值」注释里逐行写
3. **Compose 部署变量**——不进应用配置、只给 compose 文件用的变量：项目名、镜像 tag、宿主机端口、网段、容器 `TZ`、`ASPNETCORE_ENVIRONMENT`、数据库容器口令等

## 每个变量的注释块

变量上方连续的注释行，固定写这几项（一行一项，顺序不变）：

```
# 用途：<一句话>
# 必填 / 可选：<必填 | 可选>（<不填的后果 / 默认行为>）
# 对应 appsettings：<配置键>
# 来源：<读取位置，文件:行 或 "框架读取">
# 敏感：<是 | 否>
# 沿用：<必须沿用旧值（<换值后果>）| 建议沿用 | 可重新生成>
<KEY>=<占位值>
```

- 「必填」或「可选」两个字必须出现，`verify` 靠它判断注释是否完整。
- 敏感值只写占位符：`<DB_PASSWORD>`、`<JWT_PRIVATE_KEY>`、`<SM4_KEY>`、`<REDIS_PASSWORD>`、`<CHANGE_ME>`；连接串写结构占位 `Host=<DB_HOST>;Port=5432;Username=<DB_USER>;Password=<DB_PASSWORD>;Database=<DB_NAME>`。
- 非敏感默认值直接写默认值。Redis 这类连接串不带凭据时（`redis:6379`）不算敏感值，可以照实写。
- 可选键写成注释掉的赋值（`#AdminSecret=<CHANGE_ME>`）：`verify` 把它算作「已列出」，注释块照写；要用时去掉行首的 `#`。**必填键不能这样写**——普通赋值行才生效，`verify` 对注释掉的必填键（注释标了「必填」，或模板里是占位串）报 `required-commented-out`。
- 空行会结束一个注释块：变量与它的注释之间不要空行。

## 文件头

每个 `.env.example` 开头固定这几行：

```
# ============================================================================
# <宿主名> 部署配置示例
# ----------------------------------------------------------------------------
# 用法：复制为同目录的 .env 后填写真实值；.env 不入库（git 写进 .gitignore，SVN 设 svn:global-ignores），权限 chmod 600。
# 注入方式：docker compose 的 env_file 把本文件转成容器环境变量；.NET 配置键的 ":" 在这里写成 "__"，
#          数组元素写成 __0 / __1。优先级：appsettings.json < appsettings.{Environment}.json < 环境变量。
# 注意：含 $ 的值用单引号包起来（Compose 对未加引号与双引号的值做变量插值，密码里的 $ 会被替换）。
# 前端构建时变量（VITE_*）不在此文件：它们在 frontend/<工程>/.env* 里，构建时打进静态资源。
# ============================================================================
```

多宿主时每个宿主一份，文件头下面再加一段「各宿主必须一致的键」：

```
# 各宿主必须一致（Admin 与每个 Service 用同一份值）：
#   JwtOptions__public_key / JwtOptions__private_key —— 令牌互认
#   RedisExtension__KeyPrefix / RedisExtension__DefaultDatabase —— 菜单树缓存要能互相清掉
#   CryptoOptions__sm4_key / CryptoOptions__sm3_pepper —— 同一份加密数据
```

## 「用默认值」段

按现场可选段的末尾放一段注释，逐行写没有单独列出的键：

```
# 以下各项未在此单独列出，用 appsettings.json 的默认值（要改时按上面的格式加一行）：
# Urls 用默认值（http://*:5000）
# RateLimiting__Enabled、RateLimiting__Times 用默认值（关闭 / 5000）
# Cors__AllowedOrigins 用默认值（空数组 = 不放行任何来源；前后端不同源时必须设置）
# HelpPage__CompanyName、HelpPage__Title、HelpPage__Description 用默认值
```

- **一行只列键和默认值，不要在同一段里写否定句或解释**。`verify` 与 `diff` 按整行认：一行注释里出现「默认值」三个字，行内所有像配置键的词都算「已说明」。同一行里夹了「X 不用默认值」这类话会被误认。
- 这一段放在哪都认（`verify` 扫整份文件的注释），但变量自己的注释块里别用「默认值」三个字去提别的键——写「不设时用 appsettings.json 的默认行为」。
- 键名用 `:` 或 `__` 分隔都认；首字母大写的单个词也算键（`Urls`、`AdminSecret`），全小写的英文单词不算。

## 字面示例

下面是一份完整的单宿主示例（Admin 主工程，只有占位值与默认值）。实际生成时按项目的扫描结果增减，不要照抄键。

```
# ============================================================================
# Admin 主工程（Demo.Admin.APIService）部署配置示例
# ----------------------------------------------------------------------------
# 用法：复制为同目录的 .env 后填写真实值；.env 不入库，权限 chmod 600。
# 注入方式：docker compose 的 env_file 把本文件转成容器环境变量；.NET 配置键的 ":" 在这里写成 "__"，
#          数组元素写成 __0 / __1。优先级：appsettings.json < appsettings.{Environment}.json < 环境变量。
# 注意：含 $ 的值用单引号包起来（Compose 对未加引号与双引号的值做变量插值，密码里的 $ 会被替换）。
# 前端构建时变量（VITE_*）不在此文件：它们在 frontend/web/.env* 里，构建时打进静态资源。
# ============================================================================

# ============ 一、生产必填 ============

# 用途：业务库（用户、角色、菜单、字典等）连接串
# 必填 / 可选：必填（Startup.ConfigureServices 直接读取，缺失即启动失败）
# 对应 appsettings：ConnectionString
# 来源：appsettings.json；Startup.cs 读取
# 敏感：是
# 沿用：建议沿用（指向旧库还是新库由运维定；指向新库 = 数据不迁移）
ConnectionString=Host=<DB_HOST>;Port=5432;Username=<DB_USER>;Password=<DB_PASSWORD>;Database=<DB_NAME>

# 用途：框架库（应用信息、授权、访问日志、权限目录等）连接串
# 必填 / 可选：必填（框架库初始化与 /health 探活都读它）
# 对应 appsettings：DefaultConnectionString
# 来源：appsettings.json；框架 AddAdminCommonInfrastructure 读取
# 敏感：是
# 沿用：建议沿用
DefaultConnectionString=Host=<DB_HOST>;Port=5432;Username=<DB_USER>;Password=<DB_PASSWORD>;Database=<DB_NAME>

# 用途：Redis 缓存连接
# 必填 / 可选：必填（首次使用缓存时解析失败）
# 对应 appsettings：RedisExtension:Connection
# 来源：appsettings.json；RedisExtension 扩展方法读取
# 敏感：是
# 沿用：建议沿用
RedisExtension__Connection=<REDIS_HOST>:6379,password=<REDIS_PASSWORD>

# 用途：JWT 国密 SM2 公钥（Base64）
# 必填 / 可选：必填（首次签发 / 验证令牌时解析）
# 对应 appsettings：JwtOptions:public_key
# 来源：appsettings.json；AddThirdNetJwt 读取
# 敏感：否（公钥可公开）
# 沿用：必须沿用旧值（与私钥配对；换密钥对后已发令牌全部失效，Admin 与各 Service 须同步换）
JwtOptions__public_key=<JWT_PUBLIC_KEY>

# 用途：JWT 国密 SM2 私钥（Base64）
# 必填 / 可选：必填
# 对应 appsettings：JwtOptions:private_key
# 来源：appsettings.json；AddThirdNetJwt 读取
# 敏感：是
# 沿用：必须沿用旧值（换值后已发令牌全部失效）
JwtOptions__private_key=<JWT_PRIVATE_KEY>

# 用途：SM4 数据加密密钥——加密手机号密文与微信渠道凭据
# 必填 / 可选：必填（空值或占位串时启动守卫直接拒绝启动）
# 对应 appsettings：CryptoOptions:sm4_key
# 来源：appsettings.json；Startup.cs 的 PhoneCipher.Configure 读取
# 敏感：是
# 沿用：必须沿用旧值（换值后 t_app_user.phone 与 t_app.channel_config 的存量密文全部解不开，微信登录报 channel_not_configured）
CryptoOptions__sm4_key=<SM4_KEY>

# 用途：SM3 查重哈希 pepper——手机号查重的库外秘密
# 必填 / 可选：必填（同上）
# 对应 appsettings：CryptoOptions:sm3_pepper
# 来源：appsettings.json；Startup.cs 的 PhoneCipher.Configure 读取
# 敏感：是
# 沿用：必须沿用旧值（换值需经手机号密文解密后全量重哈希 phone_hash）
CryptoOptions__sm3_pepper=<SM3_PEPPER>

# 用途：Swagger 帮助页的服务基地址（对外访问地址）
# 必填 / 可选：必填（占位串不是合法 URI，每个请求包括 /health/ready 都会抛异常）
# 对应 appsettings：HelpPage:Url
# 来源：appsettings.json；AddAdminCommonHelpPage 读取
# 敏感：否
# 沿用：可重新生成（填实际地址）
HelpPage__Url=https://<PUBLIC_DOMAIN>

# 用途：本地上传根目录
# 必填 / 可选：必填（Admin 模板 0.0.83 及更早的模板值是模板作者机器上的本地路径，服务器没有该路径时启动崩溃；0.0.84 起为空串）
# 对应 appsettings：Storage:Local:RootPath
# 来源：appsettings.json；Startup.cs 的 Configure 读取
# 敏感：否
# 沿用：建议沿用（留空 = 项目内 uploads/；指向的目录要有卷挂载）
Storage__Local__RootPath=

# ============ 二、按现场可选 ============

# 用途：可信代理 IP——网关 / 反代与应用不同机时必填，否则拿不到真实客户端 IP
# 必填 / 可选：可选（默认只信任本机回环地址；非法值启动抛 FormatException）
# 对应 appsettings：KnownProxies（数组）
# 来源：appsettings.json；AddThirdNetForwardedHeaders 读取
# 敏感：否
# 沿用：可重新生成
#KnownProxies__0=10.0.0.1

# 用途：允许跨域的前端来源
# 必填 / 可选：可选（默认空数组 = 不放行任何来源；前后端不同源时必须设置）
# 对应 appsettings：Cors:AllowedOrigins（数组）
# 来源：appsettings.json；AddThirdNetCors 读取
# 敏感：否
# 沿用：可重新生成（支持 * 与 *.example.com）
#Cors__AllowedOrigins__0=https://<PUBLIC_DOMAIN>

# 用途：系统级管理密钥（请求头 X-Admin-Secret）
# 必填 / 可选：可选（为空时管理密钥接口全部拒绝；要用管理接口时必填）
# 对应 appsettings：AdminSecret
# 来源：appsettings.json；AdminSecretAuthorizeAttribute 读取
# 敏感：是
# 沿用：建议沿用（调用方配了旧值就沿用）
#AdminSecret=<CHANGE_ME>

# 用途：Swagger 帮助页的基本认证——未配置时只有 Development 匿名放行，其余环境 401（WebAPI 0.0.42 起）；要在非开发环境看帮助页就两个都设
# 必填 / 可选：可选（模板文件没有这个键，代码读）
# 对应 appsettings：SwaggerAuth:Username / SwaggerAuth:Password
# 来源：框架 SwaggerBasicAuthMiddleware 读取
# 敏感：Password 是
# 沿用：可重新生成
#SwaggerAuth__Username=<SWAGGER_USER>
#SwaggerAuth__Password=<SWAGGER_PASSWORD>

# 以下各项未在此单独列出，用 appsettings.json 的默认值（要改时按上面的格式加一行）：
# Urls 用默认值（http://*:5000）
# RateLimiting__Enabled、RateLimiting__Times 用默认值（关闭 / 5000）
# RedisExtension__KeyPrefix、RedisExtension__DefaultDatabase 用默认值（admin.api / 0；Admin 与各 Service 须一致）
# HelpPage__CompanyName、HelpPage__Title、HelpPage__Description、HelpPage__ConfigFiles 用默认值
# DisplayTimeZone、DisplayTimeZoneStrict 用默认值（Asia/Shanghai / true）
# AppAuth__Enabled、AppAuth__access_ttl_minutes、AppAuth__refresh_ttl_days 用默认值（开 / 120 / 7）
# VisitLog__CleanupStrategy、VisitLog__CleanupEnabled、VisitLog__CleanupRetentionDays 用默认值（Archive / 开 / 30）
# PublicAuth__DefaultClientId 用默认值（swkj_web）
# Storage__Provider、Storage__Local__BaseUrl 用默认值（local / 空 = 同源 /uploads/）
# KnownIPNetworks、ThirdNetGuard 用默认值

# ============ 三、Compose 部署变量 ============
# 以下变量只给 docker-compose.yml 的 ${VAR} 插值用，不是 .NET 配置键。
# 容器时区 TZ（须与 DisplayTimeZone 一致，否则启动校验拒绝启动）在 compose 的 environment 段设置，不在这里。

# 用途：PostgreSQL 容器的超级用户口令（应用连接串里的 <DB_PASSWORD> 要与它一致）
# 必填 / 可选：必填（compose 用 ${POSTGRES_PASSWORD:?} 时未设置直接报错）
# 对应 appsettings：无
# 来源：deploy/docker-compose.yml
# 敏感：是
# 沿用：建议沿用
POSTGRES_PASSWORD=<DB_PASSWORD>

# 用途：宿主机映射端口
# 必填 / 可选：可选（默认 5000）
# 对应 appsettings：无
# 来源：deploy/docker-compose.yml
# 敏感：否
# 沿用：可重新生成
#ADMIN_API_PORT=5000

# 用途：运行环境——决定加载 appsettings.Production.json 与启动校验的严格程度
# 必填 / 可选：可选（Dockerfile 已用 ENV 设为 Production；compose 里再设会覆盖它）
# 对应 appsettings：无（进程环境变量 ASPNETCORE_ENVIRONMENT）
# 来源：deploy/admin-api.Dockerfile
# 敏感：否
# 沿用：可重新生成
#ASPNETCORE_ENVIRONMENT=Production
```

## 写注释时容易犯的错

- **把真实值抄进示例**。从 `appsettings.Development.json` 或旧服务器配置里读到的值一个字符都不要写进来；`verify` 会把敏感键下不是占位符的值报成 `possible-secret`。
- **把 `VITE_*` 写进来**。前端变量另有一份清单。
- **注释里只有「用途」没有「必填 / 可选」**。`verify` 报 `no-required-mark`。
- **「用默认值」段里夹解释句**。会被整行认成「这些键都用默认值」，也可能把别的键名误带进去。
- **数组键只写父键**。`Cors__AllowedOrigins=a` 不会覆盖数组的第 0 个元素，要写 `Cors__AllowedOrigins__0=a`。
- **漏掉框架读、模板没写的键**。`SwaggerAuth`、`ThirdNetGuard`、`AppAuth:WeChatApiBase` 不在模板文件里，但代码读；`known-keys.md` 里有列。
