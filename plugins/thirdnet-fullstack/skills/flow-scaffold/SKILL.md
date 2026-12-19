---
name: flow-scaffold
description: >
  ThirdNet Service 微服务创建指南：在 Admin 解决方案根内用 dotnet new thirdnet-service 创建微服务
  （自带 Common/Cache 副本，共 4 个工程），并做生成后校验。
  当用户提到"new service"、"微服务"、"thirdnet-service"、"创建微服务"、"新建服务"时，必须使用此技能。
  Service 工程自带的 ServiceDbContext、Startup.cs、appsettings 等结构与配置在 framework-guide 手册的 service-template.md；
  Admin 主工程的创建走 `flow-backend`，前后端一起建项走 `thirdnet-fullstack`。
  仅适用于 ThirdNet 模板生成的 Admin 解决方案（解决方案根有 .template-version.json）。
license: MIT
metadata:
  version: "1.0.0"
  author: thirdnet
---

# ThirdNet Service 微服务模板开发

## 概述

Service 模板用于创建独立微服务：它与 Admin 项目共享认证、权限体系与本地环境，但拥有独立的业务数据库。微服务生成在 **Admin 解决方案根内**（与 `Admin/` 同级），并自带一份 Common / Cache 副本——目录名带服务名（`Tools/{ServiceName}.Common`、`Tools/{ServiceName}.Cache`），命名空间仍是 `{ProjectName}.Common.*`、`{ProjectName}.Cache.*`。API 工程引用的是这份副本，不是 Admin 工程的 Common / Cache。

> 创建/维护微服务时，可复用的框架与模板类清单见 `framework-guide` 手册的 [backend-framework.md](../framework-guide/references/backend-framework.md) 与 [admin-template.md](../framework-guide/references/admin-template.md)。

```
Admin 解决方案根（backend/{ProjectName}.Admin/）
├── Admin/
│   ├── {ProjectName}.Admin.APIService
│   └── {ProjectName}.Admin.Database
├── Tools/
│   ├── {ProjectName}.Common/              ← Admin 的
│   ├── {ProjectName}.Cache/               ← Admin 的
│   ├── {ServiceName}.Common/              ← Service 自带的副本（API 工程引用它）
│   └── {ServiceName}.Cache/               ← Service 自带的副本
└── {ServiceName}/
    ├── {ServiceName}.API                  ← 独立的 Controllers / Services
    └── {ServiceName}.Database             ← ServiceDbContext（独立 schema）
```

## 创建微服务

### 前提条件

- 已按强制流程装好最新的 `ThirdNet.Service.Template`（清 http-cache → 卸载 → `--force` 安装 → `list` 核对）。
- Admin 项目已创建，并且**启动过一次**：框架库（`admin` schema）由 Admin 迁移，微服务只迁移自己的 schema。
- 微服务生成在 **Admin 解决方案根内**（`backend/{ProjectName}.Admin/`，`{ProjectName}.slnx` 所在目录，与 `Admin/` 同级）。模板按「与 Admin 同根」设计——不要在 `backend/` 或别的目录下生成，也不要另建独立的解决方案。

### 创建命令

```bash
# 安装最新模板（强制流程与四步作用见 ../flow-backend/references/template-install.md）
dotnet nuget locals http-cache clear
dotnet new uninstall ThirdNet.Service.Template 2>/dev/null || true
dotnet new install ThirdNet.Service.Template --force
dotnet new list thirdnet-service

# 创建微服务（cwd = Admin 解决方案根）
cd backend/{ProjectName}.Admin
dotnet new thirdnet-service -n {ServiceName}

# --AdminName 可选：指定所引用 Admin 项目的公司前缀（裸 {ProjectName}）。
# 缺省时自动从 -n 推导（取第一个 "." 之前的部分，如 -n MyCompany.OrderService → MyCompany）。
# 仅当 -n 无法正确推导出 Admin 前缀时才需显式传入：
dotnet new thirdnet-service -n {ServiceName} --AdminName {ProjectName}

# 框架库版本以模板 `Directory.Build.props` 为准，通常无需指定
```

### 解决方案文件管理

创建微服务后，把它带出来的 4 个工程加进 Admin 的解决方案。解决方案文件是 `{ProjectName}.slnx`（模板自带），命令在 Admin 解决方案根执行：

```bash
dotnet sln {ProjectName}.slnx add \
  {ServiceName}/{ServiceName}.API/{ServiceName}.API.csproj \
  {ServiceName}/{ServiceName}.Database/{ServiceName}.Database.csproj \
  Tools/{ServiceName}.Common/{ServiceName}.Common.csproj \
  Tools/{ServiceName}.Cache/{ServiceName}.Cache.csproj
```

不用传 `-s`：`dotnet sln add` 会把 API 与 Database 归进解决方案文件夹 `/{ServiceName}/`，两个 Tools 副本归进 `/Tools/`。加完 `dotnet sln {ProjectName}.slnx list` 应看到 8 个工程（Admin 的 4 个加微服务的 4 个）。

### 生成的项目结构

Service 模板 0.0.62 实际生成的结果（`dotnet new thirdnet-service -n {ServiceName}`，cwd 为 Admin 解决方案根）：

```
backend/{ProjectName}.Admin/                    # Admin 解决方案根（共享根）
├── {ProjectName}.slnx                          # 加入微服务后共 8 个工程
├── .template-version.json                      # Admin 的版本标记
├── docker-compose.yml                          # 两个服务共用的本地环境（微服务不自带 compose）
├── plan.md / changelog.md / spec.md            # 非模板产物，由「文档先行」生成
├── Admin/
│   ├── {ProjectName}.Admin.APIService/
│   └── {ProjectName}.Admin.Database/
├── Tools/
│   ├── {ProjectName}.Common/                   # Admin 的
│   ├── {ProjectName}.Cache/                    # Admin 的
│   ├── {ServiceName}.Common/                   # 微服务自带的副本，命名空间仍是 {ProjectName}.Common.*
│   └── {ServiceName}.Cache/                    # 微服务自带的副本，命名空间仍是 {ProjectName}.Cache.*
└── {ServiceName}/                              # 微服务实例根（dotnet new 生成）
    ├── .template-version.json                  # 微服务自己的版本标记
    ├── .vscode/
    ├── README.md                               # 模板自带的启动说明
    ├── {ServiceName}.API/                      # API 宿主
    │   ├── Controllers/Manager/HealthManagerController.cs
    │   ├── DTOs/Shared/HealthStatusMap.cs
    │   ├── Data/ServiceMenuSync.cs
    │   ├── MigrateHelper.cs
    │   ├── Program.cs / Startup.cs
    │   ├── appsettings.json                    # 入库；说明性占位串
    │   └── appsettings.Development.json        # 随包的开发配置；不入库
    └── {ServiceName}.Database/                 # 数据层
        ├── DbContext/ServiceDbContext.cs
        └── EntityConfigurations/               # 生成时没有，首次构建由模板补建；实体放 Models/，按需创建
```

> 上树仅 seed 了 `Controllers/Manager/`（健康检查占位）。`Controllers/`、`DTOs/` 的**官方命名端子目录**（`Manager/`、`App/`、`Cockpit/`、`Third/`、`Shared/`；脚手架仅 seed Manager 占位，其余按需创建，其他端可扩展）由 be-api「端类型分层组织」规定，**按需创建**；Service 不按端分目录、按业务域归档（同见该节）——不要把此处仅含 Manager 的脚手架误读为完整布局。

## 生成后校验

```bash
# 在 Admin 解决方案根执行，编译整个解决方案
dotnet build
```

编译通过、`dotnet sln {ProjectName}.slnx list` 有 8 个工程，创建就完成了。

> 旧模板的两处缺陷已不存在，不要再做手工修补。2026-11-28 复核时，Service 模板的 API 工程把 Tools 引用写死成 `..\..\Tools\{ProjectName}.*`，并残留 bare `ThirdNetVibe.` 命名空间字面量，需要改 ProjectReference 路径、替换残留字面量。2026-12-14 用已发布的 Service 模板 0.0.62 实际生成核对：API 工程引用的是 `..\..\Tools\{ServiceName}.Cache` 与 `..\..\Tools\{ServiceName}.Common`，在标准布局下路径正确；生成文件里没有 bare `ThirdNetVibe.`。`dotnet new list thirdnet-service` 显示的版本更低时，先按强制流程升级模板再判断。

## 模板升级

模板升级（`thirdnet-migrate`）的完整流程见 `tool-upgrade` 技能（单一事实来源）。

## Service 模板的结构与配置

`ServiceDbContext`、`Startup.cs` 配置、框架管道与中间件顺序、Redis 与 appsettings 配置、`Program.cs` 启动流程、微服务里加业务模块与迁移命令、连接字符串——都收在 `framework-guide` 手册的 [service-template.md](../framework-guide/references/service-template.md)，这里不重复。改微服务的 `Program.cs` / `Startup.cs` / `appsettings*.json` 之前先读它。

## 相关技能

- **framework-guide**：Service 模板的结构与配置（[service-template.md](../framework-guide/references/service-template.md)）、可复用的框架与模板类清单（[backend-framework.md](../framework-guide/references/backend-framework.md)、[admin-template.md](../framework-guide/references/admin-template.md)）
- **flow-backend**：后端开发入口与文档驱动流程（→ 见该技能）
- **be-data**: 数据库实体开发
- **be-api**: API 接口开发
- **be-cache**: 缓存集成
- **be-auth**: 认证与授权系统（共享 Admin 认证体系、`[PermissionAuthorize]` 权限字符串）
