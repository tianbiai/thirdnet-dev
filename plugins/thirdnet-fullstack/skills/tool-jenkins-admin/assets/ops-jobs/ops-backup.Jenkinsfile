// 运维供给 Job：把 JENKINS_HOME 打包到可配置备份目录（权限 600，不作为构建归档）。
// 备份包含 Job 配置、节点/凭据、构建记录、主密钥与 FRAMEWORK_ROOT；恢复演练见 tool-release-maintain。
pipeline {
  agent { label "${env.CONTROLLER_AGENT_LABEL ?: 'built-in'}" }
  parameters {
    string(name: 'BACKUP_DIR', defaultValue: '/var/jenkins_home/backups', description: '控制器上的备份目录（对 Jenkins 进程可写）')
  }
  stages {
    stage('Backup JENKINS_HOME') {
      steps {
        script {
          if (!(params.BACKUP_DIR ==~ /\/[A-Za-z0-9._\/-]+/)) { error('BACKUP_DIR 必须是绝对路径') }
          withEnv(["BACKUP_DIR=${params.BACKUP_DIR}"]) {
            sh '''set -eu
mkdir -p "$BACKUP_DIR"
stamp=$(date +%Y%m%d-%H%M%S)
home="${JENKINS_HOME:-/var/jenkins_home}"
out="$BACKUP_DIR/jenkins-home-$stamp.tar.gz"
tar -czf "$out" -C "$home" .
chmod 600 "$out"
echo "已备份 $home 到 $out"
ls -1t "$BACKUP_DIR"/jenkins-home-*.tar.gz | head -20'''
          }
        }
      }
    }
  }
}
