# -*- coding: utf-8 -*-
"""transcript_prompts.py 的单元测试：只列出用户敲入的提示词。只依赖标准库。"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(TOOLS_DIR, "transcript_prompts.py")


def make_jsonl(tmp):
    """一段合成 Claude Code 会话：五种消息，只有第一条是用户敲入的。"""
    lines = [
        # 1. 用户敲入的提示词（应输出）
        json.dumps({"type": "user", "timestamp": "2026-12-16T08:46:00.000Z",
                    "message": {"content": "启动项目管理后台"}}),
        # 2. 工具结果回传（content 是数组且含 tool_result，应排除）
        json.dumps({"type": "user", "timestamp": "2026-12-16T08:46:05.000Z",
                    "message": {"content": [{"type": "tool_result", "tool_use_id": "t1",
                                             "content": "server started"}]}}),
        # 3. 元消息（isMeta，应排除）
        json.dumps({"type": "user", "isMeta": True, "timestamp": "2026-12-16T08:46:06.000Z",
                    "message": {"content": "system context injection"}}),
        # 4. 子代理消息（isSidechain，应排除）
        json.dumps({"type": "user", "isSidechain": True, "timestamp": "2026-12-16T08:46:07.000Z",
                    "message": {"content": "subagent prompt"}}),
        # 5. 以 < 开头的系统注入文本（应排除）
        json.dumps({"type": "user", "timestamp": "2026-12-16T08:46:08.000Z",
                    "message": {"content": "<system-reminder>ignored</system-reminder>"}}),
        # 6. 第二条用户敲入的（应输出，验证多条与顺序）
        json.dumps({"type": "user", "timestamp": "2026-12-16T09:01:00.000Z",
                    "message": {"content": [{"type": "text", "text": "继续"}]}}),
    ]
    path = os.path.join(tmp, "session.jsonl")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    return path


class TranscriptPromptsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.jsonl = make_jsonl(self.tmp)

    def run_script(self, *args):
        return subprocess.run(
            [sys.executable, SCRIPT, self.jsonl, *args],
            capture_output=True, text=True, encoding="utf-8",
        )

    def test_lists_typed_prompts_only(self):
        r = self.run_script()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        out = r.stdout
        self.assertIn("启动项目管理后台", out)
        self.assertIn("继续", out)
        self.assertNotIn("server started", out)
        self.assertNotIn("system context injection", out)
        self.assertNotIn("subagent prompt", out)
        self.assertNotIn("system-reminder", out)
        # 序号与时间格式
        self.assertRegex(out, r"\[1\] 2026-12-16 08:46")
        self.assertRegex(out, r"\[2\] 2026-12-16 09:01")

    def test_out_flag_writes_file(self):
        out_path = os.path.join(self.tmp, "prompts.txt")
        r = self.run_script("--out", out_path)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(out_path, encoding="utf-8") as fh:
            self.assertIn("启动项目管理后台", fh.read())


if __name__ == "__main__":
    unittest.main()
