// scan-config-usage.mjs 的纯函数测试 + 三条子命令的端到端用例（node:test，零依赖）
// 运行：node --test scripts/scan-config-usage.test.mjs   （或从仓库根：node --test plugins/thirdnet-fullstack/skills/tool-env-config-extract/scripts/scan-config-usage.test.mjs）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  VERSION,
  stripJsonComments,
  stripTrailingCommas,
  parseJsonc,
  classifyValue,
  isSecretKey,
  fingerprint,
  flattenKeys,
  envNameToKey,
  keyToEnvName,
  parseEnvFile,
  extractReads,
  detectConfigPipeline,
  extractEntryCalls,
  readProjectReferences,
  extractSectionConsts,
  extractOptionBindings,
  extractEnvUsages,
  findHosts,
  findFrontends,
  scanCompose,
  scanIgnoreRules,
  scanDeployAssets,
  readHostSettings,
  scanProject,
  coverageErrors,
  notedDefaultKeys,
  verifyEnvExample,
  readOldConfig,
  diffConfig,
  composeAliasMap,
  KEEP_KEYS_RE,
  CARRY_SENSITIVE_RE,
} from './scan-config-usage.mjs'

const SCRIPT = fileURLToPath(new URL('./scan-config-usage.mjs', import.meta.url))

// 建一个临时目录并在用例结束后清理
function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// 写文件到 dir/relPath，自动创建嵌套目录
function put(dir, relPath, content = '') {
  const abs = path.join(dir, relPath)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
}

// 跑一次 CLI：返回 { status, out, err }
function run(args, cwd) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd })
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}

// 一个最小但形状完整的 ThirdNet 项目：Admin 宿主 + 一个类库 + 一个前端 + 部署资产
function makeProject(dir) {
  put(dir, 'backend/Demo.Admin/Admin/Demo.Admin.APIService/appsettings.json', `{
  // 框架库连接串
  "DefaultConnectionString": "框架配置库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",
  "ConnectionString": "业务数据库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）",
  "Urls": "http://*:5000",
  "RedisExtension": {
    "Connection": "Redis连接地址（host:port,password=xxx）",
    "KeyPrefix": "admin.api", // 缓存键前缀
    "DefaultDatabase": 0
  },
  "JwtOptions": {
    "public_key": "JWT公钥（SM2）",
    "private_key": "JWT私钥（SM2）",
    "type": "SM2"
  },
  "HelpPage": {
    "Url": "API服务地址（如 http://localhost:5000）",
    "Title": "Demo API",
    "Versions": { "admin": "admin" }
  },
  "CryptoOptions": {
    "sm4_key": "SM4数据加密密钥（至少16字符）",
    "sm3_pepper": "SM3查重哈希pepper（建议32字符以上随机串）"
  },
  "Storage": { "Provider": "local", "Local": { "RootPath": "e:\\\\test\\\\pic", "BaseUrl": "" } },
  "Cors": { "AllowedOrigins": [] }, // 为空则允许所有来源
  "AdminSecret": "",
  "KnownProxies": [],
  "RelayTunnel": { "HeartbeatMs": 20000, "MaxBodyBytes": 33554432, },
}`)
  put(dir, 'backend/Demo.Admin/Admin/Demo.Admin.APIService/appsettings.Development.json', `{
  "ConnectionString": "Host=db;Username=real_user;Password=real_password_for_test;Database=demo",
  "RedisExtension": { "Connection": "redis:6379,password=devpass" }
}`)
  put(dir, 'backend/Demo.Admin/Admin/Demo.Admin.APIService/Startup.cs', `
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
public class Startup
{
    public Startup(IConfiguration configuration) { Configuration = configuration; }
    public IConfiguration Configuration { get; }
    public void ConfigureServices(IServiceCollection services)
    {
        var cs = Configuration["ConnectionString"]!;
        var root = Configuration.GetSection("Storage:Local")["RootPath"];
        services.Configure<AppAuthOptions>(Configuration.GetSection("AppAuth"));
        var options = new RelayOptions();
        Configuration.GetSection("RelayTunnel").Bind(options);
        PhoneCipher.Configure(Configuration["CryptoOptions:sm4_key"]!, Configuration["CryptoOptions:sm3_pepper"]!);
        var strict = Configuration.GetValue("DisplayTimeZoneStrict", true);
        var legacy = Configuration.GetConnectionString("Default");
        var fromEnv = Environment.GetEnvironmentVariable("DEMO_EXTERNAL_TOKEN");
    }
}
`)
  put(dir, 'backend/Demo.Admin/Admin/Demo.Admin.APIService/Program.cs', `
public static class AdminHostBuilder
{
    public static IHost BuildAdminWebHost<TStartup>(string[] args) where TStartup : class
        => Host.CreateDefaultBuilder(args).ConfigureWebHostDefaults(w => w.UseStartup<TStartup>()).Build();
}
`)
  put(dir, 'backend/Demo.Admin/Tools/Demo.Common/OperLog/DatabaseOperLogLogger.cs', `
public class DatabaseOperLogLogger
{
    public DatabaseOperLogLogger(IConfiguration configuration) : base()
    {
        _connection = configuration["ConnectionString"]!.GetConnectionStringWithAppName();
    }
}
`)
  put(dir, 'backend/Demo.Admin/Tools/Demo.Common/Demo.Common.csproj', '<Project Sdk="Microsoft.NET.Sdk" />')
  put(dir, 'backend/Demo.Admin/Tools/Demo.Common/Storage/StorageOptions.cs', 'public class StorageOptions\n{\n    public const string SectionName = "Storage";\n    public string Provider { get; set; } = "local";\n}\n')
  put(dir, 'backend/Demo.Admin/Tools/Demo.Common/Extensions/StorageExtensions.cs', 'public static class StorageExtensions\n{\n    public static IServiceCollection AddStorage(this IServiceCollection services, IConfiguration config)\n    {\n        services.Configure<StorageOptions>(config.GetSection(StorageOptions.SectionName));\n        return services;\n    }\n}\n')
  put(dir, 'backend/Demo.Admin/Admin/Demo.Admin.APIService/Demo.Admin.APIService.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web" />')
  put(dir, 'backend/Demo.Admin/deploy/docker-compose.yml', `services:
  admin-api:
    build: ..
    environment:
      TZ: Asia/Shanghai
      ConnectionString: Host=postgres;Password=\${DB_PASSWORD:?请在 .env 中设置 DB_PASSWORD};Database=demo
      JwtOptions__private_key: \${JWT_PRIVATE_KEY:?请在 .env 中设置 JWT_PRIVATE_KEY}
  redis:
    image: redis:7-alpine
`)
  put(dir, 'backend/Demo.Admin/deploy/admin-api.Dockerfile', 'FROM mcr.microsoft.com/dotnet/aspnet:10.0\nENV ASPNETCORE_ENVIRONMENT=Production\n')
  put(dir, 'frontend/web/.env', 'VITE_MOCK_ENABLED=false\nVITE_API_BASE_URL=\nVITE_API_TARGET=http://localhost:5000\n')
  put(dir, 'frontend/web/.env.production', 'VITE_MOCK_ENABLED=false\nVITE_BASIC_AUTH_KEY=\n')
  put(dir, 'frontend/web/.env.local', 'VITE_BASIC_AUTH_KEY=should_not_be_reported_anywhere\n# VITE_MOCK_ENABLED=true\n')
  put(dir, 'frontend/web/vite.config.ts', "export default ({ mode }) => { const env = loadEnv(mode, process.cwd(), ''); return { base: env.VITE_BASE_PATH || '/', proxy: { '/api': { target: env.VITE_API_TARGET || 'http://localhost:5000' } } } }\n")
  put(dir, 'frontend/web/src/config/index.ts', "export const MOCK_ENABLED = import.meta.env.VITE_MOCK_ENABLED === 'true'\nexport const KEY = import.meta.env['VITE_BASIC_AUTH_KEY'] ?? ''\n")
  put(dir, '.gitignore', 'node_modules/\ndist/\n.env\n.env.*.local\n!/.env.example\n')
}

// ---- JSONC ----

test('JSONC：行注释、块注释、行内注释、尾随逗号都能解析；字符串里的 // 不当注释', () => {
  const text = `{
    // 行注释
    "Url": "http://localhost:5000", // 行内注释，值里有 //
    /* 块注释 */ "Path": "a/*b*/c",
    "List": ["http://x/y", "a//b",],
    "Trailing": 1,
  }`
  assert.deepEqual(parseJsonc(text), { Url: 'http://localhost:5000', Path: 'a/*b*/c', List: ['http://x/y', 'a//b'], Trailing: 1 })
  // 字符串里的转义引号后面跟 // 也不能让解析器提前退出字符串状态
  assert.equal(parseJsonc('{"a": "x\\\\" , "b": "//notcomment"}').b, '//notcomment')
  assert.equal(stripTrailingCommas('{"a":[1,2,],}'), '{"a":[1,2]}')
})

test('JSONC：去掉注释后仍不是合法 JSON 时报出文件名与原因', () => {
  assert.throws(() => parseJsonc('{"a": }', 'appsettings.json'), /appsettings\.json 不是合法的 JSON/)
})

// ---- 值的形态分类 ----

test('值的形态：占位串 / 空值 / 默认值 / 疑似真实密钥', () => {
  assert.equal(classifyValue('框架配置库连接字符串（Host=localhost;Port=5432;Username=xxx;Password=xxx;Database=xxx）'), 'placeholder')
  assert.equal(classifyValue('Redis连接地址（host:port,password=xxx）'), 'placeholder')
  assert.equal(classifyValue('JWT公钥（SM2）'), 'placeholder')
  assert.equal(classifyValue('API服务地址（如 http://localhost:5000）'), 'placeholder')
  // 模板里 CryptoOptions 的说明性占位串（含「密钥」/「pepper」/「随机串」）
  assert.equal(classifyValue('SM4数据加密密钥（至少16字符）', 'CryptoOptions:sm4_key'), 'placeholder')
  assert.equal(classifyValue('SM3查重哈希pepper（建议32字符以上随机串）', 'CryptoOptions:sm3_pepper'), 'placeholder')
  assert.equal(classifyValue(''), 'empty')
  assert.equal(classifyValue(null), 'empty')
  assert.equal(classifyValue([], 'Cors:AllowedOrigins'), 'empty')
  assert.equal(classifyValue({}), 'empty')
  assert.equal(classifyValue('admin.api'), 'default')
  assert.equal(classifyValue(5000), 'default')
  assert.equal(classifyValue(true), 'default')
  // 连接串里的真实口令
  assert.equal(classifyValue('Host=db;Username=u;Password=real_password;Database=d'), 'real')
  assert.equal(classifyValue('postgresql://user:secret@db:5432/x'), 'real')
  // 占位的 Password=xxx 也是占位写法（不要求覆盖，但清单里要注明它必须换成真实值）
  assert.equal(classifyValue('Host=db;Username=u;Password=xxx;Database=d'), 'placeholder')
  // 整个值就是尖括号占位 / change_me：模板里也有人这么写，同样算占位（要与 verify 认的占位一致）
  assert.equal(classifyValue('<CHANGE_ME>', 'RelayOptions:Token'), 'placeholder')
  assert.equal(classifyValue('<DB_PASSWORD>', 'POSTGRES_PASSWORD'), 'placeholder')
  assert.equal(classifyValue('change_me', 'AdminSecret'), 'placeholder')
  assert.equal(classifyValue('Host=db;Password=<DB_PASSWORD>', 'ConnectionString'), 'placeholder')
  // 只是开头带尖括号的不算
  assert.equal(classifyValue('<team>-admin', 'RedisExtension:KeyPrefix'), 'default')
  // 敏感键下的长 Base64 段算真实密钥
  assert.equal(classifyValue('MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'JwtOptions:private_key'), 'real')
  assert.equal(classifyValue('MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'SomeOptions:public_key'), 'default')
  // 同样的长串出现在非敏感键下不算（可能是普通标识）
  assert.equal(classifyValue('MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'Title'), 'default')
})

test('敏感键判定：口令 / 私钥 / 密钥 / 连接串算敏感；公钥与业务键不算', () => {
  for (const k of ['Storage:Ftp:Password', 'JwtOptions:private_key', 'CryptoOptions:sm4_key', 'CryptoOptions:sm3_pepper', 'ConnectionString', 'DefaultConnectionString', 'RedisExtension:Connection', 'EdgeBoxGateway:ApiKey', 'Signing:PrivateKey', 'AdminSecret']) {
    assert.equal(isSecretKey(k), true, k)
  }
  for (const k of ['JwtOptions:public_key', 'RedisExtension:KeyPrefix', 'SysConfig:ConfigKey', 'Role:RoleKey', 'Dict:DictKey', 'App:AppKey', 'Urls']) {
    assert.equal(isSecretKey(k), false, k)
  }
})

test('指纹：同值同指纹、异值异指纹，且不含原文', () => {
  assert.equal(fingerprint('abc'), fingerprint('abc'))
  assert.notEqual(fingerprint('abc'), fingerprint('abd'))
  assert.equal(fingerprint('p@ssw0rd!secret').includes('p@ssw0rd'), false)
  assert.equal(fingerprint(null), fingerprint(''))
  assert.match(fingerprint({ a: 1, b: [2] }), /^[0-9a-f]{8}$/)
})

test('摊平键：嵌套对象、数组下标、空容器都各占一行', () => {
  const rows = flattenKeys({ A: { B: 1, C: ['x', 'y'] }, D: [], E: {}, F: 's' })
  assert.deepEqual(rows.filter(r => !r.isContainer).map(r => [r.key, r.value]), [
    ['A:B', 1], ['A:C:0', 'x'], ['A:C:1', 'y'], ['F', 's'],
  ])
  assert.deepEqual(rows.filter(r => r.isContainer).map(r => r.key), ['A', 'A:C', 'D', 'E'])
})

test('环境变量名 ↔ 配置键：冒号与双下划线互换，大小写保持', () => {
  assert.equal(keyToEnvName('JwtOptions:private_key'), 'JwtOptions__private_key')
  assert.equal(keyToEnvName('Cors:AllowedOrigins:0'), 'Cors__AllowedOrigins__0')
  assert.equal(envNameToKey('Storage__Local__RootPath'), 'Storage:Local:RootPath')
  assert.equal(envNameToKey('ConnectionString'), 'ConnectionString')
})

// ---- .env 解析 ----

test('.env 解析：注释块、引号剥离、行内注释、转义，按 Compose env_file 的规则', () => {
  const text = `# 必填：数据库口令
# 敏感：是
DB_PASSWORD=<DB_PASSWORD>

# 可选：未设置时用 appsettings.json 的默认值
RedisExtension__DefaultDatabase=0
URL=http://x/y # 行内注释
KEEP_HASH=a#b
SQ='it\\'s raw $HOME'
DQ="tab\\there \\"q\\""
EMPTY=
BAD-NAME=1
NOEQ_LINE
`
  const e = parseEnvFile(text)
  assert.deepEqual(e.map(x => x.name), ['DB_PASSWORD', 'RedisExtension__DefaultDatabase', 'URL', 'KEEP_HASH', 'SQ', 'DQ', 'EMPTY'])
  // 注释块只取紧挨着的连续注释行：空行清掉上面的
  assert.deepEqual(e[0].commentLines, ['# 必填：数据库口令', '# 敏感：是'])
  assert.deepEqual(e[1].commentLines, ['# 可选：未设置时用 appsettings.json 的默认值'])
  assert.equal(e[2].value, 'http://x/y')
  assert.equal(e[3].value, 'a#b')
  assert.equal(e[4].value, "it's raw $HOME")
  assert.equal(e[5].value, 'tab\there "q"')
  assert.equal(e[6].value, '')
  assert.equal(e[6].commentLines.length, 0)
})

test('.env 解析：注释掉的赋值（#AdminSecret=<CHANGE_ME>，格式规范里可选键就这么写）是 disabled 条目，带自己的注释块；整份文件的注释各条目共享', () => {
  const text = `# ============================================================================
# 用途：复制为同目录的 .env 后填写真实值
# ============================================================================

# 用途：系统级管理密钥
# 必填 / 可选：可选（为空时管理接口全部拒绝）
#AdminSecret=<CHANGE_ME>

# 以下各项未在此单独列出，用 appsettings.json 的默认值：
# Urls 用默认值（http://*:5000）

# ============ 三、Compose 部署变量 ============

# 用途：PostgreSQL 容器的口令
# 必填 / 可选：必填
POSTGRES_PASSWORD=<DB_PASSWORD>
# 可选：宿主机映射端口
#ADMIN_API_PORT=5000
`
  const e = parseEnvFile(text)
  assert.deepEqual(e.map(x => [x.name, x.value, x.disabled === true]), [
    ['AdminSecret', '<CHANGE_ME>', true],
    ['POSTGRES_PASSWORD', '<DB_PASSWORD>', false],
    ['ADMIN_API_PORT', '5000', true],
  ])
  // 空行清掉上面的注释：AdminSecret 的注释块只有它自己那三行，文件头不算
  assert.deepEqual(e[0].commentLines, ['# 用途：系统级管理密钥', '# 必填 / 可选：可选（为空时管理接口全部拒绝）'])
  assert.deepEqual(e[1].commentLines, ['# 用途：PostgreSQL 容器的口令', '# 必填 / 可选：必填'])
  // 段末「用默认值」那几行下面隔着空行、不挨着任何变量，只在整份文件的注释里
  assert.equal(e[1].commentLines.some(l => l.includes('默认值')), false)
  assert.ok(e[1].allCommentLines.includes('# Urls 用默认值（http://*:5000）'))
  assert.equal(e[0].allCommentLines, e[1].allCommentLines)
})

// ---- 后端读取点 ----

test('后端读取点：索引器 / 节+索引器 / GetSection / GetValue / GetConnectionString / 环境变量，带行号', () => {
  const cs = `var a = Configuration["ConnectionString"]!;
var b = this.Configuration["Storage:Local:RootPath"];
var c = Configuration.GetSection("AppAuth");
var d = Configuration.GetValue<bool>("RateLimiting:Enabled");
var e = Configuration.GetConnectionString("Default");
var f = Environment.GetEnvironmentVariable("DEMO_EXTERNAL_TOKEN");
var g = builder.Configuration["ConnectionString"];
var h = _config.GetSection("Storage:Local")["BaseUrl"];
var i = dict["not_a_config"]; var j = args[0];`
  const reads = extractReads(cs)
  assert.deepEqual(reads.map(r => [r.line, r.key, r.kind]), [
    [1, 'ConnectionString', 'indexer'],
    [2, 'Storage:Local:RootPath', 'indexer'],
    [3, 'AppAuth', 'section'],
    [4, 'RateLimiting:Enabled', 'value'],
    [5, 'ConnectionStrings:Default', 'connectionstring'],
    [6, 'DEMO_EXTERNAL_TOKEN', 'env'],
    [7, 'ConnectionString', 'indexer'],
    [8, 'Storage:Local:BaseUrl', 'section-indexer'],
  ])
  // 普通字典、参数数组不是配置对象
  assert.equal(reads.some(r => r.key === 'not_a_config'), false)
  // GetSection("X") 单独出现时是节级读取；带 ["Y"] 时拼成 X:Y 且只记一条完整的（节级那条不再单列，避免同一个表达式报两条）
  assert.equal(extractReads('Configuration.GetSection("Storage:Local")["RootPath"]').length, 1)
})

test('后端读取点：传变量或拼接的键读不出来（正则的固有盲区，文档里要说明）', () => {
  assert.deepEqual(extractReads('Configuration[keyName]'), [])
  assert.deepEqual(extractReads('Configuration["A:" + name]'), [])
})

test('配置管道线索：默认宿主构建、显式加环境变量提供程序、清空默认提供程序；每处线索带行号', () => {
  const flags = text => { const { evidence, ...rest } = detectConfigPipeline(text); return rest }
  const none = { createDefaultBuilder: false, addEnvironmentVariables: false, sourcesCleared: false }
  assert.deepEqual(flags('Host.CreateDefaultBuilder(args)'), { ...none, createDefaultBuilder: true })
  assert.deepEqual(flags('WebApplication.CreateBuilder(args)'), { ...none, createDefaultBuilder: true })
  assert.deepEqual(flags('Host.CreateApplicationBuilder(args)'), { ...none, createDefaultBuilder: true })
  assert.deepEqual(flags('WebApplication.Create(args)'), { ...none, createDefaultBuilder: true })
  assert.deepEqual(flags('builder.Configuration.Sources.Clear(); builder.Configuration.AddJsonFile("x").AddEnvironmentVariables()'), { ...none, addEnvironmentVariables: true, sourcesCleared: true })
  // 精简 / 空构建器不在「自带默认管道」之列：线索是 false，但不等于「环境变量不生效」，要人去读代码
  assert.deepEqual(flags('var builder = WebApplication.CreateSlimBuilder(args);'), none)
  assert.deepEqual(flags('var builder = WebApplication.CreateEmptyBuilder(args);'), none)
  assert.deepEqual(detectConfigPipeline('var host = Host.CreateDefaultBuilder(args);\nhost.ConfigureAppConfiguration(b => { b.Sources.Clear(); b.AddEnvironmentVariables(); });').evidence, [
    { signal: 'createDefaultBuilder', line: 1 },
    { signal: 'sourcesCleared', line: 2 },
    { signal: 'addEnvironmentVariables', line: 2 },
  ])
})

test('入口调用：Program.cs 里调用的宿主构建器（类名.方法名）带行号；小写接收者的 Build() 不算', () => {
  const cs = `
var host = AdminHostBuilder.BuildAdminWebHost<Startup>(args);
await host.RunAsync();
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
`
  assert.deepEqual(extractEntryCalls(cs), [
    { call: 'AdminHostBuilder.BuildAdminWebHost', line: 2 },
    { call: 'WebApplication.CreateBuilder', line: 4 },
  ])
})

test('Options 绑定：Configure<TOptions>(GetSection)、GetSection().Bind、GetSection().Get<T> 都能抓到节；能看出类型时给出类型', () => {
  const cs = `
services.Configure<AppAuthOptions>(Configuration.GetSection("AppAuth"));
Configuration.GetSection("RelayTunnel").Bind(options);
var storage = config.GetSection("Storage").Get<StorageOptions>() ?? new StorageOptions();
var plain = config.GetSection("HelpPage").Get<HelpPageOptions>()!;
`
  const b = extractOptionBindings(cs)
  const pairs = b.map(x => [x.key, x.optionsType])
  assert.ok(pairs.some(([k, t]) => k === 'AppAuth' && t === 'AppAuthOptions'), JSON.stringify(pairs))
  // Bind 到已有实例：只知道节，不知道类型
  assert.ok(pairs.some(([k]) => k === 'RelayTunnel'), JSON.stringify(pairs))
  assert.ok(pairs.some(([k, t]) => k === 'Storage' && t === 'StorageOptions'), JSON.stringify(pairs))
  assert.ok(pairs.some(([k, t]) => k === 'HelpPage' && t === 'HelpPageOptions'), JSON.stringify(pairs))
  const relay = b.find(x => x.key === 'RelayTunnel')
  assert.deepEqual([relay.optionsType, relay.form, relay.callee], ['', 'Bind', ''])
  // Bind 到 lambda（Harness 的写法）：类型在 AddXxx 的参数上，记下被调用的方法名让人顺着定义去找 Options 类；同一处调用只留这一条
  const lambdaCalls = extractOptionBindings('services.AddRelayTunnel(o => Configuration.GetSection("RelayTunnel").Bind(o));')
  assert.equal(lambdaCalls.length, 1)
  const lambda = lambdaCalls[0]
  assert.deepEqual([lambda.key, lambda.optionsType, lambda.form, lambda.callee], ['RelayTunnel', '', 'Bind(lambda)', 'AddRelayTunnel'])
  const byType = extractOptionBindings('var o = (RelayOptions)config.GetSection("RelayTunnel").Get(typeof(RelayOptions))!;')[0]
  assert.deepEqual([byType.key, byType.optionsType, byType.form], ['RelayTunnel', 'RelayOptions', 'Get(typeof)'])
  // 节名是常量（Harness 的写法）：这里只知道类型与表达式，节名由 extractSectionConsts / scanProject 补
  const constSec = extractOptionBindings('services.Configure<StorageOptions>(config.GetSection(StorageOptions.SectionName));\nvar o = config.GetSection(StorageOptions.SectionName).Get<StorageOptions>() ?? new StorageOptions();')
  assert.deepEqual(constSec.map(b => [b.key, b.optionsType, b.form, b.sectionExpr]), [
    ['', 'StorageOptions', 'Configure<T>(常量节名)', 'StorageOptions.SectionName'],
    ['', 'StorageOptions', 'Get<T>(常量节名)', 'StorageOptions.SectionName'],
  ])
})

test('节名常量：class 里的 const string SectionName = "X" 归到所属类名上', () => {
  const cs = 'namespace N\n{\n    public class StorageOptions\n    {\n        public const string SectionName = "Storage";\n    }\n    public class Other\n    {\n        public const string SectionName = "Other";\n    }\n}\n'
  assert.deepEqual(extractSectionConsts(cs), [
    { type: 'StorageOptions', key: 'Storage', line: 5 },
    { type: 'Other', key: 'Other', line: 9 },
  ])
  assert.deepEqual(extractSectionConsts('class A { public const string Name = "x"; }'), [])
})

test('ProjectReference：csproj 里引用的工程目录（绝对路径），反斜杠路径也认；没有 csproj时为空', (t) => {
  const dir = tempDir(t, 'projref-')
  put(dir, 'Host/Host.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="..\\Tools\\Common\\Common.csproj" /><ProjectReference Include="../../Libs/Cache/Cache.csproj" /></ItemGroup></Project>')
  put(dir, 'NoCsproj/Program.cs', 'class Program {}')
  // 返回的是被引用工程的目录
  assert.deepEqual(readProjectReferences(path.join(dir, 'Host')).map(p => path.basename(p)).sort(), ['Cache', 'Common'])
  assert.deepEqual(readProjectReferences(path.join(dir, 'NoCsproj')), [])
  assert.deepEqual(readProjectReferences(path.join(dir, 'NoSuchDir')), [])
})

// ---- 前端 ----

test('前端用法：import.meta.env.X、loadEnv 的 env.VITE_X、process.env.VITE_X，带出处；解构读不出来', () => {
  const ts = `export const A = import.meta.env.VITE_MOCK_ENABLED === 'true'
export const B = import.meta.env['VITE_BASIC_AUTH_KEY'] ?? ''
const target = env.VITE_API_TARGET || 'http://localhost:5000'
const base = env['VITE_BASE_PATH'] || '/'
const x = process.env.VITE_XYZ
const { VITE_DESTRUCTURED } = import.meta.env
`
  const u = extractEnvUsages(ts, 'frontend/web/src/config/index.ts')
  assert.deepEqual(u.map(x => [x.name, x.line, x.via]), [
    ['VITE_MOCK_ENABLED', 1, 'import.meta.env'],
    ['VITE_BASIC_AUTH_KEY', 2, 'import.meta.env'],
    ['VITE_API_TARGET', 3, 'loadEnv'],
    ['VITE_BASE_PATH', 4, 'loadEnv'],
    ['VITE_XYZ', 5, 'process.env'],
  ])
  assert.equal(u[0].file, 'frontend/web/src/config/index.ts')
})

test('宿主识别：带 appsettings.json 的工程算宿主，.Tests / .Database 不算', () => {
  const files = [
    'backend/Demo.Admin/Admin/Demo.Admin.APIService/appsettings.json',
    'backend/Demo.Admin/Admin/Demo.Admin.APIService/appsettings.Development.json',
    'backend/Demo.Admin/Admin/Demo.Admin.Tests/appsettings.json',
    'backend/Demo.Admin/Admin/Demo.Admin.Database/appsettings.json',
    'backend/Demo.Service/Demo.Service.API/appsettings.json',
  ]
  assert.deepEqual(findHosts(files).map(h => h.dir), [
    'backend/Demo.Admin/Admin/Demo.Admin.APIService',
    'backend/Demo.Service/Demo.Service.API',
  ])
})

test('前端工程识别：带 vite.config 的目录，node_modules 里的不算', () => {
  assert.deepEqual(findFrontends([
    'frontend/web/vite.config.ts', 'frontend/minigram/vite.config.js',
    'frontend/web/node_modules/pkg/vite.config.ts', 'backend/x.ts',
  ]), ['frontend/minigram', 'frontend/web'])
})

test('compose 线索：env_file、插值变量、服务名、ASPNETCORE_ENVIRONMENT 与 TZ', () => {
  const yml = `services:
  admin-api:
    build: ..
    environment:
      TZ: Asia/Shanghai
      ConnectionString: Host=postgres;Password=\${DB_PASSWORD:?请设置}
      JwtOptions__private_key: \${JWT_PRIVATE_KEY}
  postgres:
    image: pgvector/pgvector:pg17
    environment:
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?x}
  redis:
    image: redis:7-alpine
`
  const c = scanCompose(yml)
  assert.equal(c.envFile, false)
  assert.deepEqual(c.variables, ['DB_PASSWORD', 'JWT_PRIVATE_KEY', 'POSTGRES_PASSWORD'])
  assert.deepEqual(c.services, ['admin-api', 'postgres', 'redis'])
  assert.equal(c.tz, true)
  assert.equal(c.aspNetCoreEnvironment, false)
  // environment 段里整值就是 ${VAR} 的映射记下来（值里还拼了别的字串的不算）；diff 用它把 compose 变量名对回应用键名
  assert.deepEqual(c.envMappings, [
    { envName: 'JwtOptions__private_key', variable: 'JWT_PRIVATE_KEY' },
    { envName: 'POSTGRES_PASSWORD', variable: 'POSTGRES_PASSWORD' },
  ])
  assert.equal(scanCompose('services:\n  x:\n    env_file: .env\n').envFile, true)
  // environment 的列表式（- KEY=${VAR}）与带引号的键也认
  const c2 = scanCompose('services:\n  admin-api:\n    environment:\n      "JwtOptions__public_key": "${JWT_PUBLIC_KEY}"\n      - JwtOptions__private_key=${JWT_PRIVATE_KEY:?x}\n')
  assert.deepEqual(c2.envMappings, [
    { envName: 'JwtOptions__public_key', variable: 'JWT_PUBLIC_KEY' },
    { envName: 'JwtOptions__private_key', variable: 'JWT_PRIVATE_KEY' },
  ])
})

test('忽略规则：.gitignore 里是否盖住 .env / .env.example / 开发与生产配置；取反规则不算已忽略', (t) => {
  const dir = tempDir(t, 'scan-ignore-')
  put(dir, '.gitignore', 'node_modules/\n.env\n*.local\nappsettings.Development.json\n**/appsettings.Production.json\n')
  const r = scanIgnoreRules(['.gitignore'], dir)
  assert.deepEqual(r.patterns, { env: true, envExample: false, appsettingsDevelopment: true, appsettingsProduction: true })
  // ! 开头的取反规则不算「已忽略」
  put(dir, '.gitignore', '!.env\n.env.example\n')
  const r2 = scanIgnoreRules(['.gitignore'], dir)
  assert.equal(r2.patterns.env, false)
  assert.equal(r2.patterns.envExample, true)
})

test('忽略规则：glob（.env* / *.env / .env.*）、! 取反、deploy/ 目录规则与根锚定 / 都认；目标看部署目录下的 .env', (t) => {
  const dir = tempDir(t, 'scan-ignore-glob-')
  const files = ['.gitignore', 'deploy/docker-compose.yml']
  put(dir, '.gitignore', '.env*\n!.env.example\n')
  let r = scanIgnoreRules(files, dir)
  assert.equal(r.patterns.env, true) // deploy/.env 被 .env* 盖住
  assert.equal(r.patterns.envExample, false) // !.env.example 把示例放出来
  put(dir, '.gitignore', '.env*\n')
  assert.equal(scanIgnoreRules(files, dir).patterns.envExample, true) // 没取反，示例也被盖住
  put(dir, '.gitignore', '*.env\n')
  assert.equal(scanIgnoreRules(files, dir).patterns.env, true)
  put(dir, '.gitignore', 'deploy/\n')
  assert.equal(scanIgnoreRules(files, dir).patterns.env, true)
  // 根锚定：只能盖住根目录的 .env，deploy/.env 没盖住
  put(dir, '.gitignore', '/.env\n')
  assert.equal(scanIgnoreRules(files, dir).patterns.env, false)
  assert.equal(scanIgnoreRules(['.gitignore'], dir).patterns.env, true)
  put(dir, '.gitignore', '.env.*\n')
  r = scanIgnoreRules(files, dir)
  assert.equal(r.patterns.env, false) // .env.* 不匹配 .env
  assert.equal(r.patterns.envExample, true)
  // 注释行不算规则
  put(dir, '.gitignore', '# .env 不入库\n')
  assert.equal(scanIgnoreRules(files, dir).patterns.env, false)
})

test('部署资产：compose、Dockerfile、.env.example、.env、CI 文件、deploy 目录', () => {
  const d = scanDeployAssets([
    'backend/X/deploy/docker-compose.yml', 'docker-compose.yaml', 'compose.yml',
    'backend/X/deploy/admin-api.Dockerfile', 'Dockerfile',
    'deploy/.env.example', 'deploy/.env', 'deploy/infra/.env.example',
    'Jenkinsfile', '.gitlab-ci.yml', 'deploy/README.md',
  ])
  assert.deepEqual(d.compose, ['backend/X/deploy/docker-compose.yml', 'compose.yml', 'docker-compose.yaml'])
  assert.deepEqual(d.dockerfiles, ['Dockerfile', 'backend/X/deploy/admin-api.Dockerfile'])
  assert.deepEqual(d.envExamples, ['deploy/.env.example', 'deploy/infra/.env.example'])
  assert.deepEqual(d.envFiles, ['deploy/.env'])
  assert.deepEqual(d.ci, ['.gitlab-ci.yml', 'Jenkinsfile'])
  assert.deepEqual(d.deployDirs, ['backend/X/deploy', 'deploy'])
})

// ---- 宿主配置读取 ----

test('宿主配置读取：每个 appsettings*.json 摊平成键，值只留形态与指纹；开发配置不给指纹', (t) => {
  const dir = tempDir(t, 'scan-host-')
  put(dir, 'appsettings.json', '{ "A": "占位串", "B": "admin.api", "C": "" }')
  put(dir, 'appsettings.Development.json', '{ "A": "real_secret_value_for_test_only" }')
  put(dir, 'appsettings.Production.json', '{ "A": "Host=db;Password=real_password_for_test" }')
  put(dir, 'appsettings.Broken.json', '{ "A": }')
  put(dir, 'appsettings.json.bak', '{ ignore: true }')
  const s = readHostSettings(dir)
  assert.deepEqual(s.map(x => x.file), ['appsettings.Broken.json', 'appsettings.Development.json', 'appsettings.Production.json', 'appsettings.json'])
  assert.match(s[0].error, /不是合法的 JSON/)
  const byFile = Object.fromEntries(s.map(x => [x.file, x]))
  assert.equal(byFile['appsettings.json'].keys.find(k => k.key === 'A').kind, 'placeholder')
  assert.equal(byFile['appsettings.Production.json'].keys.find(k => k.key === 'A').kind, 'real')
  assert.match(byFile['appsettings.json'].keys.find(k => k.key === 'A').fp, /^[0-9a-f]{8}$/)
  assert.equal(byFile['appsettings.Development.json'].keys.find(k => k.key === 'A').fp, undefined)
  assert.equal(JSON.stringify(s).includes('real_secret_value_for_test_only'), false)
  assert.equal(JSON.stringify(s).includes('real_password_for_test'), false)
})

// ---- 覆盖率与校验 ----

// 一份通过校验的 .env.example（配合 makeProject 的扫描结果）。
// 注意每条上方都有注释、注明必填 / 可选；敏感值全是 <…> 占位；没有 VITE_*。
const GOOD_ENV = `# 用途：业务库连接串；必填；敏感；对应 appsettings：ConnectionString
ConnectionString=Host=<DB_HOST>;Port=5432;Username=<DB_USER>;Password=<DB_PASSWORD>;Database=<DB_NAME>

# 用途：框架库连接串；必填；敏感；对应 appsettings：DefaultConnectionString
DefaultConnectionString=Host=<DB_HOST>;Port=5432;Username=<DB_USER>;Password=<DB_PASSWORD>;Database=<DB_NAME>

# 用途：Redis 地址；必填；敏感；对应 appsettings：RedisExtension:Connection
RedisExtension__Connection=<REDIS_HOST>:6379,password=<REDIS_PASSWORD>

# 用途：Swagger 基地址；必填；对应 appsettings：HelpPage:Url
HelpPage__Url=https://<PUBLIC_DOMAIN>

# 用途：JWT 私钥（SM2，Base64）；必填；敏感；必须沿用旧值（换值后已发令牌全部失效；Admin 与各 Service 须同一对）
JwtOptions__private_key=<JWT_PRIVATE_KEY>

# 用途：JWT 公钥（SM2，Base64）；必填；不敏感（可公开）；必须沿用旧值（须与私钥配对）
JwtOptions__public_key=<JWT_PUBLIC_KEY>

# 用途：SM4 数据加密密钥；必填；敏感；必须沿用旧值（换值后手机号密文与微信渠道凭据解不开）
CryptoOptions__sm4_key=<SM4_KEY>

# 用途：SM3 查重哈希 pepper；必填；敏感；必须沿用旧值（换值需全量重哈希 phone_hash）
CryptoOptions__sm3_pepper=<SM3_PEPPER>

# 用途：本地上传根目录；可选（模板值是开发机路径，服务器上须覆盖为空或实际路径，否则启动崩溃）
Storage__Local__RootPath=

# 用途：代码读取的进程环境变量；可选；本服务未接外部令牌时留空
DEMO_EXTERNAL_TOKEN=

# 用途：App 认证总开关；可选；AppAuth 节未单独列出的子项（access_ttl_minutes、refresh_ttl_days、WeChatApiBase）用默认值
AppAuth__Enabled=true

# 以下各项未在 .env 里单独列出，均用 appsettings.json 的默认值——每行都写明「用默认值」，verify 的覆盖率才认得出
# DisplayTimeZoneStrict 用默认值（true）；DisplayTimeZone 用默认值（Asia/Shanghai）
# JwtOptions:type 用默认值（SM2，代码不读）
# AdminSecret 用默认值（空串 = 管理密钥接口全部拒绝；要用管理接口时须设置）
# Storage:Provider 用默认值（local）；Storage:Local:BaseUrl 用默认值（空 = 同源 /uploads/）
# Cors:AllowedOrigins 用默认值（空数组 = 不放行任何来源；前后端不同源时须设置）
# KnownProxies、KnownIPNetworks 用默认值（空 = 只信任回环地址；网关与应用不同机时须设置）
# RedisExtension:KeyPrefix 用默认值（admin.api）；RedisExtension:DefaultDatabase 用默认值（0）
# HelpPage:CompanyName、HelpPage:ConfigFiles、HelpPage:Description、HelpPage:Title、HelpPage:Versions:admin 用默认值
# RelayTunnel:HeartbeatMs、RelayTunnel:MaxBodyBytes、RelayTunnel:PersonalTokenLifetimeDays、RelayTunnel:HeaderTimeoutMs 用默认值
# Urls、RateLimiting:Times 用默认值
# 用途：限流每分钟上限；可选
RateLimiting__Times=5000
`

test('覆盖率：占位 / 空的模板键、代码直接读的键、读的进程环境变量都要有对应项，或注释里写明用默认值', (t) => {
  const dir = tempDir(t, 'scan-cov-')
  makeProject(dir)
  const scan = scanProject(dir)
  const entries = parseEnvFile(GOOD_ENV)
  // GOOD_ENV 把该覆盖的都覆盖了 → 无漏项（失败时把漏项与原因一起打出来）
  assert.deepEqual(coverageErrors(scan, entries), [], JSON.stringify(coverageErrors(scan, entries), null, 1))

  // ① 模板里是占位串 / 空值的叶子键：删掉变量就报漏。同一个键既被代码直接读取、模板里又是占位串时，
  //    先登记的原因在前（这里入库配置先扫到）；原因文案随扫描顺序，断言只认键与 reason
  const noSm3 = entries.filter(e => e.name !== 'CryptoOptions__sm3_pepper')
  const sm3 = coverageErrors(scan, noSm3)
  assert.equal(sm3.length, 1)
  assert.equal(sm3[0].key, 'CryptoOptions:sm3_pepper')
  assert.equal(sm3[0].reason, 'missing')
  assert.match(sm3[0].why, /占位串|代码直接读取/)

  // ② 代码直接读取的键：Storage:Local:RootPath 由索引器读、DisplayTimeZoneStrict 由 GetValue 读（后者已注明用默认值）
  const noRoot = entries.filter(e => e.name !== 'Storage__Local__RootPath')
  assert.ok(coverageErrors(scan, noRoot).some(m => m.key === 'Storage:Local:RootPath' && /代码直接读取/.test(m.why)))

  // ③ 代码读取的进程环境变量：模板里没有，也必须在清单里
  const noEnv = entries.filter(e => e.name !== 'DEMO_EXTERNAL_TOKEN')
  assert.ok(coverageErrors(scan, noEnv).some(m => m.key === 'DEMO_EXTERNAL_TOKEN' && /进程环境变量/.test(m.why)))

  // 节级读取（GetSection("AppAuth") / Configure<T>(GetSection)）与 GetConnectionString（模板没有这个节）不单独算漏项
  const leaks = coverageErrors(scan, entries).map(m => m.key)
  assert.equal(leaks.some(k => k === 'AppAuth' || k === 'RelayTunnel' || k === 'Storage:Local' || k.startsWith('ConnectionStrings:')), false)

  // 模板里有正常默认值的键不要求覆盖：KeyPrefix、Times、Urls、Title 这些不在漏项里
  assert.equal(leaks.some(k => /KeyPrefix|Urls|Title|HeartbeatMs/.test(k)), false)

  // 开发配置不入库：它里面的 RedisExtension:Connection 是真实值，不改变「入库模板里它是占位串」的判定，也不产生 real-secret 告警
  const devOnly = scanProject(dir)
  assert.equal(devOnly.hosts[0].settings.find(s => s.file === 'appsettings.Development.json').keys.find(k => k.key === 'RedisExtension:Connection').kind, 'real')
  assert.equal(verifyEnvExample(devOnly, entries).some(e => e.rule === 'real-secret-in-repo'), false)

  // 「默认值」说明可代替变量：DisplayTimeZoneStrict 被 GetValue 读到，注释里写明用默认值后不算漏
  assert.equal(coverageErrors(scan, entries).some(m => m.key === 'DisplayTimeZoneStrict'), false)
})

test('默认值说明的认法：注释行里的键标识符；一行可列多个键', () => {
  const n = notedDefaultKeys([{ commentLines: [
    '# Cors__AllowedOrigins__0、JwtOptions:public_key 未设置时用 appsettings.json 的默认值',
    '# AdminSecret 默认是空的（这行没有那三个字，不算已说明）',
    '# KnownProxies 用 appsettings.json 的默认值；KnownIPNetworks 用默认值',
    '# Storage:Provider 这一行按整行认（含那三个字就算，不区分前后）——默认值',
  ] }])
  assert.deepEqual([...n].sort(), ['cors:allowedorigins:0', 'jwtoptions:public_key', 'knownipnetworks', 'knownproxies', 'storage:provider'])
})

test('默认值说明：一行注释里出现「默认值」，行内所有像配置键的词都算；普通英文单词不算', () => {
  const n = notedDefaultKeys([{ commentLines: [
    '# 以下各项用 appsettings.json 的默认值：Urls、RateLimiting:Times',
    '# 这一行没有那三个字：AdminSecret 是空的',
    '# KnownProxies、KnownIPNetworks 用默认值（空 = 只信任回环地址）',
  ] }])
  assert.deepEqual([...n].sort(), ['knownipnetworks', 'knownproxies', 'ratelimiting:times', 'urls'])
})

test('默认值说明：段末「用默认值」几行不挨着任何变量时，从整份文件的注释里认（没有 allCommentLines 的条目退回只看自己的注释块）', () => {
  const entries = parseEnvFile(`# 用途：口令
# 必填 / 可选：必填
POSTGRES_PASSWORD=<DB_PASSWORD>

# 以下各项未在此单独列出，用 appsettings.json 的默认值：
# Storage__Provider、Storage__Local__BaseUrl 用默认值（local / 空）

# 用途：宿主机端口
# 必填 / 可选：可选
ADMIN_API_PORT=5000
`)
  assert.deepEqual([...notedDefaultKeys(entries)].sort(), ['storage:local:baseurl', 'storage:provider'])
  assert.deepEqual([...notedDefaultKeys([{ commentLines: ['# AdminSecret 用默认值（空）'] }])], ['adminsecret'])
})

test('旧配置是 .env 时：注释掉的赋值不算旧服务器有这个键', (t) => {
  const dir = tempDir(t, 'old-env-')
  put(dir, 'old.env', '# JwtOptions__public_key=COMMENTED_OUT_KEY\nJwtOptions__private_key=OLDPRIVKEY0123456789\n')
  const old = readOldConfig(path.join(dir, 'old.env'))
  assert.deepEqual(old.format, 'env')
  assert.deepEqual(old.entries.map(e => [e.key, e.hasValue]), [['JwtOptions:private_key', true]])
})

test('校验 .env.example：通过时无问题；逐条规则各自能报出来', (t) => {
  const dir = tempDir(t, 'scan-verify-')
  makeProject(dir)
  const scan = scanProject(dir)
  // 失败时把问题清单整个打出来（规则 + 键 + 行号），不然 deepEqual 只说「不相等」
  const good = verifyEnvExample(scan, parseEnvFile(GOOD_ENV))
  assert.deepEqual(good, [], good.map(e => `${e.name}:${e.rule}${e.why ? `（${e.why}）` : ''}`).join(' | '))

  const bad = `VITE_API_TARGET=http://x
# 必填
JwtOptions__private_key=MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7
# 必填
Storage__Ftp__Password=plain_secret_here
NoComment=1
# 这一行只写了用途，没有说明要不要填
SomeKey=1
# 必填
DupKey=1
# 必填
DupKey=2
`
  const errors = verifyEnvExample(scan, parseEnvFile(bad), 'deploy/.env.example')
  const rules = errors.map(e => `${e.name}:${e.rule}`)
  assert.ok(rules.includes('VITE_API_TARGET:vite-in-backend'), rules.join(' | '))
  assert.ok(rules.includes('JwtOptions__private_key:possible-secret'), rules.join(' | '))
  assert.ok(rules.includes('Storage__Ftp__Password:possible-secret'), rules.join(' | '))
  assert.ok(rules.includes('NoComment:no-comment'), rules.join(' | '))
  assert.ok(rules.includes('SomeKey:no-required-mark'), rules.join(' | '))
  assert.ok(rules.includes('DupKey:duplicate'), rules.join(' | '))
  // 覆盖率里的漏项也在同一份清单里（这份 bad 把必填项几乎都删了）
  assert.ok(errors.some(e => e.rule === 'coverage-missing' && e.name === 'CryptoOptions:sm3_pepper'), rules.join(' | '))
  assert.ok(errors.some(e => e.rule === 'coverage-missing' && e.name === 'DEMO_EXTERNAL_TOKEN'), rules.join(' | '))
  // 入库配置里的真实密钥：把 appsettings.json（按文件名排序不是第 0 个）里的 AdminSecret 标成 real
  const leaky = JSON.parse(JSON.stringify(scan))
  const committed = leaky.hosts[0].settings.find(s => s.file === 'appsettings.json')
  committed.keys.find(k => k.key === 'AdminSecret').kind = 'real'
  assert.ok(verifyEnvExample(leaky, parseEnvFile(GOOD_ENV)).some(e => e.rule === 'real-secret-in-repo' && e.name === 'AdminSecret'))

  // Redis 连接串不带凭据（redis:6379）不是密钥；带口令的两种写法照样报
  const one = value => parseEnvFile(`# 必填 / 可选：必填\nRedisExtension__Connection=${value}\n`)
  assert.equal(verifyEnvExample(scan, one('redis:6379')).some(e => e.rule === 'possible-secret'), false)
  for (const v of ['redis:6379,password=real_redis_pass', 'redis://:real_redis_pass@redis:6379']) {
    assert.ok(verifyEnvExample(scan, one(v)).some(e => e.name === 'RedisExtension__Connection' && e.rule === 'possible-secret'), v)
  }
  // 可选键按格式规范写成注释掉的赋值：覆盖率按已列出算（AdminSecret 在模板里是空值，属于必须有着落的键）
  const commented = parseEnvFile('# 用途：系统级管理密钥\n# 必填 / 可选：可选（为空时管理接口全部拒绝）\n#AdminSecret=<CHANGE_ME>\n')
  assert.equal(coverageErrors(scan, commented).some(m => m.key === 'AdminSecret'), false)
  assert.equal(verifyEnvExample(scan, commented).some(e => e.name === 'AdminSecret'), false)
})

test('校验 .env.example：必填键写成注释掉的赋值报 required-commented-out；可选键注释掉仍放行', (t) => {
  const dir = tempDir(t, 'scan-verify-commented-')
  makeProject(dir)
  const scan = scanProject(dir)
  const commentedRequired = parseEnvFile('# 用途：业务库连接串\n# 必填 / 可选：必填\n#ConnectionString=Host=<DB_HOST>;Password=<DB_PASSWORD>\n')
  assert.ok(verifyEnvExample(scan, commentedRequired).some(e => e.name === 'ConnectionString' && e.rule === 'required-commented-out'))
  // 注释标了「可选」但模板里是占位串：部署时必须给真实值，注释掉照样报
  const byTemplate = parseEnvFile('# 用途：sm4 密钥\n# 必填 / 可选：可选\n#CryptoOptions__sm4_key=<SM4_KEY>\n')
  assert.ok(verifyEnvExample(scan, byTemplate).some(e => e.name === 'CryptoOptions__sm4_key' && e.rule === 'required-commented-out'))
  // 简单写法（只写「# 必填」）与「必填 / 可选：必填（…时必填）」都认得
  const simple = parseEnvFile('# 必填\n#JwtOptions__private_key=<JWT_PRIVATE_KEY>\n')
  assert.ok(verifyEnvExample(scan, simple).some(e => e.name === 'JwtOptions__private_key' && e.rule === 'required-commented-out'))
  const parenthetical = parseEnvFile('# 必填 / 可选：可选（现场要用管理接口时必填）\n#AdminSecret=<CHANGE_ME>\n')
  assert.equal(verifyEnvExample(scan, parenthetical).some(e => e.name === 'AdminSecret' && e.rule === 'required-commented-out'), false)
})

// ---- 旧配置对比 ----

const OLD_APPSETTINGS = `{
  // 旧服务器上的真实配置
  "ConnectionString": "Host=old-db;Username=old;Password=old_password_for_test;Database=demo",
  "RedisExtension": { "Connection": "old-redis:6379,password=old", "KeyPrefix": "admin.api" },
  "JwtOptions": { "public_key": "OLDPUBKEY0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", "private_key": "OLDPRIVKEY0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", "type": "SM2" },
  "CryptoOptions": { "sm4_key": "old_sm4_key_value_for_test", "sm3_pepper": "old_sm3_pepper_value_for_test" },
  "LegacyRemoved": "1",
  "Storage": { "Local": { "RootPath": "/data/uploads" } }
}`

test('旧配置对比：JSONC 与 .env 两种旧格式都能读，值不回显', (t) => {
  const dir = tempDir(t, 'scan-old-')
  put(dir, 'old.json', OLD_APPSETTINGS)
  put(dir, 'old.env', 'ConnectionString=Host=old-db;Password=old_password_for_test\nLegacyRemoved=1\n')
  const j = readOldConfig(path.join(dir, 'old.json'))
  assert.equal(j.format, 'json')
  assert.equal(j.entries.find(e => e.key === 'CryptoOptions:sm4_key').kind, 'default')
  assert.equal(j.entries.find(e => e.key === 'ConnectionString').kind, 'real')
  assert.equal(JSON.stringify(j).includes('old_password_for_test'), false)
  assert.equal(JSON.stringify(j).includes('old_sm4_key_value_for_test'), false)
  const e = readOldConfig(path.join(dir, 'old.env'))
  assert.equal(e.format, 'env')
  // 同一个值在 JSON 与 .env 两种格式下指纹相同，diff 时才能判断「两边是否同值」
  put(dir, 'old-same.json', '{ "ConnectionString": "Host=old-db;Password=old_password_for_test" }')
  put(dir, 'old-same.env', 'ConnectionString=Host=old-db;Password=old_password_for_test\n')
  assert.equal(readOldConfig(path.join(dir, 'old-same.env')).entries[0].fp, readOldConfig(path.join(dir, 'old-same.json')).entries[0].fp)
  assert.equal(JSON.stringify(e).includes('old_password_for_test'), false)
})

test('旧配置对比：必须沿用 / 建议沿用 / 按需 / 确认废弃 / 新增，各给一条建议；缺必须沿用的键单独标出', (t) => {
  const dir = tempDir(t, 'scan-diff-')
  put(dir, 'old.json', OLD_APPSETTINGS)
  const old = readOldConfig(path.join(dir, 'old.json'))
  const env = parseEnvFile(GOOD_ENV)
  const rows = diffConfig(old, env)
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]))
  assert.equal(byKey['CryptoOptions:sm4_key'].advice, 'keep')
  assert.equal(byKey['CryptoOptions:sm3_pepper'].advice, 'keep')
  assert.equal(byKey['JwtOptions:private_key'].advice, 'keep')
  assert.equal(byKey['JwtOptions:public_key'].advice, 'keep')
  assert.equal(byKey['ConnectionString'].advice, 'carry')
  assert.equal(byKey['RedisExtension:Connection'].advice, 'carry')
  assert.equal(byKey['Storage:Local:RootPath'].advice, 'carry')
  assert.equal(byKey['RedisExtension:KeyPrefix'].advice, 'review')
  assert.equal(byKey['LegacyRemoved'].advice, 'drop')
  assert.equal(byKey['LegacyRemoved'].status, 'removed')
  // 新清单有、旧配置没有的键
  assert.equal(byKey['HelpPage:Url'].status, 'new')
  // 必须沿用的键都在清单里 → 没有标 missingKeep
  assert.equal(rows.some(r => r.missingKeep), false)
  // 把 sm4_key 从清单里删掉 → 标出来（这是会让存量密文解不开的漏项）
  const fewer = env.filter(x => x.name !== 'CryptoOptions__sm4_key')
  const m = diffConfig(old, fewer).filter(r => r.missingKeep).map(r => r.key)
  assert.deepEqual(m, ['CryptoOptions:sm4_key'])
})

test('旧配置对比：必须沿用的键缺失时 advice 仍是 keep（不是 drop）；只写成注释掉的赋值同样标 missingKeep', (t) => {
  const dir = tempDir(t, 'scan-diff-keep-')
  put(dir, 'old.json', OLD_APPSETTINGS)
  const old = readOldConfig(path.join(dir, 'old.json'))
  const missing = diffConfig(old, parseEnvFile('# 必填\nHelpPage__Url=https://x\n'))
  const sm4 = missing.find(r => r.key === 'CryptoOptions:sm4_key')
  assert.deepEqual([sm4.status, sm4.advice, sm4.missingKeep], ['removed', 'keep', true])
  assert.equal(missing.some(r => r.advice === 'drop' && KEEP_KEYS_RE.test(r.key)), false)
  // 只写在注释里：状态是 present 但带 commentedOut，missingKeep 照样为 true（运维复制成 .env 后它没生效）
  const commented = diffConfig(old, parseEnvFile('# 用途：sm4\n# 必填 / 可选：必填\n#CryptoOptions__sm4_key=<SM4_KEY>\n# 必填\nCryptoOptions__sm3_pepper=<SM3_PEPPER>\n'))
  const row = commented.find(r => r.key === 'CryptoOptions:sm4_key')
  assert.deepEqual([row.status, row.advice, row.missingKeep, row.commentedOut], ['present', 'keep', true, true])
  // 活动行：正常 present / keep，没有 commentedOut
  const active = diffConfig(old, parseEnvFile('# 必填\nCryptoOptions__sm4_key=<SM4_KEY>\nCryptoOptions__sm3_pepper=<SM3_PEPPER>\n')).find(r => r.key === 'CryptoOptions:sm4_key')
  assert.deepEqual([active.missingKeep, active.commentedOut], [false, undefined])
})

test('必须沿用与建议沿用的键清单', () => {
  for (const k of ['CryptoOptions:sm4_key', 'CryptoOptions:sm3_pepper', 'JwtOptions:public_key', 'JwtOptions:private_key']) assert.equal(KEEP_KEYS_RE.test(k), true, k)
  assert.equal(KEEP_KEYS_RE.test('JwtOptions:type'), false)
  for (const k of ['ConnectionString', 'DefaultConnectionString', 'RedisExtension:Connection', 'AdminSecret', 'Storage:Local:RootPath', 'Storage:Ftp:Password', 'Storage:EnterpriseRoot', 'EdgeBoxArtifact:Signing:PrivateKey']) assert.equal(CARRY_SENSITIVE_RE.test(k), true, k)
  for (const k of ['RedisExtension:KeyPrefix', 'Urls', 'HelpPage:Title']) assert.equal(CARRY_SENSITIVE_RE.test(k), false, k)
})

test('旧配置是 compose 风格的 .env：按 compose 的「应用键: ${VAR}」映射把变量名与应用键名对上，必须沿用的漏项拦得住', (t) => {
  const dir = tempDir(t, 'scan-diff-alias-')
  put(dir, 'old.env', 'POSTGRES_PASSWORD=old_pg_password\nJWT_PUBLIC_KEY=OLDPUBKEY0123456789\nJWT_PRIVATE_KEY=OLDPRIVKEY0123456789\n')
  const old = readOldConfig(path.join(dir, 'old.env'))
  const scan = { deploy: { compose: [scanCompose('services:\n  admin-api:\n    environment:\n      JwtOptions__public_key: ${JWT_PUBLIC_KEY:?x}\n      JwtOptions__private_key: ${JWT_PRIVATE_KEY:?x}\n')] } }
  const aliases = composeAliasMap(scan)
  assert.deepEqual(aliases, { jwt_public_key: 'JwtOptions:public_key', jwt_private_key: 'JwtOptions:private_key' })
  // 新清单里应用键名与 compose 变量名各有一行（插值 + environment 映射风格的项目就是这样）：两行都算「有」，不报成一删一增
  const env = parseEnvFile('# 必填\nJwtOptions__public_key=<JWT_PUBLIC_KEY>\n# 必填\nJwtOptions__private_key=<JWT_PRIVATE_KEY>\n# 必填\nJWT_PUBLIC_KEY=<JWT_PUBLIC_KEY>\n# 必填\nJWT_PRIVATE_KEY=<JWT_PRIVATE_KEY>\n# 必填\nPOSTGRES_PASSWORD=<DB_PASSWORD>\n')
  const rows = diffConfig(old, env, aliases)
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]))
  assert.deepEqual([byKey['JWT_PRIVATE_KEY'].status, byKey['JWT_PRIVATE_KEY'].advice, byKey['JWT_PRIVATE_KEY'].aliasOf], ['present', 'keep', 'JwtOptions:private_key'])
  assert.equal(byKey['JWT_PUBLIC_KEY'].advice, 'keep')
  assert.equal(byKey['POSTGRES_PASSWORD'].advice, 'review')
  assert.equal(rows.some(r => r.status === 'new'), false, JSON.stringify(rows))
  // 新清单把两个名字都丢了 → 必须沿用的漏项照样拦下来
  const dropped = parseEnvFile('# 必填\nHelpPage__Url=https://x\n')
  assert.deepEqual(diffConfig(old, dropped, aliases).filter(r => r.missingKeep).map(r => r.key), ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY'])
  // 没有映射时脚本不知道它们是同一对：只能按普通键报成「确认是否废弃」，所以 compose 的映射要带上
  const naive = diffConfig(old, dropped, {})
  assert.equal(naive.some(r => r.missingKeep), false)
  assert.equal(naive.find(r => r.key === 'JWT_PRIVATE_KEY').advice, 'drop')
  // 反过来：旧配置是 appsettings（键是 .NET 名），新清单是 compose 风格（变量名）——清单里的 JWT_* 按应用键判，不算新键
  const oldJson = { format: 'json', entries: [
    { key: 'JwtOptions:private_key', kind: 'real', fp: 'x', hasValue: true },
    { key: 'JwtOptions:public_key', kind: 'default', fp: 'y', hasValue: true },
  ] }
  const composeStyle = parseEnvFile('# 必填\nJWT_PUBLIC_KEY=<JWT_PUBLIC_KEY>\n# 必填\nJWT_PRIVATE_KEY=<JWT_PRIVATE_KEY>\n# 必填\nHelpPage__Url=https://x\n')
  const back = Object.fromEntries(diffConfig(oldJson, composeStyle, aliases).map(r => [r.key, r]))
  assert.deepEqual([back['JWT_PRIVATE_KEY'].status, back['JWT_PRIVATE_KEY'].advice, back['JWT_PRIVATE_KEY'].aliasOf], ['present', 'keep', 'JwtOptions:private_key'])
  assert.equal(back['HelpPage:Url'].status, 'new')
  // 变量名与键名相同的映射（postgres 容器自己的口令）不算别名
  const self = composeAliasMap({ deploy: { compose: [scanCompose('services:\n  postgres:\n    environment:\n      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?x}\n  admin-api:\n    environment:\n      JwtOptions__type: ${JWT_TYPE}\n')] } })
  assert.deepEqual(self, { jwt_type: 'JwtOptions:type' })
})

// ---- 端到端：三条子命令 ----

test('端到端 scan：宿主、类库、前端、部署资产、忽略规则都扫到，输出里没有任何真实值', (t) => {
  const dir = tempDir(t, 'scan-e2e-')
  makeProject(dir)
  const r = run(['scan', dir])
  assert.equal(r.status, 0, r.err)
  const scan = JSON.parse(r.out)
  assert.equal(scan.version, VERSION)
  // 宿主：Admin 主工程（类库不是宿主）
  assert.deepEqual(scan.hosts.map(h => h.project), ['Demo.Admin.APIService'])
  const host = scan.hosts[0]
  assert.deepEqual(host.settings.map(s => s.file), ['appsettings.Development.json', 'appsettings.json'])
  // 宿主目录里的读取点（带文件与行号）与 Options 绑定
  const keys = host.backend.reads.map(x => x.key)
  for (const k of ['ConnectionString', 'Storage:Local:RootPath', 'AppAuth', 'RelayTunnel', 'CryptoOptions:sm4_key', 'CryptoOptions:sm3_pepper', 'DisplayTimeZoneStrict', 'ConnectionStrings:Default', 'DEMO_EXTERNAL_TOKEN']) {
    assert.ok(keys.includes(k), `缺读取点 ${k}：${keys.join(', ')}`)
  }
  assert.ok(host.backend.bindings.some(b => b.key === 'AppAuth' && b.optionsType === 'AppAuthOptions'))
  // 宿主目录之外、被宿主引用的类库（Tools/Demo.Common）也扫
  assert.deepEqual(scan.libraries.map(l => l.project), ['Demo.Common'])
  assert.ok(scan.libraries[0].backend.reads.some(x => x.key === 'ConnectionString' && x.file.endsWith('DatabaseOperLogLogger.cs')))
  // 类库里的节名常量绑定：顺着 StorageOptions.SectionName 解析出节名
  const storage = scan.libraries[0].backend.bindings.filter(b => b.optionsType === 'StorageOptions')
  assert.deepEqual(storage.map(b => [b.key, b.form, b.keySource]), [['Storage', 'Configure<T>(常量节名)', 'SectionName 常量']])
  assert.equal(scan.libraries[0].backend.sectionConsts, undefined)
  // 配置管道线索：Program.cs 里的默认宿主构建
  assert.equal(host.backend.pipeline.createDefaultBuilder, true)
  // 前端：.env / .env.production / .env.local 的键名与有没有值，不报值
  const fe = scan.frontends.find(f => f.dir === 'frontend/web')
  assert.ok(fe, '应识别到 frontend/web')
  assert.deepEqual(fe.envFiles.map(f => f.file), ['.env', '.env.local', '.env.production'])
  assert.equal(fe.envFiles.find(f => f.file === '.env.local').keys[0].hasValue, true)
  // 注释掉的赋值不算前端有这个键
  assert.deepEqual(fe.envFiles.find(f => f.file === '.env.local').keys.map(k => k.name), ['VITE_BASIC_AUTH_KEY'])
  assert.equal(JSON.stringify(scan).includes('should_not_be_reported_anywhere'), false)
  assert.equal(JSON.stringify(scan).includes('real_password_for_test'), false)
  const names = fe.usages.map(u => u.name)
  for (const n of ['VITE_MOCK_ENABLED', 'VITE_BASIC_AUTH_KEY', 'VITE_API_TARGET', 'VITE_BASE_PATH']) assert.ok(names.includes(n), `缺用法 ${n}`)
  // 部署资产与忽略规则
  assert.deepEqual(scan.deploy.compose.map(c => c.file), ['backend/Demo.Admin/deploy/docker-compose.yml'])
  assert.deepEqual(scan.deploy.compose[0].variables, ['DB_PASSWORD', 'JWT_PRIVATE_KEY'])
  assert.deepEqual(scan.deploy.compose[0].envMappings, [{ envName: 'JwtOptions__private_key', variable: 'JWT_PRIVATE_KEY' }])
  assert.equal(scan.deploy.compose[0].envFile, false)
  assert.deepEqual(scan.deploy.dockerfiles, ['backend/Demo.Admin/deploy/admin-api.Dockerfile'])
  assert.equal(scan.ignore.gitignoreCount, 1)
  assert.deepEqual(scan.ignore.patterns, { env: true, envExample: false, appsettingsDevelopment: false, appsettingsProduction: false })
})

test('端到端 scan：宿主构建器封装在 Tools 类库里（AdminHostBuilder.BuildAdminWebHost）时，管道线索顺着 ProjectReference 找到并与入口调用对上', (t) => {
  const dir = tempDir(t, 'scan-pipeline-')
  makeProject(dir)
  // 把构建器从宿主挪进类库，宿主只留一行调用——Admin 模板与 Harness 都是这种布局；
  // 只看宿主目录会把「环境变量不生效」误判出来
  const program = 'backend/Demo.Admin/Admin/Demo.Admin.APIService/Program.cs'
  const csproj = 'backend/Demo.Admin/Admin/Demo.Admin.APIService/Demo.Admin.APIService.csproj'
  put(dir, program, 'var host = AdminHostBuilder.BuildAdminWebHost<Startup>(args);\nawait host.RunAsync();\n')
  put(dir, csproj, '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="..\\..\\Tools\\Demo.Common\\Demo.Common.csproj" /></ItemGroup></Project>')
  put(dir, 'backend/Demo.Admin/Tools/Demo.Common/Hosting/AdminHostBuilder.cs', 'public static class AdminHostBuilder\n{\n    public static IHost BuildAdminWebHost<TStartup>(string[] args) where TStartup : class\n        => Host.CreateDefaultBuilder(args).ConfigureWebHostDefaults(w => w.UseStartup<TStartup>()).Build();\n}\n')
  let r = run(['scan', dir])
  assert.equal(r.status, 0, r.err)
  let host = JSON.parse(r.out).hosts[0]
  assert.deepEqual(host.backend.referencedProjects, ['backend/Demo.Admin/Tools/Demo.Common'])
  const builderFile = 'backend/Demo.Admin/Tools/Demo.Common/Hosting/AdminHostBuilder.cs'
  assert.deepEqual(host.backend.pipeline, {
    createDefaultBuilder: true, addEnvironmentVariables: false, sourcesCleared: false,
    evidence: [{ from: 'library:Demo.Common', file: builderFile, line: 4, signal: 'createDefaultBuilder' }],
  })
  assert.deepEqual(host.backend.entry, [{ call: 'AdminHostBuilder.BuildAdminWebHost', line: 1, file: program, builderFile, signal: 'createDefaultBuilder' }])
  // 宿主没有 ProjectReference 指向那个类库时线索不过来，入口对不上账（builderFile 为 null）——交给 AI 去读那个类
  put(dir, csproj, '<Project Sdk="Microsoft.NET.Sdk.Web" />')
  r = run(['scan', dir])
  host = JSON.parse(r.out).hosts[0]
  assert.deepEqual(host.backend.referencedProjects, [])
  assert.deepEqual(host.backend.pipeline, { createDefaultBuilder: false, addEnvironmentVariables: false, sourcesCleared: false, evidence: [] })
  assert.deepEqual(host.backend.entry, [{ call: 'AdminHostBuilder.BuildAdminWebHost', line: 1, file: program, builderFile: null, signal: null }])
})

test('端到端 verify：通过时退出 0；有问题时退出 1 并列出规则', (t) => {
  const dir = tempDir(t, 'scan-e2e-verify-')
  makeProject(dir)
  put(dir, 'deploy/.env.example', GOOD_ENV)
  const ok = run(['verify', dir])
  assert.equal(ok.status, 0, ok.out + ok.err)
  assert.equal(JSON.parse(ok.out).ok, true)
  assert.deepEqual(JSON.parse(ok.out).envFiles, ['deploy/.env.example'])

  put(dir, 'deploy/.env.example', 'VITE_X=1\nNoComment=1\n')
  const bad = run(['verify', dir])
  assert.equal(bad.status, 1, bad.out + bad.err)
  const j = JSON.parse(bad.out)
  assert.equal(j.ok, false)
  assert.ok(j.errors.some(e => e.rule === 'vite-in-backend'))
  assert.ok(j.errors.some(e => e.rule === 'no-comment'))
})

test('端到端 diff：必须沿用的键齐全时退出 0；缺 sm4_key 时退出 1', (t) => {
  const dir = tempDir(t, 'scan-e2e-diff-')
  makeProject(dir)
  put(dir, 'deploy/.env.example', GOOD_ENV)
  put(dir, 'old-server-appsettings.json', OLD_APPSETTINGS)
  const ok = run(['diff', dir, '--old', path.join(dir, 'old-server-appsettings.json')])
  assert.equal(ok.status, 0, ok.out + ok.err)
  const j = JSON.parse(ok.out)
  assert.equal(j.oldFormat, 'json')
  assert.equal(j.ok, true)
  assert.equal(j.out, undefined)
  assert.equal(JSON.stringify(j).includes('old_password_for_test'), false)
  assert.equal(j.rows.some(r => r.advice === 'keep'), true)

  put(dir, 'deploy/.env.example', GOOD_ENV.replace(/^CryptoOptions__sm4_key=.*\n/m, ''))
  const bad = run(['diff', dir, '--old', path.join(dir, 'old-server-appsettings.json')])
  assert.equal(bad.status, 1, bad.out + bad.err)
  assert.deepEqual(JSON.parse(bad.out).rows.filter(r => r.missingKeep).map(r => r.key), ['CryptoOptions:sm4_key'])
})

test('端到端 diff：旧配置是 compose 风格的 .env 时，compose 的变量映射参与对比；必须沿用的键两个名字都缺时退出 1', (t) => {
  const dir = tempDir(t, 'scan-e2e-diff-alias-')
  makeProject(dir)
  put(dir, 'deploy/.env.example', GOOD_ENV)
  const old = path.join(dir, 'old-server.env')
  put(dir, 'old-server.env', 'JWT_PRIVATE_KEY=OLDPRIVKEY0123456789\n')
  const ok = run(['diff', dir, '--old', old])
  assert.equal(ok.status, 0, ok.out + ok.err)
  const j = JSON.parse(ok.out)
  assert.equal(j.oldFormat, 'env')
  assert.equal(j.composeAliases, 1)
  const row = j.rows.find(r => r.key === 'JWT_PRIVATE_KEY')
  assert.deepEqual([row.status, row.advice, row.aliasOf], ['present', 'keep', 'JwtOptions:private_key'])
  // 清单里的 JwtOptions__private_key 与旧配置的 JWT_PRIVATE_KEY 是同一项，不报成新键
  assert.equal(j.rows.some(r => r.status === 'new' && r.key === 'JwtOptions:private_key'), false)
  assert.equal(JSON.stringify(j).includes('OLDPRIVKEY'), false)

  // 清单里私键的两个名字都没了 → 必须沿用的漏项，退出 1
  put(dir, 'deploy/.env.example', GOOD_ENV.replace(/^JwtOptions__private_key=.*\n/m, ''))
  const bad = run(['diff', dir, '--old', old])
  assert.equal(bad.status, 1, bad.out + bad.err)
  assert.deepEqual(JSON.parse(bad.out).rows.filter(r => r.missingKeep).map(r => r.key), ['JWT_PRIVATE_KEY'])
})

test('CLI 用法错误：缺项目根、diff 缺 --old、未知选项、目录不存在 → 退出 2', () => {
  assert.equal(run(['scan']).status, 2)
  assert.equal(run(['diff', 'x']).status, 2)
  assert.equal(run(['scan', 'x', '--nope']).status, 2)
  assert.equal(run(['bogus', 'x']).status, 2)
  assert.equal(run(['scan', path.join(os.tmpdir(), 'definitely-missing-dir-xyz')]).status, 2)
  // --env 后面跟另一个选项：报「后面要跟一个值」
  assert.equal(run(['verify', '.', '--env', '--old']).status, 2)
})

test('CLI：verify 可指定多个 --env（多宿主各一份），找不到文件退出 2', (t) => {
  const dir = tempDir(t, 'scan-e2e-multi-')
  makeProject(dir)
  put(dir, 'deploy/.env.example', GOOD_ENV)
  put(dir, 'deploy/Order.env.example', '# 必填\nConnectionString=Host=<DB_HOST>;Password=<DB_PASSWORD>\n')
  const r = run(['verify', dir, '--env', 'deploy/.env.example', '--env', 'deploy/Order.env.example'])
  assert.equal(r.status, 0, r.out + r.err)
  assert.deepEqual(JSON.parse(r.out).envFiles, ['deploy/.env.example', 'deploy/Order.env.example'])
  const missing = run(['verify', dir, '--env', 'deploy/nope.env.example'])
  assert.equal(missing.status, 2)
  assert.match(missing.err, /找不到文件/)
})
