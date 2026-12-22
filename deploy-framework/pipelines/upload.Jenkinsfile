// 通用上传 Pipeline（运维受控框架层）：用于没有目标机、直接发布到外部平台的制品。
// 目前用于 appType=miniapp-wechat——在构建节点上解开制品，用微信官方的 miniprogram-ci 上传为
// 小程序的开发版本。
//
// 与 deploy.Jenkinsfile 的差别：
//  - 没有目标机、没有回滚、没有测试门槛和审批：上传只是产生一个开发版本，不影响线上用户；
//    选为体验版、提交审核、发布由项目管理员在微信公众平台完成。
//  - 上传密钥是 Jenkins 的“机密文件”凭据（默认 ID：miniapp-upload-<project>-<component>，可在
//    project.json 的 miniapp.credentialId 指定），只在 withCredentials 里以临时文件出现，不进 SVN、不进日志。
//
// 必需插件：Pipeline、Copy Artifact、Lockable Resources、Pipeline Utility Steps（readJSON）、Credentials Binding
// 构建节点需要有：node、tar、miniprogram-ci（全局安装，或用 Jenkins 全局变量 MINIPROGRAM_CI_HOME 指出
// 装有它的目录），并且能访问微信的服务器；它的出口 IP 要登记在小程序后台的 IP 白名单里。

// 上传阶段（解包 + 上传）的时限。
def UPLOAD_TIMEOUT_MINUTES = 15

properties([
  parameters([
    string(name: 'PROJECT', defaultValue: '', description: '项目名（小写字母、数字、-、_）'),
    string(name: 'COMPONENT', defaultValue: '', description: '组件名'),
    choice(name: 'ENV', choices: ['test', 'prod'], description: '目标环境：决定 ci 机器人编号；构建时配置的前端还必须与构建时的 BUILD_ENV 一致'),
    string(name: 'BUILD_NUMBER', defaultValue: '', description: '构建 Job 的构建号'),
    string(name: 'REMARK', defaultValue: '', description: '备注')
  ])
])

pipeline {
  agent none
  stages {
    // 控制器一侧（FRAMEWORK_ROOT 所在的节点）：取归档、核对元数据与框架版本。
    stage('Prepare') {
      agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
      steps {
        script {
          if (!(params.PROJECT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("PROJECT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.COMPONENT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("COMPONENT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.BUILD_NUMBER ==~ /[1-9][0-9]*/)) { error('BUILD_NUMBER 必须是正整数') }
          def buildNumber = params.BUILD_NUMBER

          env.FRAMEWORK_ROOT = env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'

          copyArtifacts projectName: "${params.PROJECT}-${params.COMPONENT}-build", selector: specific(buildNumber),
            filter: "build/release-${buildNumber}.json,build/deploy-${buildNumber}.*,build/${params.COMPONENT}-${buildNumber}.*",
            target: 'incoming', flatten: true

          def releaseFile = "incoming/release-${buildNumber}.json"
          if (!fileExists(releaseFile)) { error("未找到归档 ${releaseFile}") }
          def release = readJSON file: releaseFile
          if (release.project != params.PROJECT || release.component != params.COMPONENT) { error('release.json 的项目/组件与参数不一致') }
          if (String.valueOf(release.build) != buildNumber) { error('release.json 的构建号与 BUILD_NUMBER 不一致') }
          for (def name in [release.artifact, release.deployBundle]) {
            if (!(name ==~ /[A-Za-z0-9][A-Za-z0-9._-]*/)) { error("release.json 里的文件名不安全: ${name}") }
            if (!fileExists("incoming/${name}")) { error("未找到归档制品: ${name}") }
          }
          if (!(release.sha256 ==~ /[0-9a-fA-F]{64}/) || !(release.deployBundleSha256 ==~ /[0-9a-fA-F]{64}/)) { error('release.json 缺少 sha256') }
          if (textOrEmpty(release.appType) != 'miniapp-wechat') {
            error("upload Pipeline 只用于 appType=miniapp-wechat 的制品（这个构建是 ${release.appType}）；其他类型走 deploy Job")
          }
          // readJSON 把 JSON 的 null 读成 JSONNull（真值），先归一成空串再判断“有没有值”。
          def buildEnv = textOrEmpty(release.buildEnv)
          if (buildEnv && buildEnv != params.ENV) {
            error("构建时配置的前端 buildEnv=${buildEnv} 不能上传到 ENV=${params.ENV}（需按目标环境分别构建）")
          }

          def fwVersion = release.frameworkVersion
          if (!(fwVersion ==~ /\d{4}\.\d{2}\.\d+/)) { error("release.json 的 frameworkVersion 不合法: ${fwVersion}") }
          def fwDir = "${env.FRAMEWORK_ROOT}/${fwVersion}"
          def versionFile = "${fwDir}/VERSION"
          if (!fileExists(versionFile)) { error("框架版本 ${fwVersion} 不在 ${env.FRAMEWORK_ROOT} 下；请先安装该版本（旧版本标签必须保留）") }
          if (readFile(versionFile).trim() != fwVersion) { error("框架目录 ${fwDir} 的 VERSION 与 ${fwVersion} 不一致") }
          dir(fwDir) { stash name: 'deploy-framework', includes: 'VERSION,scripts/**' }
          stash name: 'deploy-input', includes: 'incoming/**'

          env.REL_PROJECT = params.PROJECT
          env.REL_COMPONENT = params.COMPONENT
          env.REL_ENV = params.ENV
          env.REL_BUILD = buildNumber
          env.REL_ARTIFACT = release.artifact
          env.REL_DEPLOY_BUNDLE = release.deployBundle
          env.REL_ARTIFACT_SHA256 = release.sha256.toString().toLowerCase()
          env.REL_BUNDLE_SHA256 = release.deployBundleSha256.toString().toLowerCase()
          env.REL_VERSION = textOrEmpty(release.version) ?: "build-${buildNumber}"
          env.REL_DESC = "build ${buildNumber} ${textOrEmpty(release.branch)}@${release.svnRevision} ${params.REMARK ?: ''}".replaceAll(/[\r\n]+/, ' ').trim()
          env.DEPLOY_OPERATOR = triggerUser() ?: 'jenkins'
          env.UPLOAD_AGENT_LABEL = env.MINIAPP_UPLOAD_AGENT_LABEL ?: 'build'

          currentBuild.description = "${params.PROJECT}/${params.COMPONENT} build ${buildNumber} -> ${params.ENV} (miniapp upload)" +
            " rev=${release.svnRevision} fw=${fwVersion}"
        }
      }
    }
    // 在构建节点上核对完整性、解开制品与部署包，再用项目自己的上传密钥上传。
    stage('Upload') {
      steps {
        script {
          lock(resource: "upload-${params.PROJECT}-${params.ENV}") {
            node(env.UPLOAD_AGENT_LABEL) {
              try {
                unstash 'deploy-input'
                dir('work/framework') { unstash 'deploy-framework' }
                sh '''set -eu
                  ( cd incoming && printf '%s  %s\\n' "$REL_ARTIFACT_SHA256" "$REL_ARTIFACT" | sha256sum -c - >/dev/null )
                  ( cd incoming && printf '%s  %s\\n' "$REL_BUNDLE_SHA256" "$REL_DEPLOY_BUNDLE" | sha256sum -c - >/dev/null )
                  mkdir -p work/app work/deploy
                  tar -xzf "incoming/$REL_ARTIFACT" -C work/app
                  tar -xzf "incoming/$REL_DEPLOY_BUNDLE" -C work/deploy
                '''
                if (!fileExists('work/deploy/project.json')) { error('部署包根目录缺少 project.json') }
                def cfg = readJSON file: 'work/deploy/project.json'
                if (cfg.project != params.PROJECT || cfg.component != params.COMPONENT) { error('部署包里 project.json 的项目/组件与参数不一致') }
                def miniapp = cfg.miniapp
                if (!miniapp || !(miniapp.appid ==~ /wx[0-9a-f]{16}/)) { error('project.json 的 miniapp.appid 不合法（wx 开头，共 18 位）') }
                def credentialId = textOrEmpty(miniapp.credentialId) ?: "miniapp-upload-${params.PROJECT}-${params.COMPONENT}"
                if (!(credentialId ==~ /[A-Za-z0-9][A-Za-z0-9._-]*/)) { error("project.json 的 miniapp.credentialId 不合法: '${credentialId}'") }
                // 上传密钥只在 withCredentials 里以临时文件出现：变量 MINIAPP_UPLOAD_KEY 是文件路径，用完即删。
                withCredentials([file(credentialsId: credentialId, variable: 'MINIAPP_UPLOAD_KEY')]) {
                  timeout(time: UPLOAD_TIMEOUT_MINUTES, unit: 'MINUTES') {
                    sh '''set -eu
                      umask 077
                      node work/framework/scripts/miniapp-upload.mjs \
                        --project-dir work/app \
                        --project-json work/deploy/project.json \
                        --key-file "$MINIAPP_UPLOAD_KEY" \
                        --env "$REL_ENV" \
                        --build "$REL_BUILD" \
                        --version "${REL_VERSION:-}" \
                        --desc "${REL_DESC:-}" \
                        --out work/upload-result.json
                    '''
                  }
                }
                if (!fileExists('work/upload-result.json')) { error('上传脚本没有产出结果文件') }
                def result = readJSON file: 'work/upload-result.json'
                currentBuild.description += " | uploaded appid=${result.appid} robot=${result.robot} version=${result.version}" +
                  " operator=${env.DEPLOY_OPERATOR}"
              } finally {
                sh 'rm -rf work incoming'
              }
            }
          }
        }
      }
    }
  }
}

// readJSON 把 JSON 的 null 读成 JSONNull（真值，toString 是 "null"）：统一归一成空串，
// 再判断“有没有值”。
def textOrEmpty(Object value) {
  if (value == null) { return '' }
  def text = value.toString().trim()
  return text == 'null' ? '' : text
}

def triggerUser() {
  def causes = currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')
  if (!causes) { return '' }
  def id = causes[0].userId
  if (!id) { error('构建由用户触发，但无法确定触发人') }
  return id.toString()
}
