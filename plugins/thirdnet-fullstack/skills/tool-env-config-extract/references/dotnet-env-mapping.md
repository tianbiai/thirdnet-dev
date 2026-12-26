# 环境变量映射与注入方式

`.env` 本身 ASP.NET 不读。部署时由宿主把 `.env` 转成进程环境变量，.NET 的环境变量提供程序再把它们盖到配置上。本文讲三件事：变量名怎么从配置键来、优先级是什么、Compose `env_file` 怎么解析值。

## 1　变量名：配置键 → 环境变量名

| 配置键（appsettings） | 环境变量名（.env 里写的） | 说明 |
|---|---|---|
| `ConnectionString` | `ConnectionString` | 顶层键原样 |
| `RedisExtension:Connection` | `RedisExtension__Connection` | 节分隔符 `:` 换成 `__` |
| `JwtOptions:private_key` | `JwtOptions__private_key` | 键名里的下划线保持原样，只有 `:` 才换成 `__` |
| `Cors:AllowedOrigins`（数组） | `Cors__AllowedOrigins__0`、`Cors__AllowedOrigins__1` | 数组元素按下标：`__0`、`__1`… |
| `HelpPage:Versions:admin`（字典） | `HelpPage__Versions__admin` | 字典的键当作一层 |
| `Storage:Local:RootPath` | `Storage__Local__RootPath` | 多层逐级 `__` |

- **为什么是 `__`**：`:` 在 Bash 里不能作环境变量名，`__` 全平台可用；.NET 配置键不区分大小写，所以 `redisextension__connection` 也认，但保持与 appsettings 一致的大小写便于对照。
- **数组只能按下标覆盖、不能缩短**：`Cors__AllowedOrigins__0=a` 只覆盖第 0 个，模板里若有两个元素，第 1 个仍在。模板数组为空时从 `__0` 开始写即可。
- **空值也是覆盖**：`Storage__Local__RootPath=` 把它置成空串（Admin 模板 0.0.83 及更早的模板值是模板作者机器上的本地路径、服务器上通常没有它，正是要置空让它回退到项目内 `uploads/`；0.0.84 起模板值为空串）。删掉这一行才是「不覆盖、用模板值」。
- **`ConnectionStrings:X`**：模板把连接串放在顶层 `ConnectionString` / `DefaultConnectionString`，没有 `ConnectionStrings` 节；`GetConnectionString("X")` 读的是 `ConnectionStrings:X`，模板里读不到。扫描脚本把这类读取点列出来但不要求覆盖。

## 2　优先级

同一个键在多处出现时，后加载的覆盖先加载的（模板宿主 `Host.CreateDefaultBuilder` 的默认顺序）：

```
appsettings.json  <  appsettings.{Environment}.json  <  用户机密（仅 Development）  <  环境变量  <  命令行
```

- `ASPNETCORE_ENVIRONMENT=Production` 时加载的是 `appsettings.Production.json`。生产上不要入库这个文件，服务器配置只走 `.env`。
- `DOTNET_` / `ASPNETCORE_` 前缀的变量另有一套宿主级含义（如 `ASPNETCORE_URLS` 覆盖 `Urls`），不要拿它们给业务配置键命名。
- 在 Compose 里，同一服务 `environment:` 段的值优先于 `env_file:` 的值——即使 `environment:` 里是空值也覆盖。

## 3　Compose `env_file` 怎么解析值

以下按 Compose 规范（compose-spec 容器规范 `env_file` 节）整理，并在 Compose v2.40.0 上实测过（`docker compose config` 看解析结果）。

| 写法 | 解析结果 | 注意 |
|---|---|---|
| `VAR=VAL` | `VAL` | 未加引号 |
| `VAR="VAL"` | `VAL` | 双引号剥掉 |
| `VAR='VAL'` | `VAL` | 单引号剥掉 |
| `VAR=VAL # comment` | `VAL` | 行内注释前面**必须有空格** |
| `VAR=VAL# not a comment` | `VAL# not a comment` | `#` 前没空格不是注释 |
| `VAR="$OTHER"`、`VAR=$OTHER` | `$OTHER` 被**插值**（未设置的变量替换为空并告警） | **密码里带 `$` 会被替换** |
| `VAR='$OTHER'` | 字面量 `$OTHER` | 单引号不插值 |
| `VAR="a\tb"` | `a` + 制表符 + `b` | 双引号里 `\n` `\r` `\t` `\\` 是转义 |
| `VAR='a\tb'`、`VAR=a\tb` | 字面量 `a\tb` | 单引号与未加引号不转义 |
| `VAR=` | 空串 | — |
| `VAR`（没有 `=`） | 变量未设置 | 与空串不同 |

**对 `.env` 的三条要求**（写进 `.env.example` 文件头）：

1. 含 `$` 的值用**单引号**包起来（随机生成的密码常含 `$`）。
2. 值里不要用双引号包含反斜杠的内容（会被当转义）；JWT 密钥是 Base64，没有反斜杠，不受影响。
3. 行内注释前留一个空格。

Compose v2.30.0 起可用 `format: raw` 让 `env_file` 原样传值、不插值：

```yaml
services:
  admin-api:
    env_file:
      - path: ./deploy/.env
        format: raw
```

项目现有 compose 没有 `env_file`、用的是 `${VAR}` 插值时，插值规则相同（`${VAR:?提示}` 在变量未设置时报错并退出，`${VAR:-默认}` 给默认值）。这种风格下 `.env` 是给 compose 文件用的，应用键要再经 `environment:` 映射成 `Key__Subkey: ${VAR}` 才进容器。本技能不改 compose，只在配置说明里写清当前是哪种风格、缺什么。

## 4　其他宿主的注入方式

| 宿主 | 做法 | 备注 |
|---|---|---|
| systemd | `EnvironmentFile=/opt/app/deploy/.env`（在 `[Service]` 段） | 文件格式与 Compose 类似（`KEY=VAL`，`#` 注释），**不做插值**；改后 `systemctl daemon-reload` 再重启 |
| Windows 服务 | 注册表 `HKLM\SYSTEM\CurrentControlSet\Services\<名>\Environment`（多字符串 `REG_MULTI_SZ`），或启动脚本里 `set` | 项目模板带 `UseWindowsService()`；没有现成的 `EnvironmentFile`，要把 `.env` 逐行导入 |
| 直接 `dotnet` 进程 | 启动前 `export`/`set`，或 `dotnet run` 的命令行参数 `Key=Value` | 命令行会进 shell 历史，密钥不要走这条路 |

不管哪种宿主，`.env` 的权限都设成 `600`、属主是运行账户；不要进版本库。

## 5　前端不是这一套

Vite 的 `.env` / `.env.production` 是**构建时**由 Vite 读取、以 `import.meta.env.VITE_X` 的形式打进静态 JS 的，与服务器上的运行时 `.env` 无关。改前端变量要重新构建、重新发布静态资源。`VITE_*` 会出现在浏览器里，不能当保密凭据。两套东西分开维护，不要把 `VITE_*` 写进后端的 `deploy/.env.example`。前端 env 约定见 `framework-guide` 手册的 web-template.md「项目根目录」「构建模式」与 minigram-template.md「构建模式与 env 矩阵」。
