// 运维只读巡检 Job：输出控制器 FRAMEWORK_ROOT 的版本目录、清单与测试门槛证据，供 tool-release-maintain 巡检读取。
// 不做任何写入；输出是若干 KEY=VALUE 行，便于解析。
pipeline {
  agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
  stages {
    stage('Inspect FRAMEWORK_ROOT') {
      steps {
        script {
          def root = env.FRAMEWORK_ROOT ?: '/opt/ci/deploy-framework'
          echo "FRAMEWORK_ROOT=${root}"
          withEnv(["FRAMEWORK_ROOT=${root}"]) {
            sh '''set -eu
echo "FRAMEWORK_ROOT_WRITABLE=$([ -w "$FRAMEWORK_ROOT" ] && echo true || echo false)"
printf 'FRAMEWORK_VERSIONS='
find "$FRAMEWORK_ROOT" -maxdepth 2 -name VERSION -type f 2>/dev/null | while IFS= read -r f; do basename "$(dirname "$f")"; done | sort | paste -sd, -
printf 'INVENTORY_FILES='
find "$FRAMEWORK_ROOT/inventory" -type f -name "*.json" 2>/dev/null | sort | paste -sd, -
printf 'GATE_FILES='
find "$FRAMEWORK_ROOT/state/test-gate" -type f -name "*.test-ok" 2>/dev/null | sort | paste -sd, -'''
          }
        }
      }
    }
  }
}
