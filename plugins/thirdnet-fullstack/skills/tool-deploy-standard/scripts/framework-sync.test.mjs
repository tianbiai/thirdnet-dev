import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SKILL_DIR, '../../../..');
const read = f => fs.readFileSync(f, 'utf8');

const PAIRS = [
  ['assets/templates/project/ci/Jenkinsfile', 'deploy-framework/templates/project/ci/Jenkinsfile'],
  ['assets/templates/project/deploy/project.json', 'deploy-framework/templates/project/deploy/project.json'],
  ['assets/templates/project/deploy/README.md', 'deploy-framework/templates/project/deploy/README.md'],
  ['assets/templates/project/deploy/runtime/docker-compose.yml.example', 'deploy-framework/templates/project/deploy/runtime/docker-compose.yml.example'],
  ['assets/templates/project/config/app.env.example', 'deploy-framework/templates/project/config/app.env.example'],
  ['assets/templates/project/config/config.json.example', 'deploy-framework/templates/project/config/config.json.example'],
  ['assets/templates/inventory/env.json.example', 'deploy-framework/templates/inventory/env.json.example'],
  ['assets/framework/VERSION', 'deploy-framework/VERSION'],
  ['assets/framework/scripts/validate-project-config.mjs', 'deploy-framework/scripts/validate-project-config.mjs'],
  ['assets/framework/scripts/write-release-meta.mjs', 'deploy-framework/scripts/write-release-meta.mjs'],
  ['references/deploy-framework-README.md', 'deploy-framework/README.md'],
  ['references/ops-manual.md', 'docs/发布标准-接入与运维手册.md'],
  ['references/octopus-migration-checklist.md', 'docs/发布标准-Octopus迁移盘点表.md'],
  ['references/design.md', 'docs/superpowers/specs/2026-12-21-通用前后端发布标准-Jenkins替代Octopus-design.md'],
];

test('技能内副本与仓库里的框架 / 文档源文件逐字节一致（源不在时跳过）', () => {
  for (const [copyRel, sourceRel] of PAIRS) {
    const copy = path.join(SKILL_DIR, copyRel);
    const source = path.join(REPO_ROOT, sourceRel);
    assert.ok(fs.existsSync(copy), `副本缺失：${copyRel}`);
    if (!fs.existsSync(source)) continue; // 技能被单独拷出时跳过对比
    assert.equal(read(copy), read(source), `${copyRel} 与 ${sourceRel} 不一致（改框架/文档后请刷新技能副本）`);
  }
});

test('技能 VERSION 与框架 VERSION 一致', () => {
  const fwVersion = path.join(REPO_ROOT, 'deploy-framework/VERSION');
  const skillVersion = read(path.join(SKILL_DIR, 'VERSION')).trim();
  if (fs.existsSync(fwVersion)) assert.equal(skillVersion, read(fwVersion).trim());
  assert.match(skillVersion, /^\d{4}\.\d{2}\.\d+$/);
});
