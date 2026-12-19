# -*- coding: utf-8 -*-
"""build.py 的单元测试：在临时目录里照契约生成干净树，验证八项自检行为。只依赖标准库。

另有一项直接检查真实章节源码：不得残留插件 4.0.0 改名前的旧技能名。
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(TOOLS_DIR, "build.py")
CONTRACT = os.path.join(TOOLS_DIR, "contract.json")
CHAPTERS_DIR = os.path.join(TOOLS_DIR, os.pardir, "chapters")

# 插件 4.0.0 改名前的 23 个旧技能名（入口 thirdnet-fullstack 没改名，不在其中）
OLD_SKILL_NAMES = [
    "net-microservice-generator", "backend-workflow", "frontend-workflow", "net-api-developer",
    "net-efcore-developer", "net-auth", "net-cache-use", "net-background-job", "net-enum-dict",
    "admin-template-setup", "uniapp-template-setup", "api-typescript-spec", "vue-enum-dict",
    "design-apple", "fullstack-review", "e2e-testing", "thirdnet-doc-generator",
    "thirdnet-template-upgrade", "proto-workflow", "thirdnet-mcp-setup", "token-usage-analysis",
    "md-to-word", "thirdnet-digital-twin",
]
# 前后边界保证 tool-md-to-word 里的 md-to-word 不被误报
OLD_NAME_RE = re.compile(
    r"(?<![A-Za-z0-9_-])(?:%s)(?![A-Za-z0-9_-])" % "|".join(sorted(OLD_SKILL_NAMES, key=len, reverse=True)))
# 手册自己的更新记录行：首列是手册版本号、次列是日期（历史行保留当时的技能名）
CHANGELOG_ROW_RE = re.compile(r"^\s*\|\s*\d+(?:\.\d+)*\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|")

# 章节里的截图占位统一格式（与 README/计划一致）
PLACEHOLDER_FMT = "> 📷 待截图 {sid}：文件 `{path}`。画面：x"
IMAGE_FMT = "![x]({path})"


def make_tree(tmp):
    """照契约生成一棵能通过构建的干净树。"""
    os.makedirs(os.path.join(tmp, "chapters"), exist_ok=True)
    os.makedirs(os.path.join(tmp, "tools"), exist_ok=True)
    with open(CONTRACT, encoding="utf-8") as fh:
        contract = json.load(fh)
    with open(os.path.join(tmp, "tools", "contract.json"), "w", encoding="utf-8") as fh:
        json.dump(contract, fh, ensure_ascii=False, indent=2)
    for chapter in contract["chapters"]:
        lines = ["# " + chapter.split("-", 1)[1][:-3]]
        for pid in contract["chapter_prompts"].get(chapter, []):
            lines.extend(contract["prompts"][pid].split("\n"))
        for s in contract["required_strings"].get(chapter, []):
            lines.append(s)
        if chapter == "15-附录.md":
            lines.extend(contract["faq_titles"])
        with open(os.path.join(tmp, "chapters", chapter), "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    checklist = "\n".join(contract["required_strings"].get("截图清单.md", []))
    with open(os.path.join(tmp, "截图清单.md"), "w", encoding="utf-8") as fh:
        fh.write(checklist + "\n")


def run_build(tmp, *args):
    return subprocess.run(
        [sys.executable, BUILD, "--root", tmp, *args],
        capture_output=True, text=True, encoding="utf-8",
    )


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        make_tree(self.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def chapter_path(self, name):
        return os.path.join(self.tmp, "chapters", name)

    def read(self, path):
        with open(path, encoding="utf-8") as fh:
            return fh.read()

    def write(self, path, text):
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    def test_clean_tree_passes(self):
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(r.stdout.startswith("[OK]"), r.stdout)

    def test_merge_follows_filename_order(self):
        p1 = self.chapter_path("01-准备.md")
        p2 = self.chapter_path("02-建项.md")
        self.write(p1, self.read(p1) + "甲\n")
        self.write(p2, self.read(p2) + "乙\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        doc = self.read(os.path.join(self.tmp, "新手上路操作手册.md"))
        self.assertLess(doc.index("甲"), doc.index("乙"))

    def test_missing_chapter_fails(self):
        os.remove(self.chapter_path("05-测试.md"))
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("05-测试.md", r.stdout)

    def test_missing_image_fails(self):
        p = self.chapter_path("03-需求.md")
        self.write(p, self.read(p) + IMAGE_FMT.format(path="images/product/S01-admin-login.png") + "\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("S01-admin-login.png", r.stdout)

    def test_placeholder_must_be_in_checklist(self):
        p = self.chapter_path("02-建项.md")
        self.write(p, self.read(p) + PLACEHOLDER_FMT.format(
            sid="T05", path="images/tool/T05-create-params-dialog.png") + "\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("T05", r.stdout)

    def test_final_rejects_placeholders(self):
        p = self.chapter_path("02-建项.md")
        self.write(p, self.read(p) + PLACEHOLDER_FMT.format(
            sid="T05", path="images/tool/T05-create-params-dialog.png") + "\n")
        cl = os.path.join(self.tmp, "截图清单.md")
        self.write(cl, self.read(cl) + "T05\n")
        r = run_build(self.tmp, "--final")
        self.assertEqual(r.returncode, 1)
        self.assertIn("待截图", r.stdout)

    def test_final_accepts_resolved_images(self):
        p = self.chapter_path("02-建项.md")
        self.write(p, self.read(p) + IMAGE_FMT.format(path="images/tool/T05-create-params-dialog.png") + "\n")
        os.makedirs(os.path.join(self.tmp, "images", "tool"), exist_ok=True)
        open(os.path.join(self.tmp, "images", "tool", "T05-create-params-dialog.png"), "wb").close()
        cl = os.path.join(self.tmp, "截图清单.md")
        self.write(cl, self.read(cl) + "T05\n")
        r = run_build(self.tmp, "--final")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_product_placeholder_round_trips(self):
        p = self.chapter_path("04-开发.md")
        self.write(p, self.read(p) + PLACEHOLDER_FMT.format(
            sid="S04", path="images/product/S04-activity-list.png") + "\n")
        cl = os.path.join(self.tmp, "截图清单.md")
        self.write(cl, self.read(cl) + "S04\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_prompt_line_missing_fails(self):
        p = self.chapter_path("05-测试.md")
        lines = [l for l in self.read(p).splitlines() if "跑一下 E2E" not in l]
        self.write(p, "\n".join(lines) + "\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("P7", r.stdout)

    def test_required_string_missing_fails(self):
        p = self.chapter_path("04-开发.md")
        self.write(p, self.read(p).replace("Esc", "退出键"))
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("Esc", r.stdout)

    def test_faq_title_missing_fails(self):
        p = self.chapter_path("15-附录.md")
        lines = [l for l in self.read(p).splitlines() if l != "跑测试时内存不足"]
        self.write(p, "\n".join(lines) + "\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("跑测试时内存不足", r.stdout)

    def test_sensitive_appid_fails(self):
        p = self.chapter_path("03-需求.md")
        self.write(p, self.read(p) + "wx0123456789abcdef\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("敏感", r.stdout)

    def test_sensitive_user_path_fails(self):
        p = self.chapter_path("03-需求.md")
        self.write(p, self.read(p) + "C:\\Users\\zhangsan\\.claude.json\n")
        r = run_build(self.tmp)
        self.assertEqual(r.returncode, 1)
        self.assertIn("敏感", r.stdout)


class ChapterSourceTest(unittest.TestCase):
    def test_no_old_skill_names_in_chapters(self):
        """真实章节里不得残留旧技能名（更新记录里带日期的历史行除外）。"""
        offenders = []
        for name in sorted(os.listdir(CHAPTERS_DIR)):
            if not name.endswith(".md"):
                continue
            with open(os.path.join(CHAPTERS_DIR, name), encoding="utf-8") as fh:
                for no, line in enumerate(fh, 1):
                    if CHANGELOG_ROW_RE.match(line):
                        continue
                    m = OLD_NAME_RE.search(line)
                    if m:
                        offenders.append("%s:%d %s" % (name, no, m.group(0)))
        self.assertEqual(offenders, [], "\n".join(offenders))

    def test_old_name_regex_boundaries(self):
        """边界正确：tool-md-to-word 不算 md-to-word，带日期的更新记录行豁免。"""
        self.assertIsNone(OLD_NAME_RE.search("用 `tool-md-to-word` 转 Word"))
        self.assertEqual(OLD_NAME_RE.search("按 e2e-testing 跑").group(0), "e2e-testing")
        self.assertTrue(CHANGELOG_ROW_RE.match("| 1.1 | 2026-12-19 | 技能名更新 | 4.0.0 |"))
        self.assertFalse(CHANGELOG_ROW_RE.match("| 测试 | flow-test | e2e-testing |"))


if __name__ == "__main__":
    unittest.main()
