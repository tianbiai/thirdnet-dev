// 运维供给 Job（tool-jenkins-admin 的 ops-jobs ensure 创建，跑在 CONTROLLER_AGENT_LABEL 默认 built-in）。
// 用 svn-readonly 凭据检出框架 SVN 的 tags/<FRAMEWORK_VERSION>，校验 VERSION 后复制到 FRAMEWORK_ROOT/<版本>/；
// 已安装同版本则跳过，已存在不同版本则拒绝（旧版本目录必须保留）。
pipeline {
  agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
  parameters {
    string(name: 'FRAMEWORK_VERSION', defaultValue: '', description: '框架版本（tags/<version>）')
    string(name: 'FRAMEWORK_SVN_URL', defaultValue: '', description: '框架 SVN 地址（如 svn://host/repo/deploy-framework）')
    string(name: 'SVN_CREDENTIALS_ID', defaultValue: 'svn-readonly', description: '只读 SVN 凭据 ID')
  }
  stages {
    stage('Install framework') {
      steps {
        script {
          if (!(params.FRAMEWORK_VERSION ==~ /\d{4}\.\d{2}\.\d+/)) { error("FRAMEWORK_VERSION 不合法: ${params.FRAMEWORK_VERSION}") }
          if (!params.FRAMEWORK_SVN_URL) { error('FRAMEWORK_SVN_URL 必填') }
          if (!(params.SVN_CREDENTIALS_ID ==~ /[A-Za-z0-9._-]+/)) { error('SVN_CREDENTIALS_ID 不合法') }
          def root = env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'
          def target = "${root}/${params.FRAMEWORK_VERSION}"
          if (fileExists("${target}/VERSION")) {
            def cur = readFile("${target}/VERSION").trim()
            if (cur == params.FRAMEWORK_VERSION) {
              echo "框架版本 ${params.FRAMEWORK_VERSION} 已在 ${target}，跳过"
              return
            }
            error("${target} 已存在且 VERSION=${cur}，与 ${params.FRAMEWORK_VERSION} 不一致；旧版本目录不要覆盖")
          }
          checkout([$class: 'SubversionSCM',
            locations: [[credentialsId: params.SVN_CREDENTIALS_ID,
                         remote: "${params.FRAMEWORK_SVN_URL}/tags/${params.FRAMEWORK_VERSION}@HEAD",
                         local: 'framework-src',
                         depthOption: 'infinity',
                         ignoreExternalsOption: true]],
            workspaceUpdater: [$class: 'CheckoutUpdater']])
          def ver = readFile('framework-src/VERSION').trim()
          if (ver != params.FRAMEWORK_VERSION) { error("框架标签 ${params.FRAMEWORK_VERSION} 的 VERSION 是 ${ver}") }
          withEnv(["TARGET_DIR=${target}"]) {
            sh 'mkdir -p "$TARGET_DIR" && cp -a framework-src/. "$TARGET_DIR/"'
          }
          echo "框架版本 ${params.FRAMEWORK_VERSION} 已安装到 ${target}"
        }
      }
    }
  }
}
