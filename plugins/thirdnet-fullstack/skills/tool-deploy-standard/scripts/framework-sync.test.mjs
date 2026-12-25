import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SKILL_DIR, '../../../..');
const FRAMEWORK_DIR = path.join(REPO_ROOT, 'deploy-framework');
const read = f => fs.readFileSync(f, 'utf8');

// [技能里的副本, 仓库里的源]。部署 / 回滚 / 上传 Pipeline 与第二份框架版本号的副本在 tool-jenkins-admin。
const PAIRS = [
  ['assets/templates/project/ci/Jenkinsfile', 'deploy-framework/templates/project/ci/Jenkinsfile'],
  ['assets/templates/project/deploy/project.json', 'deploy-framework/templates/project/deploy/project.json'],
  ['assets/templates/project/deploy/README.md', 'deploy-framework/templates/project/deploy/README.md'],
  ['assets/templates/project/deploy/runtime/docker-compose.yml.example', 'deploy-framework/templates/project/deploy/runtime/docker-compose.yml.example'],
  ['assets/templates/project/config/app.env.example', 'deploy-framework/templates/project/config/app.env.example'],
  ['assets/templates/project/config/config.json.example', 'deploy-framework/templates/project/config/config.json.example'],
  ['assets/templates/inventory/env.json.example', 'deploy-framework/templates/inventory/env.json.example'],
  ['assets/framework/VERSION', 'deploy-framework/VERSION'],
  // 技能根的 VERSION 是 scaffold 给新项目默认钉的版本（scaffold.mjs 读它）：也要与框架逐字节一致。
  // 4.3.1 刷新副本时它不在表里被漏掉，靠下面第二条测试才兜住——进表，刷新漏了就在逐字节比对里报出来。
  ['VERSION', 'deploy-framework/VERSION'],
  ['assets/framework/scripts/validate-project-config.mjs', 'deploy-framework/scripts/validate-project-config.mjs'],
  ['assets/framework/scripts/write-release-meta.mjs', 'deploy-framework/scripts/write-release-meta.mjs'],
  ['references/deploy-framework-README.md', 'deploy-framework/README.md'],
  ['references/ops-manual.md', 'docs/发布标准-接入与运维手册.md'],
  ['references/octopus-migration-checklist.md', 'docs/发布标准-Octopus迁移盘点表.md'],
  ['references/design.md', 'docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md'],
  ['../tool-jenkins-admin/assets/framework/VERSION', 'deploy-framework/VERSION'],
  ['../tool-jenkins-admin/assets/framework/pipelines/deploy.Jenkinsfile', 'deploy-framework/pipelines/deploy.Jenkinsfile'],
  ['../tool-jenkins-admin/assets/framework/pipelines/rollback.Jenkinsfile', 'deploy-framework/pipelines/rollback.Jenkinsfile'],
  ['../tool-jenkins-admin/assets/framework/pipelines/upload.Jenkinsfile', 'deploy-framework/pipelines/upload.Jenkinsfile'],
];

// 框架目录在仓库里时每一对的源都必须在。以前源缺了就逐对静默跳过，副本和源悄悄走样也没人发现；
// 现在只有技能被单独拷出（框架目录整体不在）时才跳过，并留一条诊断。
function frameworkInRepo(t) {
  if (fs.existsSync(path.join(FRAMEWORK_DIR, 'VERSION'))) return true;
  t.diagnostic('技能被单独拷出：仓库里没有 deploy-framework/，跳过副本对比');
  return false;
}

test('技能内副本与仓库里的框架 / 文档源文件逐字节一致（框架目录不在时跳过）', t => {
  if (!frameworkInRepo(t)) return;
  for (const [copyRel, sourceRel] of PAIRS) {
    const copy = path.join(SKILL_DIR, copyRel);
    const source = path.join(REPO_ROOT, sourceRel);
    assert.ok(fs.existsSync(copy), `副本缺失：${copyRel}`);
    assert.ok(fs.existsSync(source), `源文件缺失：${sourceRel}`);
    assert.equal(read(copy), read(source), `${copyRel} 与 ${sourceRel} 不一致（改框架/文档后请刷新技能副本）`);
  }
});

test('技能里的三处 VERSION 互相一致，且与框架 VERSION 一致', () => {
  const files = {
    'tool-deploy-standard/VERSION': path.join(SKILL_DIR, 'VERSION'),
    'tool-deploy-standard/assets/framework/VERSION': path.join(SKILL_DIR, 'assets/framework/VERSION'),
    'tool-jenkins-admin/assets/framework/VERSION': path.join(SKILL_DIR, '../tool-jenkins-admin/assets/framework/VERSION'),
  };
  const versions = Object.fromEntries(Object.entries(files).map(([name, f]) => [name, read(f).trim()]));
  for (const [name, version] of Object.entries(versions)) {
    assert.match(version, /^\d{4}\.\d{2}\.\d+$/, `${name} 的格式不对`);
    assert.equal(version, versions['tool-deploy-standard/VERSION'], `${name} 与 tool-deploy-standard/VERSION 不一致`);
  }
  const fwVersion = path.join(FRAMEWORK_DIR, 'VERSION');
  if (fs.existsSync(fwVersion)) assert.equal(versions['tool-deploy-standard/VERSION'], read(fwVersion).trim());
});
