// 由 tool-jenkins-admin 的 export snapshot / doctor 通过 /scriptText 执行：只读收集 Jenkins 配置快照（不含任何凭据值/密钥）。
// 输出在 BEGIN_SNAPSHOT_JSON 与 END_SNAPSHOT_JSON 之间。
import jenkins.model.Jenkins
import hudson.model.Job
import hudson.model.ParametersDefinitionProperty
import hudson.slaves.EnvironmentVariablesNodeProperty
import com.cloudbees.plugins.credentials.SystemCredentialsProvider
import groovy.json.JsonOutput

def j = Jenkins.get()
def out = [:]
out.jenkinsVersion = Jenkins.VERSION
out.jobs = []
j.getItems(Job.class).each { job ->
  def params = []
  def pdp = job.getProperty(ParametersDefinitionProperty.class)
  if (pdp != null) {
    pdp.getParameterDefinitions().each { p ->
      def defVal = null
      try { if (p.hasProperty('defaultValue')) defVal = String.valueOf(p.defaultValue) } catch (e) {}
      params << [name: p.name, type: p.class.simpleName, defaultValue: defVal]
    }
  }
  def scriptPath = null
  def scmRemote = null
  def credId = null
  try {
    def d = job.hasProperty('definition') ? job.definition : null
    if (d != null) {
      if (d.hasProperty('scriptPath')) scriptPath = String.valueOf(d.scriptPath)
      def scm = d.hasProperty('scm') ? d.scm : null
      if (scm != null && scm.hasProperty('locations')) {
        def locs = scm.locations
        if (locs != null && locs.size() > 0) {
          scmRemote = String.valueOf(locs[0].remote)
          credId = String.valueOf(locs[0].credentialsId)
        }
      }
    }
  } catch (e) {}
  out.jobs << [name: job.name, className: job.class.name, parameters: params, scriptPath: scriptPath, scmRemote: scmRemote, credentialsId: credId]
}
out.nodes = []
j.getComputers().each { c ->
  out.nodes << [name: c.name ?: 'built-in', displayName: String.valueOf(c.displayName), label: String.valueOf(c.node?.labelString ?: ''), numExecutors: c.numExecutors, offline: c.isOffline()]
}
out.plugins = []
j.getPluginManager().getPlugins().findAll { it.isActive() }.each { p ->
  out.plugins << [shortName: p.shortName, version: p.version]
}
out.credentials = SystemCredentialsProvider.getInstance().getCredentials().collect { it.id }
out.authorizationStrategy = j.getAuthorizationStrategy().getClass().getName()
out.roles = []
try {
  def auth = j.getAuthorizationStrategy()
  def rt = Class.forName('com.synopsys.arc.jenkins.plugins.rolestrategy.RoleType')
  ['Global', 'Project'].each { t ->
    try {
      def rmap = auth.getRoleMap(rt.valueOf(t))
      if (rmap != null) {
        // sids：角色成员（USER:<账号> / GROUP:<组>），doctor 用它比对全局名单与角色是否一致
        rmap.getRoles().each { r ->
          def sids = []
          try { sids = rmap.getSidsForRole(r.name)?.collect { String.valueOf(it) } ?: [] } catch (e) {}
          out.roles << [type: t, name: r.name, pattern: String.valueOf(r.pattern), sids: sids]
        }
      }
    } catch (e) {}
  }
} catch (e) {}
out.globals = []
try {
  def props = j.getGlobalNodeProperties().get(EnvironmentVariablesNodeProperty.class)
  if (props != null) {
    // 2.541 的 getEnv() 是 List<EnvironmentContributor>，变量表在 getEnvVars()
    props.getEnvVars().each { k, v -> out.globals << [name: String.valueOf(k), value: String.valueOf(v)] }
  }
} catch (e) {}
def globalMap = out.globals.collectEntries { [it.name, it.value] }
def root = globalMap['FRAMEWORK_ROOT'] ?: '/opt/ci/deploy-framework'
out.frameworkRoot = root
def rootDir = new File(root)
// 可写性只能在控制器上测。Prepare 阶段（写测试门槛证据的那一步）不在控制器上时，控制器上测出的结果说明不了
// 那个节点的情况：记 null（= 未检查），doctor 据此降为告警并提示到该节点验证；false 留给「确实不可写」。
def controllerLabel = String.valueOf(globalMap['CONTROLLER_AGENT_LABEL'] ?: 'built-in').trim() ?: 'built-in'
out.frameworkRootWritable = (controllerLabel == 'built-in') ? rootDir.canWrite() : null
out.frameworkVersions = []
try { rootDir.listFiles()?.findAll { it.isDirectory() && new File(it, 'VERSION').isFile() }?.each { out.frameworkVersions << it.name } } catch (e) {}
// 脚本批准：框架 Pipeline 用到的两类签名是否已批准。沙箱里首次运行后签名才进入待批准列表；这里只读，不批准。
// script-security 插件不存在（或被禁用）时整段跳过，快照里不带这个字段，doctor 也不查。
out.scriptApprovals = null
try {
  def sa = Class.forName('org.jenkinsci.plugins.scriptsecurity.scripts.ScriptApproval').get()
  out.scriptApprovals = [
    pending:  sa.getPendingSignatures().collect { String.valueOf(it.signature) }.sort(),
    approved: sa.getApprovedSignatures().collect { String.valueOf(it) }.sort(),
  ]
} catch (e) {}
def invRoot = new File(globalMap['INVENTORY_ROOT'] ?: "${root}/inventory")
out.inventories = []
try {
  if (invRoot.exists()) invRoot.eachFileRecurse { f -> if (f.isFile() && f.name.endsWith('.json')) out.inventories << f.absolutePath.substring(invRoot.absolutePath.length() + 1) }
} catch (e) {}
def gateRoot = new File(globalMap['GATE_DIR'] ?: "${root}/state/test-gate")
out.gateEvidence = []
try {
  if (gateRoot.exists()) gateRoot.eachFileRecurse { f -> if (f.isFile() && f.name.endsWith('.test-ok')) out.gateEvidence << f.absolutePath.substring(gateRoot.absolutePath.length() + 1) }
} catch (e) {}
println 'BEGIN_SNAPSHOT_JSON'
println JsonOutput.toJson(out)
println 'END_SNAPSHOT_JSON'
