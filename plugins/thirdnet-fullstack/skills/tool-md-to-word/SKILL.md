---
name: tool-md-to-word
description: 将 Markdown 文件转换为 Word (.docx) 文件。当用户需要 md 转 word、markdown 转 docx、生成 word 文档、导出 docx，或由 flow-deliver 在交付文档时调用，使用此技能。转换只用 scripts/md_to_docx.py，不手写 docx 生成逻辑。
description: 将 Markdown 文件转换为 Word (.docx) 文件。当用户需要 md 转 word、markdown 转 docx、生成 word 文档、导出 docx 时使用此技能。
license: MIT
metadata:
  version: "0.1.3"
  author: thirdnet
---

# Markdown 转 Word 技能

将用户提供的 Markdown 文件转换为格式良好的 Microsoft Word（.docx）文档。转换脚本 `${CLAUDE_PLUGIN_ROOT}/skills/tool-md-to-word/scripts/md_to_docx.py` 是唯一转换工具——直接调用它，不要手写 docx 生成逻辑。

> 上游场景：常由 `thirdnet-fullstack:flow-deliver`（交付文档 Step 5）调用本技能做 Markdown → Word 转换。

## 执行步骤

按顺序执行，每步确认后再进入下一步。

### 1. 确认输入文件

确认用户提供的 Markdown 文件路径：
- 接受相对路径或绝对路径；
- 文件必须存在且可读（用 Read 工具核对）；
- 仅处理标准 Markdown（`.md` / `.markdown`）；若含非标语法，先告警再继续。

### 2. 准备依赖

运行脚本前确保 Python 依赖已安装：

```bash
pip install python-docx markdown Pillow
```

### 3. 调用转换脚本

```bash
python ${CLAUDE_PLUGIN_ROOT}/skills/tool-md-to-word/scripts/md_to_docx.py <input.md> [output.docx]
```

- `input.md`：输入 Markdown 路径（**必需**）；
- `output.docx`：输出 Word 路径（**可选**，缺省与输入同名、扩展名换 `.docx`）。

### 4. 校验输出

转换完成后核验：
- [ ] 输出文件已生成；
- [ ] 文件大小合理（非 0 字节）；
- [ ] 文档章节完整。

校验失败则按"错误处理"排查后重跑。

## 支持的 Markdown 格式

转换脚本支持以下 Markdown 元素：

| Markdown 元素 | Word 格式 |
|--------------|----------|
| `# 标题1` | 标题 1 样式（加粗） |
| `## 标题2` | 标题 2 样式（加粗） |
| `### 标题3` | 标题 3 样式（加粗） |
| `**粗体**` / `*斜体*`（正文段落、列表项里的行内标记） | 只去掉标记、按正文输出，**不保留**粗体 / 斜体字形 |
| `` `代码` `` | 去掉反引号，正文样式（不做等宽与语法高亮） |
| `- 列表项` | 项目符号列表 |
| `1. 列表项` | 编号列表 |
| `[链接](url)` | 只保留链接文字，不带下划线、不可点击 |
| `> 引用` | 缩进 + 斜体 |
| 普通段落 | 正文样式 |
| **表格** | **Word 表格**（第一行作为表头加粗） |
| `![alt](url)` 图片 | **嵌入实际图片**（本地路径或 URL 均可，宽度自适应页宽）；加载失败时降级为 `[图片: alt]` 文本 |
| `---` 分隔线 | 水平线 |

## 示例

### 基本用法

**用户输入**：
```
将 documents/report.md 转换为 Word
```

**执行命令**：
```bash
python ${CLAUDE_PLUGIN_ROOT}/skills/tool-md-to-word/scripts/md_to_docx.py documents/report.md
```

**输出**：
- `documents/report.docx`

### 指定输出路径

**用户输入**：
```
把 notes.md 转换成 output/notes-v1.docx
```

**执行命令**：
```bash
python ${CLAUDE_PLUGIN_ROOT}/skills/tool-md-to-word/scripts/md_to_docx.py notes.md output/notes-v1.docx
```

## 错误处理

如果遇到问题，按以下顺序排查：

1. **文件不存在**：检查输入路径是否正确
2. **权限错误**：检查文件读取/写入权限
3. **依赖缺失**：运行 `pip install python-docx markdown Pillow`
4. **格式异常**：检查 Markdown 文件是否包含特殊格式

## 注意事项

- 转换后的 Word 文档保留基本块级格式（标题层级、列表、表格、引用）；正文里的行内粗体 / 斜体 / 代码标记不保留字形
- **字体统一**：所有文本（正文、标题、代码块、引用块等）统一使用**宋体**
- **表格**：支持 Markdown 表格转换为 Word 表格，第一行自动作为表头加粗
- **图片**：`![alt](url)` 会嵌入实际图片（相对路径按 Markdown 文件所在目录解析，URL 图片需联网）；加载失败才降级为 `[图片: alt]` 文本并在控制台告警——交付前要 Word 里有图的，先确认图片文件可访问
- 代码块去掉围栏后按普通段落输出，不保留语法高亮与等宽字体
- 超链接只保留文字，不带下划线、不可点击
- **下划线保留**：不处理 `_text_` 格式的斜体标记，以保留技术文档中的下划线命名（如数据库表名 `t_account_name`）
