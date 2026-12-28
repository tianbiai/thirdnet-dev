# 模板安装（取最新版的强制流程）

ThirdNet 模板（Admin / Service）每次安装都必须拿到 NuGet 源上的**最新版本**。下列四步是强制流程，不可省略：

```bash
dotnet nuget locals http-cache --clear
dotnet new uninstall {TemplateName} 2>/dev/null || true
dotnet new install {TemplateName} --force
dotnet new uninstall
```

四步逐条执行、看每一步的退出码：第 1 步不要接管道（`| tail`）或 `|| true`——失败被吞掉后流程照常往下走，「取最新」就落空了。

## 各步作用（关键：取最新真正依赖第 1 步的清 http-cache）

- **a. 清 NuGet http-cache** —— 强制"最新版本号"解析回源，避免读到缓存的旧 `latest`。写法是选项 `--clear`（或 `-c`），不是位置参数 `clear`——后者在 .NET 10 SDK 上报 `'clear' was not matched` 退出 1。
- **b. 卸载已注册模板** —— 仅清 `dotnet new` 注册表，避免重复注册 / 路径混装；首次报"找不到"属正常。
- **c. `--force` 安装** —— 从源拉取最新模板并注册；`--force` 的作用是避免"模板已注册"报错，**不是**取最新的手段。
- **d. 核对版本** —— 不带参数的 `dotnet new uninstall` 只列出全部已安装模板包与各自的「版本:」，不卸载任何东西；在输出里找到 `{TemplateName}` 的版本，确认与 NuGet 源最新版一致，不一致说明源未发布新版或缓存未清。`dotnet new list` 只显示模板名、短名、语言与标记四列，**不带版本**，只能用来确认模板已注册。

## 各模板的包名 / 短名

| 模板 | `{TemplateName}`（包名） | 短名（`dotnet new <短名>` 用） |
|------|--------------------------|----------------------------------|
| Admin 管理后台 | `ThirdNet.Admin.Template` | `thirdnet-admin` |
| Service 微服务 | `ThirdNet.Service.Template` | `thirdnet-service` |

## NuGet 源

内外网地址唯一来源：[registries](../../framework-guide/references/registries.md)。
