// 试验台：切到 Role-based Authorization Strategy。角色按运维手册 2.6 建立：
// developers 只能构建；test-deployers 可发 test；release-engineers 可触发 test/prod 与回滚；release-approvers 审批 prod。
// global 角色 admin 给 admin 用户；authenticated 只有 Overall/Read（否则登录后什么都看不到）。
// 新版 role-strategy 的 addRole/assignRole 在策略上是 private，这里经 getRoleMap(RoleType) 拿到 RoleMap 直接操作。
import jenkins.model.Jenkins
import hudson.model.Item
import hudson.security.Permission
import com.michelin.cio.hudson.plugins.rolestrategy.RoleBasedAuthorizationStrategy
import com.michelin.cio.hudson.plugins.rolestrategy.Role
import com.synopsys.arc.jenkins.plugins.rolestrategy.RoleType
import com.michelin.cio.hudson.plugins.rolestrategy.PermissionEntry

def j = Jenkins.get()
def roleCtor = Role.class.getDeclaredConstructor(String.class, String.class, Set.class)
roleCtor.setAccessible(true)
def mkRole = { String name, String pattern, Collection perms ->
  roleCtor.newInstance(name, pattern, new HashSet<Permission>(perms))
}

def strategy = new RoleBasedAuthorizationStrategy()
def global = strategy.getRoleMap(RoleType.Global)
def project = strategy.getRoleMap(RoleType.Project)

def adminRole = mkRole("admin", ".*", Permission.getAll())
global.addRole(adminRole)
global.assignRole(adminRole, PermissionEntry.user("admin"))

def readRole = mkRole("read", ".*", [Jenkins.READ])
global.addRole(readRole)
global.assignRole(readRole, PermissionEntry.group("authenticated"))

def devRole = mkRole("developers", ".*-build", [Item.DISCOVER, Item.READ, Item.BUILD, Item.CANCEL])
project.addRole(devRole)
project.assignRole(devRole, PermissionEntry.user("dev1"))

def testRole = mkRole("test-deployers", ".*-deploy", [Item.DISCOVER, Item.READ, Item.BUILD])
project.addRole(testRole)

def engRole = mkRole("release-engineers", ".*", [Item.DISCOVER, Item.READ, Item.BUILD, Item.CANCEL])
project.addRole(engRole)
project.assignRole(engRole, PermissionEntry.user("rel-eng"))

def approverRole = mkRole("release-approvers", ".*", [Item.DISCOVER, Item.READ])
project.addRole(approverRole)
project.assignRole(approverRole, PermissionEntry.user("rel-approver"))

j.setAuthorizationStrategy(strategy)
j.save()
println "authorization strategy: " + j.getAuthorizationStrategy().getClass().getName()
