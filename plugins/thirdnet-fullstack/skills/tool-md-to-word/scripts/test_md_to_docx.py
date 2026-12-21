"""md_to_docx.py 的回归测试。在 scripts/ 目录下跑：python -I test_md_to_docx.py

盯住三处曾经出过的缺陷：引用块 / 列表项里的图片不嵌入、行内图片被链接规则吃掉只剩 "!alt"、
表格单元格里的 <br> 原样输出。
"""
import contextlib
import io
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from docx import Document  # noqa: E402
from PIL import Image  # noqa: E402

from md_to_docx import MarkdownToDocxConverter  # noqa: E402


def _make_png(path):
    Image.new('RGB', (96, 48), 'red').save(path, 'PNG')


def _convert(md_text, md_path):
    """把 md_text 转成 docx 并读回；图片相对路径按 md_path 所在目录解析，转换器的控制台输出不进测试日志"""
    output_path = os.path.join(os.path.dirname(md_path), 'out.docx')
    with contextlib.redirect_stdout(io.StringIO()):
        MarkdownToDocxConverter(md_path).convert(md_text, output_path)
    return Document(output_path)


def _paragraph_texts(doc):
    return [p.text for p in doc.paragraphs]


class FormatInlineTest(unittest.TestCase):
    def setUp(self):
        self.converter = MarkdownToDocxConverter()

    def test_image_degrades_to_placeholder_not_bare_alt(self):
        # 行内图片降级为 [图片: alt]：图片规则必须排在链接规则之前
        self.assertEqual(self.converter._format_inline('前 ![登录页](images/login.png) 后'), '前 [图片: 登录页] 后')

    def test_link_keeps_text_only(self):
        self.assertEqual(self.converter._format_inline('见 [文档](docs/a.md)'), '见 文档')

    def test_br_becomes_newline(self):
        for tag in ('<br>', '<br/>', '<BR />'):
            with self.subTest(tag=tag):
                self.assertEqual(self.converter._format_inline(f'第一行{tag}第二行'), '第一行\n第二行')


class ConvertTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.md_path = os.path.join(self.tmp.name, 'manual.md')
        _make_png(os.path.join(self.tmp.name, 'shot.png'))

    def tearDown(self):
        self.tmp.cleanup()

    def test_image_in_paragraph_is_embedded(self):
        with contextlib.redirect_stdout(io.StringIO()):
            doc = _convert('说明\n\n![主界面](shot.png)\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 1)

    def test_image_in_blockquote_is_embedded(self):
        doc = _convert('> 说明文字\n>\n> ![登录页面](shot.png)\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 1)
        texts = _paragraph_texts(doc)
        self.assertTrue(any(t.strip() == '说明文字' for t in texts))
        self.assertFalse(any('!' in t for t in texts))

    def test_image_in_list_item_is_embedded(self):
        doc = _convert('- 截图：![主界面](shot.png)\n- 纯文字项\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 1)
        texts = _paragraph_texts(doc)
        self.assertTrue(any(t.startswith('截图：') for t in texts))
        self.assertIn('纯文字项', texts)

    def test_image_only_list_item_leaves_no_empty_bullet(self):
        doc = _convert('- ![主界面](shot.png)\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 1)
        self.assertFalse(any(p.style.name == 'List Bullet' for p in doc.paragraphs))

    def test_missing_image_degrades_to_placeholder(self):
        doc = _convert('> ![缺失](nope.png)\n\n- ![也缺失](nope.png)\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 0)
        self.assertEqual(_paragraph_texts(doc).count('[图片: 缺失]'), 1)
        self.assertEqual(_paragraph_texts(doc).count('[图片: 也缺失]'), 1)

    def test_image_in_table_cell_becomes_placeholder(self):
        doc = _convert('| 列 |\n|---|\n| ![图](shot.png) |\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 0)
        self.assertEqual(doc.tables[0].rows[1].cells[0].text, '[图片: 图]')

    def test_br_in_table_cell_becomes_line_break(self):
        doc = _convert('| 用例 | 步骤 |\n|---|---|\n| T1 | 第一步<br>第二步 |\n', self.md_path)
        cell = doc.tables[0].rows[1].cells[1]
        self.assertEqual(cell.text, '第一步\n第二步')
        self.assertIn('<w:br/>', cell._tc.xml)

    def test_horizontal_rule_is_dropped(self):
        doc = _convert('上一节\n\n---\n\n下一节\n', self.md_path)
        self.assertEqual([t for t in _paragraph_texts(doc) if t], ['上一节', '下一节'])


if __name__ == '__main__':
    unittest.main()
