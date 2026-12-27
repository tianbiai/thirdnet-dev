# AGENTS.md

给读 `AGENTS.md` 的代理（ZCode 等）用。本仓完整的说明在同目录的 `CLAUDE.md`（仓库结构、技能清单、钩子细节、常用命令都在那里）；这里只列每次会话都要照做的规矩，两份不一致时以 `CLAUDE.md` 为准。

## 这是什么仓库

Claude Code / ZCode 插件集合仓库，唯一本地插件在 `plugins/thirdnet-fullstack/`。不是可运行的应用，没有构建系统；产出是技能、子代理与钩子，靠发版断言与单元测试把关。文档与提交说明用中文。

框架仓只用来只读核对，不改、不在里面跑构建。ZCode 上合规门不拦、收尾门不生效（见 `CLAUDE.md`「已知差异」），加载技能与收尾靠自觉。

## 改技能的规矩

- **顺序**：改技能体系结构时「先改 `plugins/thirdnet-fullstack/routing.json` → 再改入口技能与插件 README → 最后改技能」；任务 → 技能、路径 → 必需技能的映射只在 `routing.json` 里改。
- **一条规则只写一处**：是什么归 `framework-guide`，必须怎么用留在模块技能，别处一行指向。
- **不膨胀**：改技能只替换不追加；一轮改动里入口正文合计只减不增，参考文件合计增幅不超过 0.5%；每个技能另有字符数预算（`SKILL_SIZE_BUDGET`）。细节进 `references/`。
- **保持通用**：技能与 `deploy-framework/` 的文本里不出现 IP 字面量、端口、项目名、内部主机名；随框架 / 模板发版变化的事实（规模、耗时、清单计数）不写死。
- 新约定先补发版断言（纯规则在 `scripts/check-layout-rules.mjs`，测试在 `check-layout.test.mjs`），再改正文。

## 发版

改了插件内容就同步版本号：`plugin.json`、入口技能 `metadata.version`、marketplace 条目、插件 README 版本行、仓库根 `CLAUDE.md` 与 `README.md`；动了正文的技能各自升版本（新增章节或规则升 MINOR，其余实质修订升 PATCH）。`CHANGELOG.md` 的首个版本条目须含「### 测试」「### 未验证」两节。提交前跑：

```bash
node scripts/check-layout.mjs
node --test scripts/check-layout.test.mjs scripts/skill-canary.test.mjs plugins/thirdnet-fullstack/hooks/skill-gate.test.mjs "plugins/thirdnet-fullstack/skills/**/*.test.mjs" "deploy-framework/tests/*.test.mjs"
```

改了技能正文或脚本：发版前把金丝雀整套跑一遍（做法见 `docs/金丝雀行为回归.md`；首跑约 270 万 token，额度紧时先看那份文档的「用量参考」）。改了新人手册的章节要重新 build 并跑 `docs/new-hire-manual/tools/` 下的测试，命令见 `CLAUDE.md`「常用命令」。

「发布」= 改版本号 + 写变更记录 + 推到 GitHub main，没有别的发布动作；各机器在插件市场手动刷新更新。

## Git

- 提交或推送前先 `git fetch`：另一台机器也往 `main` 推，本地的 `origin/main` 可能是旧的。
- 在工作分支上提交；推送前先问用户，用户没说推就不推。
- `deploy-framework/` 留在 git 当开发源，由脚本单向镜像到公司 SVN，两边必须一致。
