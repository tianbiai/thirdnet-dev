# 新手上路操作手册 · 工作目录

给新员工的上手手册源码目录。主文档是构建产物，不要手改。

## 怎么改

- 正文按章节改：`chapters/` 下的分章 Markdown 文件。
- 提示词原文、各章必含的提示词与必写的问题标题登记在 `tools/contract.json`，章节从这里逐字照抄。
- 截图放 `images/tool/`（工具界面）与 `images/product/`（产品页面），文件名见《截图清单.md》。

## 怎么构建

```bash
python tools/build.py          # 合并章节成 新手上路操作手册.md 并自检
python tools/build.py --final  # 定稿检查（不允许残留任何截图占位）
python -m unittest discover -s tools -p "test_*.py"   # 构建脚本自身的单测
```

自检内容：章节齐全、图片引用存在、截图编号与《截图清单.md》对得上、提示词原文逐行在章节里、必含字符串、常见问题标题齐全、敏感信息（密钥 / 令牌 / AppID / 个人用户路径）扫描。

## 怎么导出 Word

在本目录执行：

```bash
python ../../plugins/thirdnet-fullstack/skills/tool-md-to-word/scripts/md_to_docx.py 新手上路操作手册.md dist/新手上路操作手册.docx
```
