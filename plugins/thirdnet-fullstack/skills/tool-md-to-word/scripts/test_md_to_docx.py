"""md_to_docx.py 的回归测试。在 scripts/ 目录下跑：python -I test_md_to_docx.py

盯住三处曾经出过的缺陷：引用块 / 列表项里的图片不嵌入、行内图片被链接规则吃掉只剩 "!alt"、
表格单元格里的 <br> 原样输出；另盯住图片下载的限制（只走 http / https、单张大小上限）与覆盖已有输出前的提示。
"""
import contextlib
import io
import os
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from docx import Document  # noqa: E402
from PIL import Image  # noqa: E402

import md_to_docx  # noqa: E402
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

    def test_malformed_image_url_degrades_to_placeholder(self):
        # urlsplit 对畸形 URL 会抛 ValueError；不能让异常逃出图片加载、把整份转换打挂（应降级为占位）
        doc = _convert('前 ![坏链](http://[) 后\n', self.md_path)
        self.assertEqual(len(doc.inline_shapes), 0)
        self.assertIn('[图片: 坏链]', _paragraph_texts(doc))


class _FakeResponse:
    """够用的响应替身：能进 with、能按字节数 read（并把每次要读的字节数记在 read_sizes 里）"""

    def __init__(self, data):
        self._data = data
        self.read_sizes = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self, n=-1):
        self.read_sizes.append(n)
        return self._data if n is None or n < 0 else self._data[:n]


class DownloadLimitTest(unittest.TestCase):
    """图片下载只走 http / https、单张有大小上限；超限或跨协议都按加载失败降级，不抛到转换外面"""

    def setUp(self):
        self.converter = MarkdownToDocxConverter()
        self.opener = mock.Mock()

    def _load(self, source):
        with mock.patch.object(urllib.request, 'build_opener', return_value=self.opener), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            result = self.converter._load_image(source)
        return result, out.getvalue()

    def test_oversized_download_is_rejected(self):
        limit = md_to_docx.MAX_IMAGE_BYTES
        self.opener.open.return_value = _FakeResponse(b'\0' * (limit + 1))
        (img, stream), output = self._load('https://example.com/big.png')
        self.assertIsNone(img)
        self.assertIn('大小上限', output)
        # 只读「上限 + 1」字节就停，不是整张拉下来再判断
        self.assertEqual(self.opener.open.return_value.read_sizes, [limit + 1])

    def test_only_http_and_https_are_fetched(self):
        for source in ('ftp://127.0.0.1/a.png', 'file:///etc/passwd'):
            with self.subTest(source=source):
                self.assertEqual(self._load(source)[0], (None, None))
        self.opener.open.assert_not_called()

    def test_redirect_leaving_http_is_refused(self):
        handler = md_to_docx._HttpOnlyRedirectHandler()
        req = urllib.request.Request('https://example.com/a.png')
        with self.assertRaises(urllib.error.URLError):
            handler.redirect_request(req, None, 302, 'Found', {}, 'ftp://example.com/a.png')
        self.assertEqual(handler.redirect_request(req, None, 302, 'Found', {}, 'https://example.com/b.png').full_url,
                         'https://example.com/b.png')


class OverwriteNoticeTest(unittest.TestCase):
    def test_existing_output_is_announced_before_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            md_path = os.path.join(tmp, 'a.md')
            out_path = os.path.join(tmp, 'a.docx')
            with open(md_path, 'w', encoding='utf-8') as f:
                f.write('# 标题\n')
            buf = io.StringIO()
            with mock.patch.object(sys, 'argv', ['md_to_docx.py', md_path]):
                with contextlib.redirect_stdout(buf):
                    md_to_docx.main()
                self.assertNotIn('将覆盖', buf.getvalue())
                with contextlib.redirect_stdout(buf):
                    md_to_docx.main()
            self.assertIn('将覆盖', buf.getvalue())
            self.assertEqual(buf.getvalue().count('将覆盖'), 1)


if __name__ == '__main__':
    unittest.main()
