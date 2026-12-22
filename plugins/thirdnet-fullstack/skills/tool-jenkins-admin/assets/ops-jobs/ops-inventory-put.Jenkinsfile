// 运维供给 Job：把环境目标清单写到控制器 FRAMEWORK_ROOT/inventory/<project>/<env>.json（实时读取，不随构建冻结）。
// 清单内容以单行 JSON 通过参数传入（非密钥：目标名、agentLabel、os、可选 root），校验 JSON 合法后写入。
pipeline {
  agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
  parameters {
    string(name: 'PROJECT', defaultValue: '', description: '项目名（小写字母、数字、_、-）')
    string(name: 'ENV', defaultValue: '', description: '环境名（如 test / prod）')
    string(name: 'INVENTORY_CONTENT', defaultValue: '', description: '环境目标清单 JSON（单行，不含密钥）')
  }
  stages {
    stage('Write inventory') {
      steps {
        script {
          if (!(params.PROJECT ==~ /[a-z0-9][a-z0-9_-]*/)) { error("PROJECT 不合法: ${params.PROJECT}") }
          if (!(params.ENV ==~ /[a-z][a-z0-9_-]*/)) { error("ENV 不合法: ${params.ENV}") }
          if (!params.INVENTORY_CONTENT) { error('INVENTORY_CONTENT 必填') }
          def content = params.INVENTORY_CONTENT
          def parsed = readJSON text: content
          if (!parsed.targets) { error('环境目标清单缺少 targets') }
          def root = env.INVENTORY_ROOT ?: "${env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'}/inventory"
          def file = "${root}/${params.PROJECT}/${params.ENV}.json"
          withEnv(["INV_DIR=${root}/${params.PROJECT}"]) {
            sh 'mkdir -p "$INV_DIR"'
          }
          writeFile file: file, text: content.endsWith('\n') ? content : content + '\n'
          echo "已写入环境目标清单 ${file}（${parsed.targets.size()} 个目标）"
        }
      }
    }
  }
}
