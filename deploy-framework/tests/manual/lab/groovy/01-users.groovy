// 试验台：建用户并生成 API Token。此时授权策略仍是 Unsecured（匿名即管理员），所以万一中途失败也不会被锁在外面；
// 收紧授权在 02-rbac.groovy。输出里 "TOKEN <用户> <令牌>" 一行由 up.sh 收进 .secrets/。
// 这些口令只在本机试验台有效。
import jenkins.model.Jenkins
import hudson.security.HudsonPrivateSecurityRealm
import hudson.model.User
import jenkins.security.ApiTokenProperty

def j = Jenkins.get()
if (!(j.getSecurityRealm() instanceof HudsonPrivateSecurityRealm)) {
  j.setSecurityRealm(new HudsonPrivateSecurityRealm(false, false, null))
}

def mk = { String id, String fullName, String password ->
  def u = User.getOrCreateByIdOrFullName(id)
  u.setFullName(fullName)
  if (u.getProperty(HudsonPrivateSecurityRealm.Details) == null) {
    u.addProperty(HudsonPrivateSecurityRealm.Details.fromPlainPassword(password))
  }
  u.save()
  def p = u.getProperty(ApiTokenProperty)
  if (p == null) { p = new ApiTokenProperty(); u.addProperty(p); u.save() }
  def r = p.tokenStore.generateNewToken("lab")
  println "TOKEN ${id} ${r.plainValue}"
}

mk("admin", "Lab Admin", "lab-admin-pass")
mk("rel-eng", "Release Engineer", "lab-eng-pass")
mk("rel-approver", "Release Approver", "lab-approver-pass")
mk("dev1", "Developer", "lab-dev-pass")
j.save()
println "users created"
