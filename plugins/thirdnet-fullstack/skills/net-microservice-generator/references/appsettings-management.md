# appsettings 配置文件管理规范

## 概述

.NET 微服务项目的配置文件分为三个层级，各司其职、严格隔离。`appsettings.json` 作为配置模板提交到版本库，通过有意义的字符串值或注释说明每个字段的用途，让开发者一目了然。CI/CD 流水线在部署时直接替换对应属性值为生产环境配置。

## 1. 文件职责

| 文件 | 用途 | 是否提交 |
|------|------|---------|
| `appsettings.json` | 配置模板 — 包含所有配置项的结构定义，值使用说明性字符串或注释标识用途，不包含任何真实环境信息 | ✅ 提交至版本库 |
| `appsettings.Development.json` | 开发环境配置 — 包含本地开发用的真实连接字符串、密钥等，会覆盖模板中的对应项（模板随包下发一份，见第 4 节） | ❌ 不提交（Admin 模板 0.0.72 起解决方案根自带 `.gitignore`；更早模板或独立工程见第 6 节自行添加规则） |
| 生产环境配置 | 运行时注入 — 由 CI/CD 流水线在部署时直接替换 JSON 属性值为生产配置 | ❌ 不提交 |

## 2. 模板值格式

`appsettings.json` 作为配置模板，不使用占位符语法，而是通过**有意义的字符串值**或**注释说明**让开发者理解每个字段的用途：

- 敏感值（密码、密钥、连接字符串）使用说明性字符串（如 `"数据库连接字符串"`, `"Redis连接地址"`）
- 非敏感默认值（如 `KeyPrefix`、`DefaultDatabase`）直接写入实际默认值

```json
{
  "DefaultConnectionString": "数据库连接字符串（PostgreSQL）",
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "myapp",
    "DefaultDatabase": 0
  },
  "JwtOptions": {
    "public_key": "JWT公钥（SM2/RSA）"
  }
}
```

### 新增配置项流程

新增配置项时，必须严格按以下顺序操作：

1. **先**在 `appsettings.json` 中添加模板版本（说明性值或默认值）
2. **再**在 `appsettings.Development.json` 中添加对应的开发值

## 3. 完整 appsettings.json 模板

新建微服务项目时，`appsettings.json` 应包含以下标准配置节（根据项目需要增减）：

```json
{
  // 数据库连接字符串
  "DefaultConnectionString": "框架配置库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",
  // 服务库连接串：存储服务自有业务数据；ServiceDbContext 与 CacheDbContext 共用，
  // Startup.cs / MigrateHelper.cs 以 Configuration["ConnectionString"]! 读取，不可缺失
  "ConnectionString": "服务数据库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",

  // Redis 缓存配置
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "myapp",
    "DefaultDatabase": 0
  },

  // JWT 认证配置
  "JwtOptions": {
    "public_key": "JWT公钥",
    "private_key": "JWT私钥",
    "type": "SM2"
  },

  // Swagger 帮助页面（Versions：分组名 → 显示名，SwaggerHelper 据此生成各分组的 swagger 端点）
  "HelpPage": {
    "Title": "服务名称 API",
    "Description": "服务描述",
    "Versions": {
      "service": "service"
    }
  },

  // 跨域配置：AllowedOrigins 为字符串数组，支持通配符（*.example.com、192.168.1.*、* 全部允许）；
  // 数组为空不放行任何来源，未配置 Cors 节时 CORS 不生效
  "Cors": {
    "AllowedOrigins": []
  }
}
```

## 4. appsettings.Development.json 示例

模板随包下发这份文件（Admin 模板 0.0.68 起、Service 模板 0.0.59 起；2026-12-14 在 Admin 0.0.70、Service 0.0.62 的已发布包上核过）：两个连接串都指向共享根 `docker-compose.yml` 起的本地库（端口 15432），Redis 是 `127.0.0.1:16379`，JWT 密钥对与 Admin 是同一对，微服务另有 `Urls: http://localhost:5001`。所以生成项目之后**不需要手动创建它**，`docker compose up -d` 之后直接运行。要连自己的库时再改；下面是一份连自有开发环境的示例（结构参考）：

```json
{
  "DefaultConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_dev",
  "ConnectionString": "Host=localhost;Port=5432;Username=devuser;Password=devpass;Database=myapp_service_dev",

  "RedisExtension": {
    "Connection": "localhost:6379,password=devpass",
    "KeyPrefix": "myapp"
  },

  "JwtOptions": {
    "public_key": "MIIBIjANBgkq...开发环境公钥...",
    "private_key": "MIIEvgIBADAN...开发环境私钥...",
    "type": "SM2"
  },

  "HelpPage": {
    "Title": "MyApp API",
    "Description": "MyApp 开发环境 API 文档",
    "Versions": {
      "service": "service"
    }
  },

  "Cors": {
    "AllowedOrigins": ["http://localhost:5173", "http://localhost:3000"]
  }
}
```

> **注意**：此文件中的值仅为本地开发环境配置，不得提交至版本库。

## 5. 字段一致性要求

`appsettings.json` 与 `appsettings.Development.json` 的配置节结构必须保持一致，具体要求：

| 规则 | 说明 |
|------|------|
| 覆盖机制 | `appsettings.Development.json` 仅需包含需要覆盖的属性，未覆盖的属性自动继承 `appsettings.json` 的值 |
| 属性名匹配 | `appsettings.Development.json` 中出现的属性名必须与 `appsettings.json` 中的同名属性一致，值类型必须匹配 |
| 新增配置项 | 在 `appsettings.json` 中新增配置项后，如需在开发环境使用不同值，再在 `appsettings.Development.json` 中添加覆盖 |

### 验证方式

在本地开发环境启动项目时，确认所有配置节均能正确读取且无缺失字段警告。

## 6. 版本控制

### .gitignore 配置

Admin 模板 0.0.72 起，解决方案根自带 `.gitignore`（模式不带前导斜杠，覆盖同在根下生成的微服务子目录里的 `appsettings.Development.json` / `appsettings.Production.json`）。**更早的 Admin 模板（≤ 0.0.71）、独立创建的 Service 工程、或生成的目录里确实没有 `.gitignore` 时**，把下面两条加进版本库根的 `.gitignore`：

```gitignore
# 环境配置（包含敏感信息，不提交）
**/appsettings.Development.json
**/appsettings.Production.json
```

> 创建后先看解决方案根有没有 `.gitignore` 再决定是否补；模板版本与基线说明见 [project-creation](../../backend-workflow/references/project-creation.md)「事实依据」。

### 安全规则

- 工程的 `.gitignore` 里有上面两条时，Git / SVN 提交会自动忽略 `appsettings.Development.json`；没有这两条时它会被提交——新项目第一次提交前先确认
- **禁止**将包含真实密码、密钥的配置文件提交至版本库
- 如需共享开发环境配置，应通过内部文档或安全渠道传递，不进入代码仓库

## 7. 新成员入职

新开发人员克隆代码后，按以下步骤配置本地开发环境：

1. **克隆仓库**：`git clone <repo-url>`
2. **阅读模板**：查看 `appsettings.json` 中每个字段的说明，了解各配置项的用途
3. **准备开发配置**：`appsettings.Development.json` 不在版本库里。用模板新生成的项目自带一份；克隆已有项目时向团队成员要一份，或按第 4 节的示例在 API 项目目录下自己建
4. **起本地环境**：在 Admin 解决方案根 `docker compose up -d`（或向团队确认是否用共用的开发库）
5. **验证启动**：运行项目，确认所有配置节均能正确读取且无报错
6. **确认不提交**：工程的 `.gitignore` 里有第 6 节的两条，`appsettings.Development.json` 不会被 `git add` 提交

## 8. CI/CD 集成

生产环境的配置通过 CI/CD 流水线注入，不进入版本库：

| 阶段 | 操作 |
|------|------|
| 构建 | 使用 `appsettings.json` 模板 |
| 部署 | CI/CD 流水线直接替换 JSON 中对应属性的值为生产环境配置（通过配置中心或文件替换） |
| 验证 | 部署后检查应用启动日志，确认所有配置节已正确注入 |

### 常见配置项说明

| 配置节 | 属性 | 说明 |
|--------|------|------|
| 顶层 | `DefaultConnectionString` | PostgreSQL 框架配置库连接字符串 |
| 顶层 | `ConnectionString` | 服务业务库连接字符串（`ServiceDbContext` 与 `CacheDbContext` 共用；`Startup.cs` / `MigrateHelper.cs` 以索引器读取，不可缺失） |
| `RedisExtension` | `Connection` | Redis 连接地址（host:port,password=xxx） |
| `RedisExtension` | `KeyPrefix` | 缓存键前缀，多应用隔离 |
| `RedisExtension` | `DefaultDatabase` | 默认数据库编号 |
| `JwtOptions` | `public_key` | JWT 公钥 |
| `JwtOptions` | `private_key` | JWT 私钥 |
| `JwtOptions` | `type` | 密钥类型（SM2/RSA） |
| `HelpPage` | `Title` | Swagger 文档标题 |
| `HelpPage` | `Description` | Swagger 文档描述 |
| `HelpPage` | `Versions` | Swagger 分组（分组名 → 显示名，如 `service`），`SwaggerHelper` 据此生成分组端点 |
| `Cors` | `AllowedOrigins` | 允许的跨域来源（字符串数组，支持通配符 `*.example.com`、`192.168.1.*`、`*`）；数组为空不放行任何来源，未配置 `Cors` 节时 CORS 不生效 |
