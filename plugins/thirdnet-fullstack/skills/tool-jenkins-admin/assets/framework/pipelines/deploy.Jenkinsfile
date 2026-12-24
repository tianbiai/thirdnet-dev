// 通用部署 Pipeline（运维受控框架层，由 Jenkins / 运维管理员维护）
//
// 必需插件：Pipeline、Copy Artifact、Lockable Resources、Pipeline Utility Steps（readJSON）、
//           Role-based Authorization Strategy
// 脚本批准：currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')、
//           groovy.json.JsonOutput.toJson
//           （非管理员编写、脚本安全开启时需要在“脚本批准”里放行）
//
// 安全约定：Jenkins 参数与 release.json 里的值只经环境变量（REL_* / DEPLOY_*）传给目标脚本，
//           从不拼进 shell / PowerShell 文本——所以下面每个 sh / powershell 块都是 Groovy
//           单引号字符串（不插值），脚本里读到的 $REL_X / $env:REL_X 是目标进程的环境变量。
//
// 框架版本：release.json.frameworkVersion 由构建钉死。本 Pipeline 从 FRAMEWORK_ROOT 取该版本
//           的框架脚本，随制品一起下发到目标节点执行；不依赖目标机上“碰巧装着”的版本。
//
// 测试门槛：证据是 GATE_DIR/<project>/<component>/<build>.test-ok（成功的 test 部署留下）。环境无关
//           制品认同一构建号；构建时配置的前端（buildEnv=prod，test/prod 是同一源码的两个构建号）
//           认“分支 + SVN 修订号相同”的那条证据。环境清单顶层登记 testGateWaiver（原因，运维批准）
//           的项目视为通过。都不满足才需要 SKIP_TEST_GATE 紧急通道。
//
// 审批人：input 的 submitter 只认 Jenkins 用户名和安全域里的组，不认角色策略（Role-based
//         Authorization Strategy）里的角色。所以正式发布的审批人是 Jenkins 全局变量 RELEASE_APPROVERS
//         里的名单（逗号分隔的账号；内置用户库下由运维维护，接了 LDAP/AD 时可以填组名）。
//         名单没配置时 prod 部署直接失败，不放行。角色仍然用来控制谁能打开、触发这些 Job。
//         默认要求四眼（审批人 ≠ 本次触发人）。可选的自审白名单：在 Jenkins 全局变量
//         ALLOW_SELF_APPROVE_PROJECTS 里列出项目名（逗号分隔），列出的项目允许发布与审核为同一人
//         （仍保留人工点批准这一步，且审批人必须在 RELEASE_APPROVERS 里）；未列入的项目默认四眼不变。
//         2026-12-24 按 AI-Q 用户要求加入（内网小型项目流程简化），保持默认关闭以不影响其它项目。
//
// 目标清单：TARGETS 留空 = 环境清单里全部目标；填了就必须都是该环境清单里的名字，否则在动目标机前拒绝。

// 审批等待的上限：超时按“未批准”中止构建，遗忘的审批不会一直挂着。
def APPROVAL_TIMEOUT_HOURS = 2
def CONFIRM_TIMEOUT_MINUTES = 30

properties([
  parameters([
    string(name: 'PROJECT', defaultValue: '', description: '项目名（小写字母、数字、-、_）'),
    string(name: 'COMPONENT', defaultValue: '', description: '组件名'),
    choice(name: 'ENV', choices: ['test', 'prod'], description: '目标环境'),
    string(name: 'BUILD_NUMBER', defaultValue: '', description: '构建 Job 的构建号；环境无关制品在 test/prod 之间晋升用同一构建号'),
    string(name: 'TARGETS', defaultValue: '', description: '可选：逗号分隔的目标名；留空表示该环境全部目标'),
    string(name: 'REMARK', defaultValue: '', description: '备注'),
    booleanParam(name: 'SKIP_TEST_GATE', defaultValue: false, description: '仅紧急情况：跳过测试门槛校验（由审批人填写原因确认，并写入构建描述与目标历史）')
  ])
])

pipeline {
  agent none
  stages {
    // 控制器一侧（FRAMEWORK_ROOT 所在的节点）：取归档、核对元数据与框架版本、读环境目标清单。
    stage('Prepare') {
      agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
      steps {
        script {
          if (!(params.PROJECT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("PROJECT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.COMPONENT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("COMPONENT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.BUILD_NUMBER ==~ /[1-9][0-9]*/)) { error('BUILD_NUMBER 必须是正整数') }
          def buildNumber = params.BUILD_NUMBER

          env.FRAMEWORK_ROOT = env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'
          env.GATE_DIR = env.GATE_DIR ?: "${env.FRAMEWORK_ROOT}/state/test-gate"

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
          // readJSON 把 JSON 的 null 读成 JSONNull（真值），先归一成空串再判断“有没有值”。
          def buildEnv = textOrEmpty(release.buildEnv)
          if (buildEnv && buildEnv != params.ENV) {
            error("构建时配置的前端 buildEnv=${buildEnv} 不能部署到 ENV=${params.ENV}（需按目标环境分别构建）")
          }

          def fwVersion = release.frameworkVersion
          if (!(fwVersion ==~ /\d{4}\.\d{2}\.\d+/)) { error("release.json 的 frameworkVersion 不合法: ${fwVersion}") }
          def fwDir = "${env.FRAMEWORK_ROOT}/${fwVersion}"
          def versionFile = "${fwDir}/VERSION"
          if (!fileExists(versionFile)) { error("框架版本 ${fwVersion} 不在 ${env.FRAMEWORK_ROOT} 下；请先安装该版本（旧版本标签必须保留）") }
          if (readFile(versionFile).trim() != fwVersion) { error("框架目录 ${fwDir} 的 VERSION 与 ${fwVersion} 不一致") }
          dir(fwDir) { stash name: 'deploy-framework', includes: 'VERSION,scripts/**' }
          stash name: 'deploy-input', includes: 'incoming/**'

          def inventoryRoot = env.INVENTORY_ROOT ?: "${env.FRAMEWORK_ROOT}/inventory"
          def inventoryFile = "${inventoryRoot}/${params.PROJECT}/${params.ENV}.json"
          if (!fileExists(inventoryFile)) { error("找不到环境目标清单: ${inventoryFile}") }
          def inventory = readJSON file: inventoryFile
          if (!inventory.targets) { error("环境目标清单没有 targets: ${inventoryFile}") }
          def wanted = params.TARGETS ? params.TARGETS.split(',').collect { it.trim() }.findAll { it } : []
          if (!wanted.isEmpty()) {
            def known = inventory.targets.collect { it.name.toString() }
            def unknown = wanted.findAll { !known.contains(it) }
            if (unknown) { error("TARGETS 中的目标不在 ${params.ENV} 环境清单: ${unknown.join(', ')}") }
          }
          def targets = inventory.targets.findAll { wanted.isEmpty() || wanted.contains(it.name) }
          if (!targets) { error("没有匹配的部署目标: ${params.TARGETS ?: '全部'}") }
          for (def t in targets) {
            if (!(t.name ==~ /[A-Za-z0-9][A-Za-z0-9._-]*/)) { error("目标名不安全: ${t.name}") }
          }

          env.REL_PROJECT = params.PROJECT
          env.REL_COMPONENT = params.COMPONENT
          env.REL_ENV = params.ENV
          env.REL_BUILD = buildNumber
          env.REL_ARTIFACT = release.artifact
          env.REL_DEPLOY_BUNDLE = release.deployBundle
          env.DEPLOY_TARGETS_JSON = groovy.json.JsonOutput.toJson(targets)
          env.DEPLOY_OPERATOR = triggerUser() ?: 'jenkins'
          env.DEPLOY_APPROVER = ''
          env.DEPLOY_REMARK = params.REMARK ?: ''

          // 审批人名单（见文件头）。prod 在这里就校验，不要等到挂在审批页上才发现没配。
          env.REL_APPROVERS = nameList(env.RELEASE_APPROVERS)
          if (params.ENV == 'prod' && !env.REL_APPROVERS) {
            error('未配置审批人名单：请在 Jenkins 全局属性里设置 RELEASE_APPROVERS（逗号分隔的账号），或用 tool-jenkins-admin 的 roles ensure 写入')
          }
          // 允许自审的项目白名单：默认空字符串，不在名单里的项目全部强制四眼
          env.SELF_APPROVE_PROJECTS = nameList(env.ALLOW_SELF_APPROVE_PROJECTS ?: '')

          // 版本的源码身份：分支 + SVN 修订号。测试门槛靠它认“同一段源码”的 test 证据。
          env.REL_SVN_REVISION = release.svnRevision.toString()
          env.REL_BRANCH = textOrEmpty(release.branch).replaceAll(/[\r\n]+/, ' ')

          // 测试门槛的证据：一次成功的 test 部署会在 GATE_DIR/<project>/<component>/ 留下 <build>.test-ok
          // （见最后一个阶段）。环境无关制品认同一构建号。构建时配置的前端（buildEnv=prod）在 test 和 prod
          // 是同一源码的两个构建号，所以改认“分支 + 修订号都相同”的那条 test 证据。
          def gateDir = "${env.GATE_DIR}/${params.PROJECT}/${params.COMPONENT}"
          def gatePassed = fileExists("${gateDir}/${buildNumber}.test-ok")
          def gateSource = gatePassed ? "build ${buildNumber}" : ''
          if (!gatePassed && buildEnv == 'prod' && env.REL_BRANCH && env.REL_SVN_REVISION && fileExists(gateDir)) {
            dir(gateDir) {
              for (def f in findFiles(glob: '*.test-ok')) {
                def evidence = readFile(file: f.path)
                if (evidenceField(evidence, 'branch') == env.REL_BRANCH && evidenceField(evidence, 'svnRevision') == env.REL_SVN_REVISION) {
                  gatePassed = true
                  gateSource = "test build ${f.name.replace('.test-ok', '')} (${env.REL_BRANCH}@${env.REL_SVN_REVISION})"
                  break
                }
              }
            }
          }
          // 没有测试环境的项目：运维在环境清单顶层登记 testGateWaiver（原因），视为通过；审批人仍要审批。
          def waiver = textOrEmpty(inventory.testGateWaiver).replaceAll(/[\r\n]+/, ' ')
          if (!gatePassed && waiver) {
            gatePassed = true
            gateSource = "testGateWaiver: ${waiver}"
          }
          env.TEST_GATE_PASSED = gatePassed.toString()
          env.TEST_GATE_SOURCE = gateSource

          currentBuild.description = "${params.PROJECT}/${params.COMPONENT} build ${buildNumber} -> ${params.ENV}" +
            " rev=${release.svnRevision} fw=${fwVersion} targets=${targets.collect { it.name }.join(',')}"
        }
      }
    }
    stage('Approve') {
      when { expression { params.ENV == 'prod' } }
      steps {
        script {
          def skipReason = ''
          def skippedBy = ''
          if (env.TEST_GATE_PASSED != 'true' && !(params.SKIP_TEST_GATE == true)) {
            error("testGate 未通过：构建 ${params.BUILD_NUMBER} 没有成功的 test 部署记录；请先部署 test，或由审批人用 SKIP_TEST_GATE 走紧急通道")
          }
          if (env.TEST_GATE_PASSED != 'true') {
            // 紧急通道同样只对审批人开放；谁跳过的、为什么，都写进构建描述和目标机历史。
            def skip = null
            timeout(time: CONFIRM_TIMEOUT_MINUTES, unit: 'MINUTES') {
              skip = input(
                id: 'SKIP_TEST_GATE',
                message: "紧急跳过测试门槛\n项目/组件: ${params.PROJECT}/${params.COMPONENT}\n构建号: ${params.BUILD_NUMBER}\n请填写跳过原因（必填）",
                submitter: env.REL_APPROVERS,
                submitterParameter: 'SKIPPED_BY',
                parameters: [text(name: 'SKIP_REASON', defaultValue: '', description: '跳过测试门槛的原因（必填）')])
            }
            skipReason = inputField(skip, 'SKIP_REASON')
            skippedBy = inputField(skip, 'SKIPPED_BY')
            if (!skipReason) { error('SKIP_TEST_GATE=true 时必须填写原因') }
            if (!skippedBy) { error('无法获取跳过人身份（input 未返回 SKIPPED_BY）；拒绝发布') }
          }
          // 审批人身份由 input 的 submitterParameter 返回（Jenkins 官方机制）。
          def approvedBy = ''
          timeout(time: APPROVAL_TIMEOUT_HOURS, unit: 'HOURS') {
            def approval = input(
              id: 'PROD_APPROVAL',
              message: "正式环境发布审批\n项目/组件: ${params.PROJECT}/${params.COMPONENT}\n构建号: ${params.BUILD_NUMBER}\n目标: ${env.REL_ENV}\n备注: ${params.REMARK}\ntestGate: ${env.TEST_GATE_PASSED == 'true' ? "passed (${env.TEST_GATE_SOURCE})" : 'skipped'}",
              submitter: env.REL_APPROVERS,
              submitterParameter: 'APPROVED_BY',
              parameters: [string(name: 'APPROVAL_REASON', defaultValue: '', description: '审批说明')])
            approvedBy = inputField(approval, 'APPROVED_BY')
          }
          if (!approvedBy) { error('无法获取审批人身份（input 未返回 APPROVED_BY）；为满足审批约束拒绝发布') }
          def selfApproveProject = (env.SELF_APPROVE_PROJECTS ?: '').split(',').findAll { it }.contains(params.PROJECT)
          if (env.DEPLOY_OPERATOR != 'jenkins' && approvedBy == env.DEPLOY_OPERATOR && !selfApproveProject) {
            error("四眼原则：正式发布的触发人（${env.DEPLOY_OPERATOR}）不能同时是审批人（该项目不在 ALLOW_SELF_APPROVE_PROJECTS 白名单中）")
          }
          def selfApproved = (env.DEPLOY_OPERATOR != 'jenkins' && approvedBy == env.DEPLOY_OPERATOR)
          if (selfApproved) {
            echo "自审说明：项目 ${params.PROJECT} 在白名单 ALLOW_SELF_APPROVE_PROJECTS 中，本次发布由 ${env.DEPLOY_OPERATOR} 触发并自审"
          }
          env.DEPLOY_APPROVER = approvedBy
          if (skipReason) {
            env.DEPLOY_REMARK = "(testGateSkipped by ${skippedBy}: ${skipReason}) ${env.DEPLOY_REMARK}".trim()
          }
          currentBuild.description += " | approvedBy=${approvedBy}" + (selfApproved ? "(self-approved)" : '') +
            (skipReason ? " | testGateSkipped by ${skippedBy}: ${skipReason.replaceAll(/[\r\n]+/, ' ')}" : '')
        }
      }
    }
    stage('Deploy') {
      steps {
        script {
          lock(resource: "deploy-${params.PROJECT}-${params.ENV}") {
            // 逐台顺序发布：任一目标失败即停止后面的目标；失败的目标已由目标脚本回滚到上一版。
            def targets = readJSON text: env.DEPLOY_TARGETS_JSON
            for (def t in targets) {
              def name = t.name.toString()
              def nodeLabel = textOrEmpty(t.agentLabel) ?: "agent=deploy && target=${name}"
              node(nodeLabel) {
                stage("Deploy ${name}") {
                  unstash 'deploy-input'
                  dir('work/framework') { unstash 'deploy-framework' }
                  withEnv(["REL_TARGET_ROOT=${textOrEmpty(t.root)}"]) {
                    if ((textOrEmpty(t.os) ?: 'linux') == 'windows') {
                      powershell '''$ErrorActionPreference = 'Stop'
                        $arguments = @{
                          Project = $env:REL_PROJECT
                          Component = $env:REL_COMPONENT
                          Env = $env:REL_ENV
                          Build = $env:REL_BUILD
                          Artifact = Join-Path $env:WORKSPACE "incoming\\$env:REL_ARTIFACT"
                          ReleaseJson = Join-Path $env:WORKSPACE "incoming\\release-$env:REL_BUILD.json"
                          DeployBundle = Join-Path $env:WORKSPACE "incoming\\$env:REL_DEPLOY_BUNDLE"
                        }
                        if ($env:REL_TARGET_ROOT) { $arguments.Root = $env:REL_TARGET_ROOT }
                        & (Join-Path $env:WORKSPACE 'work\\framework\\scripts\\deploy.ps1') @arguments
                        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
                      '''
                    } else {
                      sh '''set -eu
                        bash work/framework/scripts/deploy.sh \
                          --project "$REL_PROJECT" \
                          --component "$REL_COMPONENT" \
                          --env "$REL_ENV" \
                          --build "$REL_BUILD" \
                          --artifact "incoming/$REL_ARTIFACT" \
                          --release-json "incoming/release-$REL_BUILD.json" \
                          --deploy-bundle "incoming/$REL_DEPLOY_BUNDLE" \
                          ${REL_TARGET_ROOT:+--root "$REL_TARGET_ROOT"}
                      '''
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    // 一次成功的 test 部署在这里留下证据；prod 的测试门槛只认这个文件。
    stage('Record test evidence') {
      when { expression { params.ENV == 'test' } }
      agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
      steps {
        script {
          // 证据里带上源码身份（分支 + 修订号）：构建时配置前端的 prod 构建按它认这条证据。
          def gateFile = "${env.GATE_DIR}/${params.PROJECT}/${params.COMPONENT}/${params.BUILD_NUMBER}.test-ok"
          writeFile file: gateFile, text: "build=${env.BUILD_TAG}\nurl=${env.BUILD_URL}\noperator=${env.DEPLOY_OPERATOR}\nbranch=${env.REL_BRANCH}\nsvnRevision=${env.REL_SVN_REVISION}\n"
        }
      }
    }
  }
}

// readJSON 把 JSON 的 null 读成 JSONNull（真值，toString 是 "null"）：统一归一成空串，
// 再判断“有没有值”。清单里显式写了 null 的字段不会被当成有值。
def textOrEmpty(Object value) {
  if (value == null) { return '' }
  def text = value.toString().trim()
  return text == 'null' ? '' : text
}

// 把全局变量里的名单整理成 input 的 submitter 用的形式：去掉空白，逗号分隔。只接受用户名和组名
// 常见的字符，出现别的（比如说明文字、中文逗号）直接失败，不把任意文本带进审批配置。
def nameList(String raw) {
  def names = ((raw ?: '').toString().split('[,\\s]+')).collect { it.trim() }.findAll { it }
  for (def name in names) {
    if (!(name ==~ /[A-Za-z0-9][A-Za-z0-9._@\\-]*/)) { error("审批人名单里有不合法的名称: '${name}'") }
  }
  return names.join(',')
}

// input 的返回值：带参数时是 Map；只有一个条目时 Jenkins 会把它解包成值本身（无参数、只带
// submitterParameter 的 input 返回的就是审批人的用户名）。这里统一按字段名取值。
def inputField(Object value, String name) {
  if (value == null) { return '' }
  if (value instanceof Map) {
    def v = value[name]
    return v == null ? '' : v.toString().trim()
  }
  return (name == 'APPROVED_BY' || name == 'SKIPPED_BY') ? value.toString().trim() : ''
}

// 从 test 证据文件（每行“键=值”）里取一个字段；没有这一行时返回空串（按“证据不足”处理，不放行）。
def evidenceField(String text, String name) {
  for (def line in text.split('\n')) {
    def trimmed = line.trim()
    if (trimmed.startsWith(name + '=')) { return trimmed.substring(name.length() + 1) }
  }
  return ''
}

// 本次构建的触发人：取自构建原因里的 UserIdCause。定时、SCM 等自动触发没有用户原因，返回空串；
// 有用户原因却取不到用户 ID 时直接失败（宁可不放行，也不让四眼校验静默失效）。
def triggerUser() {
  def causes = currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')
  if (!causes) { return '' }
  def id = causes[0].userId
  if (!id) { error('构建由用户触发，但无法确定触发人；为满足四眼原则拒绝发布') }
  return id.toString()
}
