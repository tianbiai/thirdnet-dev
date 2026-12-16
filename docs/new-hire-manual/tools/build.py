# -*- coding: utf-8 -*-
"""合并分章为《新手上路操作手册.md》并做八项自检。

用法：python tools/build.py [--final] [--root DIR] [--out FILE]
退出码 0 通过（stdout 以 [OK] 开头）；1 有问题（每条一行，以 [FAIL] 开头）。
"""
import argparse
import json
import os
import re
import sys

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
CONTRACT = os.path.join(TOOLS_DIR, "contract.json")

IMG_RE = re.compile(r"!\[[^\]]*\]\((images/[^)\s]+)\)")
PLACEHOLDER_RE = re.compile(r"待截图\s*([TS]\d{2})")
SID_RE = re.compile(r"[TS]\d{2}")

SENSITIVE = [
    ("微信 AppID", re.compile(r"wx[0-9a-f]{16}")),
    ("JWT 令牌", re.compile(r"eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{10,}")),
    ("API 密钥", re.compile(r"\bsk-[A-Za-z0-9]{16,}")),
    ("个人用户路径", re.compile(r"[A-Za-z]:\\Users\\(?!<)[^\\\s<>\"']+")),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--final", action="store_true", help="定稿检查：不允许残留截图占位")
    ap.add_argument("--root", default=".", help="手册工作目录（含 chapters/）")
    ap.add_argument("--out", default=None, help="输出文件，默认 <root>/<document>")
    args = ap.parse_args()
    root = os.path.abspath(args.root)
    with open(CONTRACT, encoding="utf-8") as fh:
        contract = json.load(fh)

    failures = []

    def fail(msg):
        failures.append("[FAIL] " + msg)

    # 1. 章节齐全
    texts = {}
    for name in contract["chapters"]:
        path = os.path.join(root, "chapters", name)
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as fh:
                texts[name] = fh.read()
        else:
            fail("缺少章节文件 chapters/%s" % name)

    # 2. 合并（按文件名升序，两章之间空一行）
    merged = "\n\n".join(texts[name] for name in sorted(texts))
    out_path = args.out or os.path.join(root, contract["document"])
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(merged)

    # 3. 图片引用存在
    img_targets = IMG_RE.findall(merged)
    for target in img_targets:
        if not os.path.isfile(os.path.join(root, target)):
            fail("图片引用不存在：%s" % target)

    # 4. 截图编号对得上（正文占位 ∪ 已入位图片 == 截图清单登记；--final 不允许占位）
    body_ids = set(PLACEHOLDER_RE.findall(merged))
    img_ids = {m.group(0) for t in img_targets for m in [SID_RE.search(t)] if m and t.startswith(("images/tool/", "images/product/"))}
    cl_path = os.path.join(root, "截图清单.md")
    checklist = ""
    if os.path.isfile(cl_path):
        with open(cl_path, encoding="utf-8") as fh:
            checklist = fh.read()
    else:
        fail("缺少 截图清单.md")
    cl_ids = set(SID_RE.findall(checklist))
    if args.final and body_ids:
        fail("定稿模式下正文仍有待截图占位：%s" % " ".join(sorted(body_ids)))
    union = body_ids | img_ids
    for sid in sorted(cl_ids - union):
        fail("截图清单登记了 %s，但正文没有对应占位或图片" % sid)
    for sid in sorted(union - cl_ids):
        fail("正文出现 %s，但截图清单未登记" % sid)

    # 5. 提示词原文逐行出现在对应章节
    for chapter, pids in contract["chapter_prompts"].items():
        body_lines = [l.rstrip() for l in texts.get(chapter, "").splitlines()]
        for pid in pids:
            for line in contract["prompts"][pid].split("\n"):
                if line and line not in body_lines:
                    fail("提示词 %s 缺少这一行（%s）：%s" % (pid, chapter, line))

    # 6. 必含字符串
    for target, needles in contract["required_strings"].items():
        haystack = texts.get(target) or (checklist if target == "截图清单.md" else "")
        if not haystack and target != "截图清单.md":
            haystack_path = os.path.join(root, "chapters", target)
            haystack = open(haystack_path, encoding="utf-8").read() if os.path.isfile(haystack_path) else ""
        for needle in needles:
            if needle not in haystack:
                fail("必含字符串「%s」未出现在 %s" % (needle, target))

    # 7. 常见问题标题齐全
    for title in contract["faq_titles"]:
        if title not in merged:
            fail("常见问题缺少标题：%s" % title)

    # 8. 敏感信息扫描（合并正文 + 截图清单 + 走查记录）
    scan_targets = [("正文", merged), ("截图清单", checklist)]
    zc_path = os.path.join(root, "走查记录.md")
    if os.path.isfile(zc_path):
        with open(zc_path, encoding="utf-8") as fh:
            scan_targets.append(("走查记录", fh.read()))
    for label, pattern in SENSITIVE:
        for where, text in scan_targets:
            m = pattern.search(text)
            if m:
                fail("敏感信息（%s）出现在%s：%s" % (label, where, m.group(0)[:8] + "…"))

    if failures:
        print("\n".join(failures))
        return 1
    n_placeholders = len(PLACEHOLDER_RE.findall(merged))
    print("[OK] %s（%d 行，图片 %d 张，待截图 %d 处）" % (
        os.path.relpath(out_path, root), merged.count("\n") + 1, len(img_targets), n_placeholders))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
