// 试验台：控制器侧配置。框架的 Prepare 阶段与供给 Job 默认跑在 built-in，所以控制器至少要有 1 个执行器；
// FRAMEWORK_ROOT 用框架默认值 /opt/ci/deploy-framework（目录由 up.sh 在容器里建好并交给 jenkins 用户）。
import jenkins.model.Jenkins
import jenkins.model.JenkinsLocationConfiguration

def j = Jenkins.get()
println "numExecutors before: " + j.getNumExecutors()
j.setNumExecutors(1)
JenkinsLocationConfiguration.get().setUrl("http://127.0.0.1:18080/")
j.save()
println "numExecutors after: " + j.getNumExecutors()
println "rootUrl: " + JenkinsLocationConfiguration.get().getUrl()
