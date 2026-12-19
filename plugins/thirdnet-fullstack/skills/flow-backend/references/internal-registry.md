# 内部源地址（NuGet / npm）

ThirdNet 模板与脚手架依赖内部 NuGet / npm 源。本文件是**唯一地址源**——各技能正文不得重复罗列地址，统一引用此处。

## NuGet 源（后端模板 / 包）

| 网络 | 地址 | 用途 |
|------|------|------|
| 内网（默认） | `http://192.168.1.156:8088/nuget` | 模板安装、包还原 |
| 外网（内网不可达时） | `http://61.164.57.61:8088/nuget` | 同上 |

一次性配置：`dotnet nuget add source http://192.168.1.156:8088/nuget -n ThirdNet --allow-insecure-connections`（外网同理）。源是 HTTP：.NET 10 SDK 下不带 `--allow-insecure-connections` 直接报「NuGet 需要 HTTPS 源」，加上后会在 NuGet.Config 里写入 `allowInsecureConnections="True"`（2026-12-14 在 SDK 10.0.301 上实测）。模板仓安装指南另注明：没有这一项，后续还原依赖还会报 NU1302。

## npm 源（前端脚手架 `create-thirdnet-admin` / `create-thirdnet-uniapp`）

| 网络 | 地址 | 用途 |
|------|------|------|
| 内网（默认） | `http://192.168.1.207:4873/` | `create-thirdnet-admin` 与 `create-thirdnet-uniapp` 安装 |
| 外网（内网不可达时） | `http://61.164.57.61:14873/` | 同上 |

> ⚠️ **端口差异**：外网 npm 端口是 **14873**（不是内网的 4873）。内网用 4873、外网用 14873，二者不要混用。

## 选择规则

1. 默认用内网地址。
2. 内网不可达（超时 / 拒绝连接）时切外网地址。
3. 切换后无需改动代码，仅替换命令中的 registry 参数。
