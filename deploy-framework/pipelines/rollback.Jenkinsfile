// 通用回滚 Pipeline（运维受控框架层）。回滚 = 让一个仍在目标机上的历史构建号重新生效，
// 不重新打包，也不走测试门槛。
//
// 回滚使用目标机上 init-target 安装的运行时（<root>/tools/framework），与本机应急回滚
// （rollback-local）是同一套脚本；它只需要目标机上已有的版本目录，不依赖 Jenkins 的归档。
//
// 必需插件：Pipeline、Lockable Resources、Pipeline Utility Steps（readJSON）
// 值只经环境变量（REL_*）传给目标脚本，sh / powershell 块都是 Groovy 单引号字符串。
//
// 确认人：与发布 Pipeline 同理，input 的 submitter 只认 Jenkins 用户名和安全域里的组，不认角色
//         策略里的角色。prod 回滚的确认人是 Jenkins 全局变量 RELEASE_ENGINEERS 与
//         RELEASE_APPROVERS 两份名单的并集；两份都没配置时 prod 回滚直接失败，不放行。

// 确认等待的上限：超时按“未确认”中止构建。
def CONFIRM_TIMEOUT_MINUTES = 30

properties([
  parameters([
    string(name: 'PROJECT', defaultValue: '', description: '项目名（小写字母、数字、-、_）'),
    string(name: 'COMPONENT', defaultValue: '', description: '组件名'),
    choice(name: 'ENV', choices: ['test', 'prod'], description: '目标环境'),
    string(name: 'BUILD_NUMBER', defaultValue: '', description: '要回滚到的历史构建号'),
    string(name: 'REASON', defaultValue: '', description: '回滚原因（必填）')
  ])
])

pipeline {
  agent none
  stages {
    stage('Prepare') {
      agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
      steps {
        script {
          if (!(params.PROJECT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("PROJECT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.COMPONENT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("COMPONENT 只能是小写字母、数字、'_'、'-'") }
          if (!(params.BUILD_NUMBER ==~ /[1-9][0-9]*/)) { error('BUILD_NUMBER 必须是正整数') }
          if (!params.REASON || !params.REASON.trim()) { error('REASON 必填') }

          env.FRAMEWORK_ROOT = env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'
          def inventoryRoot = env.INVENTORY_ROOT ?: "${env.FRAMEWORK_ROOT}/inventory"
          def inventoryFile = "${inventoryRoot}/${params.PROJECT}/${params.ENV}.json"
          if (!fileExists(inventoryFile)) { error("找不到环境目标清单: ${inventoryFile}") }
          def inventory = readJSON file: inventoryFile
          if (!inventory.targets) { error("环境目标清单没有 targets: ${inventoryFile}") }
          for (def t in inventory.targets) {
            if (!(t.name ==~ /[A-Za-z0-9][A-Za-z0-9._-]*/)) { error("目标名不安全: ${t.name}") }
          }

          env.REL_PROJECT = params.PROJECT
          env.REL_COMPONENT = params.COMPONENT
          env.REL_ENV = params.ENV
          env.REL_BUILD = params.BUILD_NUMBER
          env.REL_REASON = params.REASON.trim()
          env.DEPLOY_TARGETS_JSON = groovy.json.JsonOutput.toJson(inventory.targets)
          env.DEPLOY_OPERATOR = triggerUser() ?: 'jenkins'
          env.DEPLOY_APPROVER = ''
          // 确认人名单（见文件头）。prod 在这里就校验，不要等到挂在确认页上才发现没配。
          env.REL_CONFIRMERS = nameList(((env.RELEASE_ENGINEERS ?: '') + ',' + (env.RELEASE_APPROVERS ?: '')))
          if (params.ENV == 'prod' && !env.REL_CONFIRMERS) {
            error('未配置确认人名单：请在 Jenkins 全局属性里设置 RELEASE_ENGINEERS / RELEASE_APPROVERS（逗号分隔的账号），或用 tool-jenkins-admin 的 roles ensure 写入')
          }
          currentBuild.description = "${params.PROJECT}/${params.COMPONENT} rollback to ${params.BUILD_NUMBER} -> ${params.ENV}"
        }
      }
    }
    stage('Confirm') {
      when { expression { params.ENV == 'prod' } }
      steps {
        script {
          // prod 回滚需要确认，但不强制四眼：故障恢复时允许触发人本人确认（可用 REQUIRES_TWO_PEOPLE 收紧）。
          def approvedBy = ''
          timeout(time: CONFIRM_TIMEOUT_MINUTES, unit: 'MINUTES') {
            def approval = input(
              id: 'ROLLBACK_CONFIRM',
              message: "正式环境回滚确认\n项目/组件: ${params.PROJECT}/${params.COMPONENT}\n目标构建号: ${params.BUILD_NUMBER}\n原因: ${params.REASON}",
              submitter: env.REL_CONFIRMERS,
              submitterParameter: 'APPROVED_BY')
            approvedBy = inputField(approval, 'APPROVED_BY')
          }
          if (!approvedBy) { error('无法获取确认人身份（input 未返回 APPROVED_BY）；拒绝回滚') }
          if (env.REQUIRES_TWO_PEOPLE == 'true' && env.DEPLOY_OPERATOR != 'jenkins' && approvedBy == env.DEPLOY_OPERATOR) {
            error('已开启双人确认：回滚的触发人不能同时是确认人')
          }
          env.DEPLOY_APPROVER = approvedBy
          currentBuild.description += " | confirmedBy=${approvedBy}"
        }
      }
    }
    stage('Rollback') {
      steps {
        script {
          lock(resource: "deploy-${params.PROJECT}-${params.ENV}") {
            def targets = readJSON text: env.DEPLOY_TARGETS_JSON
            for (def t in targets) {
              def name = t.name.toString()
              def nodeLabel = textOrEmpty(t.agentLabel) ?: "agent=deploy && target=${name}"
              node(nodeLabel) {
                stage("Rollback ${name}") {
                  withEnv(["REL_TARGET_ROOT=${textOrEmpty(t.root)}"]) {
                    if ((textOrEmpty(t.os) ?: 'linux') == 'windows') {
                      powershell '''$ErrorActionPreference = 'Stop'
                        $root = if ($env:REL_TARGET_ROOT) { $env:REL_TARGET_ROOT } else { "C:\\Apps\\$env:REL_PROJECT\\$env:REL_ENV" }
                        $arguments = @{
                          Project = $env:REL_PROJECT
                          Component = $env:REL_COMPONENT
                          Env = $env:REL_ENV
                          Build = $env:REL_BUILD
                          Reason = $env:REL_REASON
                          Root = $root
                        }
                        & (Join-Path $root 'tools\\framework\\scripts\\rollback.ps1') @arguments
                        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
                      '''
                    } else {
                      sh '''set -eu
                        root="${REL_TARGET_ROOT:-/opt/apps/$REL_PROJECT/$REL_ENV}"
                        bash "$root/tools/framework/scripts/rollback.sh" \
                          --project "$REL_PROJECT" \
                          --component "$REL_COMPONENT" \
                          --env "$REL_ENV" \
                          --build "$REL_BUILD" \
                          --reason "$REL_REASON" \
                          --root "$root"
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
// 常见的字符，出现别的（比如说明文字、中文逗号）直接失败，不把任意文本带进确认配置。
def nameList(String raw) {
  def names = ((raw ?: '').toString().split('[,\\s]+')).collect { it.trim() }.findAll { it }
  for (def name in names) {
    if (!(name ==~ /[A-Za-z0-9][A-Za-z0-9._@\\-]*/)) { error("确认人名单里有不合法的名称: '${name}'") }
  }
  return names.join(',')
}

// input 的返回值：带参数时是 Map；只有一个条目时 Jenkins 会把它解包成值本身（无参数、只带
// submitterParameter 的 input 返回的就是确认人的用户名）。这里统一按字段名取值。
def inputField(Object value, String name) {
  if (value == null) { return '' }
  if (value instanceof Map) {
    def v = value[name]
    return v == null ? '' : v.toString().trim()
  }
  return name == 'APPROVED_BY' ? value.toString().trim() : ''
}

def triggerUser() {
  def causes = currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')
  if (!causes) { return '' }
  def id = causes[0].userId
  if (!id) { error('构建由用户触发，但无法确定触发人') }
  return id.toString()
}
