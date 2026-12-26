# 同步与合并检查清单

> 何时读：同步 main→.Proto（门 B）/ 合并 .Proto→main（门 C）/ 合并功能分支→main（门 E）/ 同步 .Proto→功能分支（门 F）前后的预检与冲突处理。
> **提交在确认后由 `tool-svn-release` 执行**——本技能不直接 `svn commit`，合并完成后先出提交计划、用户确认再执行；建原型分支 `svn copy` 经门 A、建原型功能分支 `svn copy` 经门 D、删除已合并的功能分支 `svn delete`（用户确认后）由技能执行，merge 为非提交。

## 合并预检清单（门 B 同步前 / 门 C 合并回前通用）

纪律：合并前两边工作副本都提交到最新；整体合并会把源分支的代码带进目标分支/主干。

- [ ] main 工作副本 `{wcMain}` `svn status` 无输出（已全部提交）
- [ ] 原型分支工作副本 `{wcProto}` `svn status` 无输出（已全部提交）
- [ ] `.Proto` 上废弃实验代码已清理（未被 spec 收录的 `views/` 页面、临时 Mock 数据、console 调试输出、注释死代码、孤儿页面）——双向合并都会保留/带入这些
- [ ] 已与前端协同确认工厂文件（`src/api/modules/**/*.ts`，多端工程含 `manager/`、`app/` 等按端子目录）的合并风险
- [ ] 已确认无他人在另一端并行写同一模块（时序纪律）

预检通过后，触发对应确认门（B 或 C）执行 `svn merge`。

## 功能分支预检清单（门 E 合并主干前 / 门 F 基线回灌前）

并行功能场景专用，在通用预检之上额外确认：

**门 F 前（.Proto → 功能分支）：**
- [ ] `.Proto` 已先经门 B 把最新 main 同步进来（基线要先新鲜，门 F 才能把含已落地功能的基线喂给功能分支）
- [ ] 功能分支工作副本 `{wcProtoFeat}` `svn status` 无输出（已全部提交）
- [ ] 已预警共享脚手架冲突热点：`src/router/index.ts` 路由表、`src/api/modules/index.ts` 工厂注册（后者是带汇总注册文件的工程的布局，模板工程没有这个文件、工厂在各模块文件里）——多功能都改过，门 F 高发冲突

**门 E 前（功能分支 → main）：**
- [ ] 该功能分支已先经门 F 把最新 `.Proto`（含已落地功能）同步进来、共享脚手架冲突已解决（**跳过则门 E 必撞冲突**）
- [ ] `{wcProtoFeat}` 与 `{wcMain}` 两边 `svn status` 无输出
- [ ] 功能分支上废弃实验代码已清理（整体合并会带进 main）
- [ ] 选择性正确：确认本次只合并目标 `{Project}.Proto.{Feature}`，其它功能分支不被带入

预检通过后，触发对应确认门（F 或 E）执行 `svn merge`。

## 合并冲突处理清单（merge 后，双向通用）

`svn merge` 后在目标工作副本执行 `svn status`，按此清单处理：

- [ ] 记录所有冲突标记 `C` 文件
- [ ] 重点检查工厂文件 `src/api/modules/**/*.ts`（双向高发冲突点）
- [ ] **门 F 额外重点**：共享脚手架 `src/router/index.ts`（路由表）、`src/api/modules/index.ts`（工厂注册；仅带汇总注册文件的工程有）——多功能并行时这些文件被各功能分支同时改动，门 F 必查
- [ ] 逐个冲突文件人工解决（本技能不自动改业务代码）
- [ ] 解决后 `svn status` 确认无残留 `C` 标记
- [ ] 提交经 **`tool-svn-release` 在用户确认计划后执行**（本技能不直接提交；提交说明如下）：门 B 后 `sync: 合并 main 进 {Project}.Proto`；门 C 后 `merge: 合并 {Project}.Proto 回 main`；门 E 后 `merge: 合并 {Project}.Proto.{Feature} 回 main`；门 F 后 `sync: 合并 {Project}.Proto 进 {Project}.Proto.{Feature}`
