# 旧配置对比与迁移建议

用户给了旧服务器的 `appsettings.json` / `appsettings.Production.json` / `.env` 时，逐键对比当前清单，产出一张差异表和一份迁移建议。原则：**值不回显**——只说「已设置 / 未设置」和「与清单里的值是否相同」（指纹比对），任何真实值都不进对话、不进文档。

## 1　跑对比

```
node <技能目录>/scripts/scan-config-usage.mjs diff <项目根> --old <旧配置文件> [--env deploy/.env.example] [--env deploy/<Service>.env.example]
```

- 旧文件是 `appsettings*.json`（带注释也行）或 `.env`，脚本自动识别。
- 输出每键一行：`status`（present / new / removed）、`advice`（keep / carry / review / drop）、旧值的形态 `oldKind`（placeholder / empty / default / real）、`oldHasValue`、指纹 `oldFp`；`aliasOf` 表示这一行是 compose 变量名、对应的应用键是它；`commentedOut` 表示清单里这一项是注释掉的赋值（旧配置的键行与清单新增项都可能是）。
- 退出码 1 = 有「必须沿用」的键在新清单里缺失（`missingKeep: true`，此时 `advice` 仍是 `keep`）。**这是会让存量密文解不开的漏项，补上再交付。** 必须沿用的键只写在注释里（`#CryptoOptions__sm4_key=…`）不算配上——`commentedOut: true` 且 `missingKeep: true`，改成普通赋值行。
- 多宿主时把每个宿主的清单都经 `--env` 传入（不传只读 `deploy/.env.example`），否则只在 Service 清单里配的必须沿用键会被当成漏项、退出码 1。

## 2　AI 复核

脚本只比键名。下面几件事要人工看：

- **旧配置是 compose 风格的 `.env`**（变量名与应用键名不同：`JWT_PRIVATE_KEY` ↔ `JwtOptions__private_key`）：脚本按 compose `environment` 段里「应用键: `${VAR}`」的整值映射把它们对上，输出里的 `composeAliases` 是对上的个数、对上的行带 `aliasOf`。值为 0 而旧配置又是 `.env` 时，`removed` 与 `new` 成对出现的两行多半是同一个键的两个名字——去 compose 里人工对上再下结论；值里还拼了别的东西的映射（如 `Host=postgres;Password=${DB_PASSWORD}`）脚本认不出，这种键照旧按各自的字面名字比。
- **旧值仍是占位串的键**（`oldKind: placeholder`）：说明旧服务器其实没配它，却一直在跑——多半这个键在那个项目里确实用不到，或是用了别的方式注入。逐个确认，不要当成「旧服务器有值」写进迁移建议。
- **旧配置里有、模板里没有的键**（`status: removed` / `advice: drop`）：多半是项目自定义键已被废弃，或改了名。查代码确认没有读取点后再写「已废弃，不迁移」；仍有读取点的是漏项。
- **旧配置里没有的新键**（`status: new`）：新版本模板引入的，或旧服务器用别的方式配的。逐个写「首次填写」及怎么取值。
- **同一键两边都有**：比对 `oldFp` 与清单的值——清单里是占位符时没法比，只标「需迁移」。

## 3　差异表格式

写进对话，或附在 `docs/deployment-config.md` 末尾：

```
## 旧服务器配置对比（<旧文件名>，<对比日期>）

| 配置键 | 旧服务器 | 新清单 | 迁移建议 |
|---|---|---|---|
| CryptoOptions:sm4_key | 已设置 | 占位 `<SM4_KEY>` | **必须原样迁移**：换值后手机号密文与微信渠道凭据全部解不开 |
| CryptoOptions:sm3_pepper | 已设置 | 占位 `<SM3_PEPPER>` | **必须原样迁移**：换值需全量重哈希 phone_hash |
| JwtOptions:public_key / private_key | 已设置 | 占位 | **必须沿用同一对**（或安排时机轮换：已发令牌全部失效，Admin 与各 Service 同步换） |
| ConnectionString | 已设置 | 占位 | 建议沿用；指向新库 = 数据不迁移 |
| RedisExtension:Connection | 已设置 | 占位 | 建议沿用 |
| Storage:Local:RootPath | 已设置 | 空 | 确认旧路径在服务器上的实际位置并挂载进容器 |
| AdminSecret | 已设置 | 注释说明用默认值 | 建议沿用：调用方配了旧值；新清单里要加一行 |
| SwaggerAuth:Username / Password | 旧配置没有 | 注释说明 | 新增项：旧服务器（WebAPI 0.0.41 及更早）Swagger 是裸露的；升级到 0.0.42 后不配则非开发环境 401，要用帮助页就设上 |
| LegacyRemovedKey | 已设置 | 清单没有 | 已废弃（代码无读取点），不迁移 |
```

列的说明：

- **旧服务器**列只写「已设置 / 未设置 / 占位串 / 旧配置没有」，不写值。
- **迁移建议**列按 `advice` 写话术：

| advice | 话术 |
|---|---|
| `keep` | **必须原样迁移**：`<换值后果>`（后果文案见 known-keys.md 第 2 节） |
| `carry` | 建议沿用：`<为什么>` |
| `review` | 按需填写：`<默认值 / 怎么取值>` |
| `drop` | 已废弃 / 改名：`<依据>`；仍有读取点的改成「新清单缺这一项，已补」 |
| `new` | 新增项：`<怎么取值>` |

## 4　给运维的迁移步骤

配置说明里的「运维交付步骤」在有旧服务器时改成这样写（没有旧服务器时是「首次填写」的版本，见 deployment-config-doc.md）：

1. 复制 `deploy/.env.example` 为 `deploy/.env`，`chmod 600 deploy/.env`。
2. **必须原样迁移**的值（上表 `keep` + `carry`）：从旧服务器的配置里逐个复制，不要重新生成。在旧服务器上用 `grep` 或打开文件找，**不要把值贴到聊天工具里**。
3. 可以重新生成的值：`<CHANGE_ME>` 类的按注释里的方式生成（密码用 `openssl rand -base64 24` 之类；密钥对按 README 的「SM2 密钥生成」）。
4. 填完自查：`grep -n '<' deploy/.env`——还有尖括号占位符的就是没填的。
5. 启动后按配置说明的「验证」一节核对。

## 5　不要做的事

- 不把旧配置的值写进 `.env.example`、配置说明、对话、changelog。
- 不替用户决定换加密密钥或 JWT 密钥对——这是有数据后果的决定，列出后果让用户选。
- 不把旧服务器上**没设**的键（`oldHasValue: false`）写成「旧服务器有值，建议沿用」。
- 不跳过 `diff` 退出码 1 的情形。
