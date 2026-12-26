# 项目创建完整步骤（project-creation）

> 本文件是 `flow-scaffold` 技能的后端建项参考：新建 Admin 管理后台项目时用 Read 打开，按步骤执行。核心约束（模板取最新强制流程、配置口径）以 SKILL.md 为准。
>
> 事实依据：Admin 模板 0.0.70 → 0.0.72 与 Service 模板 0.0.62 → 0.0.63 在隔离环境里实际生成过，下面的目录树、配置文件与命令结果都核过；测试底座 `e2e/` 自 Admin 模板 0.0.71 起随包下发，0.0.72 起底座自动识别嵌套布局的前端工程、解决方案根自带 `.gitignore`。实际版本以不带参数的 `dotnet new uninstall` 列出的模板包版本与解决方案根的 `.template-version.json` 为准（`dotnet new list` 只确认模板已注册，不显示版本）。
>
> 基线说明（各技能涉及模板版本的说法以本节为准，不另处标注）：2026-12-15 审核时本地框架仓源码基线为 Admin 模板 0.0.70 / Service 0.0.62（不含 `e2e/` 与 `.gitignore`），0.0.71 起的行为以已发布包的实际生成结果为准；拿到新模板后先按本文件目录树复核一遍再改文档。

## 创建 Admin 管理后台项目

```bash
# 1. 配置 NuGet 源（一次性；地址不在仓库里，从本机配置文件取，做法见 [registries](../../framework-guide/references/registries.md)）
#    源是 HTTP：.NET 10 SDK 下要带 --allow-insecure-connections，否则报「NuGet 需要 HTTPS 源」
source ~/.config/thirdnet/registries.env      # 没有这个文件：向发布管理员 / 团队负责人索取地址后自己建
dotnet nuget add source "$NUGET_INTERNAL" -n ThirdNet --allow-insecure-connections

# 2. 安装最新模板（强制流程：清 http-cache → 卸载 → --force 安装 → 核对已安装版本；
#    四步作用与"为何要清 http-cache"见 [template-install](template-install.md)）
dotnet nuget locals http-cache clear
dotnet new uninstall ThirdNet.Admin.Template 2>/dev/null || true
dotnet new install ThirdNet.Admin.Template --force
dotnet new uninstall                             # 不带参数：只列出已安装模板包与版本，不卸载任何东西

# 3. 创建项目（在 backend/ 目录内）
mkdir -p backend
cd backend
dotnet new thirdnet-admin -n {ProjectName} -o {ProjectName}.Admin

# 4. 进入解决方案根（模板产物的根目录；步骤 4–8 的相对路径以此为准）
#    解决方案 {ProjectName}.slnx 由模板自带（Admin 模板 0.0.60 起），已含 Admin / Tools 两个文件夹共 4 个工程
#    ——不要再执行 dotnet new sln，否则目录里会多出一份解决方案
cd {ProjectName}.Admin
dotnet sln {ProjectName}.slnx list          # 应看到 Admin 文件夹 2 个工程、Tools 文件夹 2 个工程

# 5. 起本地环境（在解决方案根执行；PostgreSQL 16 + Redis 7 两个容器，不需要在本机装数据库）
docker compose up -d                        # 本机只有独立版 docker-compose 时，命令换成 docker-compose up -d

# 6. 运行（首次启动自动完成数据库迁移、菜单与配置对账、空库播种——不需要 dotnet ef database update）
dotnet run --project Admin/{ProjectName}.Admin.APIService
#    就绪标志：GET http://localhost:5000/health/ready 返回 200（后端是纯 API，根地址 404 属正常）
#    种子账号 admin（初始密码写在项目 Admin/{ProjectName}.Admin.Database/SeedData.cs 的播种代码里），首次登录强制改密；改密前除登录 / 刷新 / 登出 / 改密外的接口都返回 403

# 7.（默认开启，可跳过）配置 Postgres MCP —— 让 AI 助手能在本工程内直查 PostgreSQL
#    调用技能 tool-mcp（flow-scaffold 步骤 7 默认带这一步）：读取随包开发配置里的连接串、
#    AskUserQuestion 让你确认暴露框架库(DefaultConnectionString) 还是业务库(ConnectionString)。
#    配置按宿主落盘（Claude Code：.mcp.json；ZCode：.zcode/config.json），写到用户打开 IDE 的那一层
#    （全栈布局是 {项目根}，只做后端才是解决方案根），并加入版本库根的忽略规则——落点与写法见该技能。
#    不想用就跳过；后续随时用同技能补装。

# 8.（仅 Admin 模板 0.0.71 需要；0.0.72 起跳过这一步）给测试底座登记前端工程位置
#    测试底座从 Admin 模板 0.0.72 起自动识别嵌套布局：解决方案根下两层内扫不到前端时，
#    回退到上两级的 frontend/web 与 frontend/minigram（目录存在且 package.json 声明了
#    element-plus / @dcloudio/uni-app 才采用）——本技能建的布局正中这条回退，不需要登记。
#    0.0.71 及更早的底座只扫两层内，需要用 Write 工具新建 e2e/target.json 指路（模板不带这个文件，
#    归项目所有、升级不覆盖），内容按实际情况二选一——
#      只建了管理后台（仅 0.0.71 需要）：            { "webDir": "../../frontend/web" }
#      另建了小程序（frontend/minigram/ 已存在；仅 0.0.71 需要）： { "webDir": "../../frontend/web", "minigramDir": "../../frontend/minigram" }
#    minigramDir 只在该目录真实存在时写（指向不存在的目录，detect 不拦、起环境时才报错）；
#    这一步放在两个前端工程都建完之后（`flow-scaffold` 步骤 6）。
#    只做后端、或前端与解决方案根同级（旧布局）时不需要这一步。
```

### 配置口径

`Admin/{ProjectName}.Admin.APIService/appsettings.json`（入库）里仍然只有说明性占位串：`DefaultConnectionString` / `ConnectionString` 是中文描述串，`RedisExtension.Connection` 为 `"Redis连接地址（host:port,password=xxx）"`，`JwtOptions` 的 `public_key` / `private_key` 为 `"JWT公钥（SM2）"` / `"JWT私钥（SM2）"`，`AdminSecret` 为空串，`CryptoOptions` 的 `sm4_key` / `sm3_pepper` 为占位串。**本地开发基本不用改它**（一处例外见下）：随包下发的 `appsettings.Development.json` 已指向根目录 `docker-compose.yml` 的端口与口令，连开发用的 JWT 密钥对、`sm4_key` / `sm3_pepper` 都是填好的，`dotnet run` 走的就是 Development 环境。

需要动配置的只有三种情况：

- **本机没有模板里写死的上传目录**：入库的 `appsettings.json` 里 `Storage:Local:RootPath` 的模板值在 Admin 模板 0.0.83 及更早是模板作者机器上的本地路径（随包原样下发；0.0.84 起为空串，不再有此问题）；`Startup.cs` 的 `Configure` 读到非空值就无条件 `Directory.CreateDirectory`（不看环境）——目录所在盘不存在或无权写入时在这一步抛异常、启动失败。处理：不动入库的 `appsettings.json`，在同目录**不入库**的 `appsettings.Development.json` 里加 `"Storage": { "Local": { "RootPath": "" } }`——留空即回退到项目内 `uploads/`（目录不存在会自动创建）。
- **连自己的数据库**：改 `appsettings.Development.json` 的两个连接串。换 API 端口也改这个文件里的 `Urls`（它的优先级高于 `launchSettings.json` 的 `applicationUrl`）；开发环境只绑定本机回环地址，局域网访问不到。
- **生产部署**：以环境变量覆盖为主——服务器 `deploy/.env` 经 Docker Compose `env_file` 注入，变量名把配置键的 `:` 换成 `__`，优先级 `appsettings.json` < `appsettings.{Environment}.json` < 环境变量。占位串没替换时启动会被拒绝——`Startup.ConfigureServices` 里的 `PhoneCipher.Configure` 读到空值或占位串直接抛异常，`HelpPage.Url` 的占位串不是合法 URI。`sm4_key` 与 `sm3_pepper` 的要求：前者建议 16 字符以上随机串（手机号密文与渠道凭据共用），后者建议 32 字符以上随机串（`phone_hash` 查重哈希的库外秘密）。哪些键必须填、哪些必须沿用旧服务器的值，由 `tool-env-config-extract` 在交付前扫出来写进 `deploy/.env.example`，建项阶段不用管。

已安装的模板版本（不带参数的 `dotnet new uninstall` 输出里 `ThirdNet.Admin.Template` 的「版本」）低于 0.0.68 时，模板不带 `docker-compose.yml` 与随包的开发配置：先按强制流程把模板升到最新，不要退回「手填连接串再手动迁移」的旧做法。

### 忽略规则

Admin 模板 0.0.72 起，解决方案根自带一份 `.gitignore`（随包骨架，项目可改）：`bin/`、`obj/`、`.vs/`、`*.user`、`*.lscache`、`uploads/`、`node_modules/`、`test-results/`、`playwright-report/`、`appsettings.Development.json`、`appsettings.Production.json`、`.mcp.json`——模式不带前导斜杠，对各层子目录（含同根生成的微服务）都生效。注意它管不到**版本库根**：全栈布局下 MCP 配置（`.mcp.json` 或 `.zcode/config.json`）在 `{项目根}/`（解决方案根外面两级，含真实账密、绝不能入库），版本库根要有自己的忽略规则把它盖住（git 在版本库根 `.gitignore` 至少加 `.mcp.json` 与 `.zcode/`）。0.0.71 及更早的模板不带任何 `.gitignore`：工程里没有就建一份，至少忽略 `appsettings.Development.json`、`.mcp.json`、`.zcode/`、`bin/`、`obj/`，放**版本库根**（`{项目根}/`，与 MCP 配置同层）；只做后端、版本库根就是解决方案根时才放解决方案根。

以上是 git 工程的规则。**SVN 工程不读 `.gitignore`**：在版本库根用 `svn propedit svn:global-ignores .` 把 `appsettings.Development.json`、`appsettings.Production.json`、`.mcp.json`、`.zcode` 写成换行分隔的忽略列表（SVN 1.8 起子目录继承；更旧的 SVN 用 `svn:ignore` 在对应目录逐个设置），提交前用 `svn status` 确认开发配置与 MCP 配置不在待提交列表里。SVN 的完整忽略清单（另有 `node_modules`、`dist`、`deploy/.env`、`config/env` 等）与核对 / 补齐的做法在 `tool-svn-release` 的 [svn-conventions](../../tool-svn-release/references/svn-conventions.md)（`ignores check` / `ignores ensure` 先看计划，确认后加 `--yes`），建项后首次提交前核对一遍；提交本身也由它在用户确认计划后执行。

### 生成结果

`dotnet new thirdnet-admin` 的模板产物是解决方案根下的 `.slnx`、版本标记、`docker-compose.yml`、`README.md`、`.vscode/`、`e2e/` 与 `Admin/`、`Tools/` 两个目录；`plan.md` / `changelog.md` / `spec.md` **不是模板产物**，由后续 ② 规划（`flow-plan`）生成，建项不产出：

```
backend/
└── {ProjectName}.Admin/                       # 解决方案根（dotnet new thirdnet-admin -o 产物）
    ├── {ProjectName}.slnx                     # 模板自带：Admin / Tools 两个文件夹，共 4 个工程
    ├── .template-version.json                 # Admin 模板版本标记（thirdnet-migrate、测试编排的 detect 都读它）
    ├── .gitignore                             # Admin 模板 0.0.72 起自带（随包骨架，项目可改）
    ├── docker-compose.yml                     # 本地环境：PostgreSQL 16（15432）+ Redis 7（16379）
    ├── README.md                              # 模板自带的本地测试环境说明
    ├── e2e/                                   # 测试底座（Admin 模板 0.0.71 起随包下发；业务用例放 e2e/business/）
    │   └── target.json                        # 仅 0.0.71 需要写（0.0.72 起底座自动识别嵌套布局）——登记前端工程位置（归项目所有）
    ├── .vscode/                               # launch.json / settings.json / extensions.json
    ├── plan.md                                # 非模板产物——② 规划（flow-plan）生成，建项不产出
    ├── changelog.md                           # 非模板产物——同上
    ├── spec.md                                # 非模板产物——项目级规格说明书（全局唯一），同上
    ├── Admin/
    │   ├── {ProjectName}.Admin.APIService/    # API 宿主（Controllers、Services、DTOs；三层各自内部按 Manager/App/Cockpit/Third/Shared 分端，Cockpit 按需）
    │   │   ├── appsettings.json               # 入库；说明性占位串
    │   │   └── appsettings.Development.json   # 随包的开发配置；不入库
    │   └── {ProjectName}.Admin.Database/      # AdminDbContext + 实体 + EntityConfigurations
    └── Tools/
        ├── {ProjectName}.Common/              # 常量、枚举、DI 扩展、AdminControllerBase
        └── {ProjectName}.Cache/               # Redis 缓存域
```

> 全栈布局下还有两样不在这棵树里：MCP 配置在**项目最外层**（`{项目根}/`，与 `README.md` 同层——含真实账密，须被忽略；解决方案根的 `.gitignore` 管不到这一层，版本库根要有忽略规则：git 写 `.gitignore`，SVN 设 `svn:global-ignores` / `svn:ignore`，见上文「忽略规则」），两个前端工程在 `{项目根}/frontend/web/`、`{项目根}/frontend/minigram/`（测试底座 0.0.72 起自动识别这一落点）。

## 创建 Service 微服务项目

完整步骤见 [service-creation](service-creation.md)。三个要点：微服务生成在 **Admin 解决方案根内**（`backend/{ProjectName}.Admin/`，与 `.slnx`、`Admin/` 同级），不要在 `backend/` 下生成；自带 4 个工程，全部加进 Admin 的解决方案；前提是 Admin 已启动过一次（框架库由 Admin 迁移，微服务只迁移自己的 schema）。

```bash
# 安装最新模板（强制流程与四步作用见 [template-install](template-install.md)）
dotnet nuget locals http-cache clear
dotnet new uninstall ThirdNet.Service.Template 2>/dev/null || true
dotnet new install ThirdNet.Service.Template --force
dotnet new uninstall                             # 不带参数：只列出已安装模板包与版本，不卸载任何东西

# 在 Admin 解决方案根内生成
cd backend/{ProjectName}.Admin
dotnet new thirdnet-service -n {ServiceName}
# 加入解决方案的命令、生成的目录树与运行方式见 service-creation.md
```
