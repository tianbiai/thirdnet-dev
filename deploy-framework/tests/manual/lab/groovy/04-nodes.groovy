// 试验台：建三个 inbound 节点（build-agent / test-1 / prod-1），已存在则跳过。
// Jenkins 2.541 的 /computer/doCreateItem 拒绝非表单提交，这里用 Groovy 直接建，幂等。
import jenkins.model.Jenkins
import hudson.model.Node
import hudson.slaves.DumbSlave
import hudson.slaves.JNLPLauncher
import hudson.slaves.RetentionStrategy

def j = Jenkins.get()
def specs = [
  [name: 'build-agent', label: 'build'],
  [name: 'test-1', label: 'agent=deploy && target=test-1'],
  [name: 'prod-1', label: 'agent=deploy && target=prod-1'],
]
for (s in specs) {
  if (j.getNode(s.name) != null) {
    println "节点 ${s.name} 已存在"
    continue
  }
  def node = new DumbSlave(s.name, 'deploy-framework lab', '/home/jenkins/agent', '1',
    Node.Mode.NORMAL, s.label, new JNLPLauncher(true), new RetentionStrategy.Always())
  j.addNode(node)
  println "节点 ${s.name} 已创建（label: ${s.label}）"
}
j.save()
