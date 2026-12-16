# -*- coding: utf-8 -*-
"""从 Claude Code 会话记录（jsonl）里按时间顺序列出用户敲入的提示词。

用法：python tools/transcript_prompts.py <session.jsonl> [--out FILE]
输出格式：[序号] YYYY-MM-DD HH:MM  原文
只认 type 为 user 的行；排除 isMeta、isSidechain、工具结果回传（content 数组含
tool_result）与以 < 开头的系统注入文本。
"""
import argparse
import json
import sys


def typed_prompts(path):
    rows = []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if obj.get("type") != "user" or obj.get("isMeta") or obj.get("isSidechain"):
                continue
            content = (obj.get("message") or {}).get("content")
            texts = []
            if isinstance(content, str):
                texts.append(content)
            elif isinstance(content, list):
                has_tool_result = any(
                    isinstance(item, dict) and item.get("type") == "tool_result"
                    for item in content
                )
                if has_tool_result:
                    continue
                texts.extend(
                    item.get("text", "") for item in content
                    if isinstance(item, dict) and item.get("type") == "text"
                )
            text = "\n".join(t for t in texts if t).strip()
            if not text or text.startswith("<"):
                continue
            rows.append((obj.get("timestamp", ""), text))
    rows.sort(key=lambda r: r[0])
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jsonl", help="Claude Code 会话记录文件")
    ap.add_argument("--out", default=None, help="写入文件（缺省打印到 stdout）")
    args = ap.parse_args()

    lines = []
    for i, (ts, text) in enumerate(typed_prompts(args.jsonl), 1):
        when = ts[:16].replace("T", " ")
        lines.append("[%d] %s  %s" % (i, when, text))
    output = "\n".join(lines) + ("\n" if lines else "")
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(output)
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
