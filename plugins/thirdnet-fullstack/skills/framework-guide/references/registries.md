# 内部源地址（NuGet / npm）

ThirdNet 模板与脚手架依赖内部 NuGet / npm 源。本文件是**唯一出处**——各技能正文不得重复罗列地址，统一引用此处。

> **地址不在仓库里。** 本仓库是公开的，内部源的真实地址属于环境信息，不写进任何技能、文档或示例。
> 每台开发机把地址配在本机配置文件里（不入库），技能从这里教你怎样取：

```bash
# 本机配置文件：~/.config/thirdnet/registries.env（首次使用时向发布管理员 / 团队负责人索取地址，自己建这个文件）
NUGET_INTERNAL=<内网 NuGet 源地址>
NUGET_EXTERNAL=<外网 NuGet 源地址>
NPM_INTERNAL=<内网 npm 源地址>
NPM_EXTERNAL=<外网 npm 源地址>
```

- Windows 上 `~` 即 `%USERPROFILE%`（通常是 `C:\Users\<账号>`）。
- 用到地址时读这个文件：`source ~/.config/thirdnet/registries.env` 后用 `$NUGET_INTERNAL` 等变量；或直接 `cat` 出来取值。
- **不要把取到的地址写回项目文件、提交说明、聊天记录或本仓库**。
- 没有这个文件：向发布管理员 / 团队负责人索取，不要猜、不要拿文档里的示例地址填。

## NuGet 源（后端模板 / 包）

| 网络 | 地址 | 用途 |
|------|------|------|
| 内网（默认） | `$NUGET_INTERNAL` | 模板安装、包还原 |
| 外网（内网不可达时） | `$NUGET_EXTERNAL` | 同上 |

一次性配置（源是 HTTP：.NET 10 SDK 下不带 `--allow-insecure-connections` 直接报「NuGet 需要 HTTPS 源」，加上后会在 NuGet.Config 里写入 `allowInsecureConnections="True"`；没有这一项，后续还原依赖还会报 NU1302）：

```bash
source ~/.config/thirdnet/registries.env
dotnet nuget add source "$NUGET_INTERNAL" -n ThirdNet --allow-insecure-connections   # 外网同理，换成 $NUGET_EXTERNAL
```

## npm 源（前端脚手架 `create-thirdnet-admin` / `create-thirdnet-uniapp`）

| 网络 | 地址 | 用途 |
|------|------|------|
| 内网（默认） | `$NPM_INTERNAL` | `create-thirdnet-admin` 与 `create-thirdnet-uniapp` 安装 |
| 外网（内网不可达时） | `$NPM_EXTERNAL` | 同上 |

> ⚠️ **内网与外网是两套地址、端口不同**（外网不是把内网地址换个主机名）。一律从配置文件取对应网络的那个值，不要手拼、不要混用。

## 选择规则

1. 默认用内网地址。
2. 内网不可达（超时 / 拒绝连接）时切外网地址。
3. 切换后无需改动代码，仅替换命令中的 registry / source 参数。
