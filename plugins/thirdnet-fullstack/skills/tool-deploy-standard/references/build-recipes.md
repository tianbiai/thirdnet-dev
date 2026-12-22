# 项目构建命令（PROJECT_BUILD_COMMANDS）写法

`PROJECT_BUILD_COMMANDS` 在检出根执行，必须成功退出并产出两份文件（用 Jenkins 环境变量 `BUILD_NUMBER`、`COMPONENT_NAME` 等）：

| 产物 | 路径 | 说明 |
|---|---|---|
| 应用制品 | `build/<component>-<build>.tar.gz`（Linux 与小程序；`linux-docker image-tar` 用 `.tar`）或 `.zip`（Windows） | 静态站根目录含 `index.html`；systemd 解包顶层非空；IIS 根含 `index.html` 或 `web.config`；Windows 服务顶层至少一个文件；docker `image-tar` 是 `<imageRepository>:<build>` 的 `docker save` 输出；小程序是小程序目录本身（根含 `project.config.json`，或 `miniapp.projectPath` 指向的子目录） |
| 部署包 | `build/deploy-<build>.tar.gz`（Linux 目标与小程序）或 `.zip`（Windows 目标） | 内容是组件 `deploy/` 目录的**内容**，压缩包根目录直接是 `project.json`；多组件同库时取 `COMPONENT_DIR` 所指组件目录下的 `deploy/` |
| 元数据 | `build/release-<build>.json` | 模板的 `write-release-meta.mjs` 生成，不用自己拼 |
| 版本号（可选） | `build/version.txt` | 一行，进入 `release.json.version`；小程序上传时作为版本号（没有则用 `build-<构建号>`） |

要点：

- 测试与产物校验必须在打包前完成；失败以非 0 退出（不要跳过测试）。
- 敏感的本地配置（如 `appsettings.Development.json`、`.env.local`）打包前删除，不进制品。
- 扩展名与 `appType` 对不上时构建直接失败：`windows-iis`、`windows-service` 只认 `.zip`，其余类型只认 `.tar.gz` 或 `.tar`（`image-tar` 的制品用 `.tar`）。
- 构建时配置前端（`BUILD_ENV=test|prod`）在这里读取 `BUILD_ENV`；`.env.production` 缺的键回退到 `.env`，开关型键必须在 `.env.production` 显式声明。`deploy/project.json` 声明 `frontendConfigMode=build-time` 时 `BUILD_ENV=none` 的构建直接失败，不会产出带开发配置的包。
- 多组件同库：每个组件在自己的子目录放 `deploy/project.json` 与 `deploy/`；根组件用 `ci/Jenkinsfile`，其余用 `ci/Jenkinsfile.<component>`；`COMPONENT_DIR` 指出本组件子目录（构建命令仍在检出根执行）。

## 传给 scaffold 的写法（单行）

下面的示例是多行脚本，方便阅读；`scaffold --build-commands` 的值必须是**一行**（带换行会被拒绝）。写法：各行用 ` && ` 连起来，整段放进双引号；要在 Jenkinsfile 里保留的 `$` 写成 `\$`，示例里的双引号写成 `\"`。静态站版本可以直接复制（把 `<…>` 换成实际值）：

```sh
MSYS_NO_PATHCONV=1 node <技能目录>/scripts/scaffold.mjs --project <p> --component <c> --app-type linux-static \
  --project-svn-url <项目根的 SVN 地址> --framework-svn-url <框架 SVN 地址> \
  --build-commands "set -eu && mkdir -p build dist && printf \"<h1>%s build %s rev %s</h1>\n\" \"<c>\" \"\$BUILD_NUMBER\" \"\${ACTUAL_REVISION:-?}\" > dist/index.html && tar -czf build/\${COMPONENT_NAME}-\$BUILD_NUMBER.tar.gz -C dist . && tar -czf build/deploy-\$BUILD_NUMBER.tar.gz -C \${COMPONENT_DIR:-.}/deploy ." \
  --healthcheck-url http://site/ --project-dir C:/work/<项目根>
```

真实项目的构建命令通常是 `npm ci && npm run build && <打包命令>` 这种形式。`MSYS_NO_PATHCONV=1` 只在 Windows / Git Bash 下需要（防止 `/trunk` 这类以 `/` 开头的参数被改写成本机路径）。生成后用 `check-onboarding` 核对，并在 `ci/Jenkinsfile` 里看一眼 `PROJECT_BUILD_COMMANDS` 的取值是否完整。

## 示例（linux-static 静态站，用于本地试验台）

```sh
set -eu
mkdir -p build dist
printf '<h1>demo build %s rev %s</h1>\n' "$BUILD_NUMBER" "${ACTUAL_REVISION:-?}" > dist/index.html
tar -czf "build/${COMPONENT_NAME}-${BUILD_NUMBER}.tar.gz" -C dist .
tar -czf "build/deploy-${BUILD_NUMBER}.tar.gz" -C "${COMPONENT_DIR:-.}/deploy" .
```

写入 Jenkinsfile 的 `environment` 时注意单引号字符串里的单引号需转义为 `\'`（由 `scaffold` 自动处理）。

## 示例（linux-docker 镜像 tar）

```sh
set -eu
npm ci --prefix frontend/web && npm run build --prefix frontend/web
docker build -t "<imageRepository>:${BUILD_NUMBER}" .
docker save "<imageRepository>:${BUILD_NUMBER}" -o "build/${COMPONENT_NAME}-${BUILD_NUMBER}.tar"
tar -czf "build/deploy-${BUILD_NUMBER}.tar.gz" -C deploy .
```

`linux-systemd`、`windows-iis`、`windows-service` 按各自制品约定打包；Windows 产物用 `.zip`，部署包也用 `.zip`。实际命令以项目自己的构建工具为准。

## 示例（miniapp-wechat 微信小程序）

构建命令只负责把小程序源码整理成一个可上传的目录并打包；上传由 `upload` Job 用官方 `miniprogram-ci` 完成，构建命令里不要调用它，也不要碰上传密钥：

```sh
set -eu
npm ci --prefix . && npm run build          # 项目自己的构建（如 uni-app / Taro 的 mp-weixin 产物）
mkdir -p build dist
cp -r dist/build/mp-weixin/. dist/          # 让 dist 根就是小程序目录（含 app.json、project.config.json）
node -p "require('./package.json').version" > build/version.txt   # 可选：版本号
# 构建时注入环境差异的项目按 BUILD_ENV 切换接口地址等，不要把开发配置带进 prod 包
tar -czf "build/${COMPONENT_NAME}-${BUILD_NUMBER}.tar.gz" -C dist .
tar -czf "build/deploy-${BUILD_NUMBER}.tar.gz" -C "${COMPONENT_DIR:-.}/deploy" .
```

- 制品根目录（或 `miniapp.projectPath`）必须含 `project.config.json`；`deploy/project.json` 的 `miniapp.appid` 必须与小程序后台一致。
- 上传密钥由项目负责人在小程序后台「管理 › 开发管理 › 开发设置 › 小程序代码上传」生成，交给 Jenkins 管理员录成机密文件凭据 `miniapp-upload-<project>-<component>`；上传节点的出口 IP 要登记进小程序后台的 IP 白名单。密钥文件不进项目库、不进聊天、不进日志。
- `miniprogram-ci` 只负责上传（成为开发版本）；选体验版、提交审核、发布在微信公众平台后台人工完成。
