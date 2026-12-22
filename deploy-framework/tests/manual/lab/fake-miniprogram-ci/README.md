# miniprogram-ci 替身（只给试验台用）

真实的 `miniprogram-ci` 要小程序的 AppID 和上传密钥，并且会连微信的服务器。试验台用这个替身验证上传 Pipeline 的
机制：凭据绑定、解包、参数、留痕。替身不联网，只把 `scripts/miniapp-upload.mjs` 传进来的参数写到构建节点里的
`/tmp/miniapp-ci-last.json`（密钥只记“文件存在、大小、sha256”），`pilot.sh` 到构建节点容器里读出来断言。

挂载位置：`docker-compose.yml` 把本目录只读挂到构建节点的 `/opt/ci-modules`，Jenkins 全局变量 `MINIPROGRAM_CI_HOME=/opt/ci-modules`。
真实上传没有在这里验证过，见 README.md「不覆盖」。
