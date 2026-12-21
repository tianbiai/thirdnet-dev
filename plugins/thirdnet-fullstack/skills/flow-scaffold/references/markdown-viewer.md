# 通用 Markdown 查看器

> 通用 HTML 页面，通过 URL 参数加载并渲染任意 Markdown 文件。

## 使用方式

将 `viewer.html` 和 `marked.min.js`（获取方式见 [marked-js-setup](marked-js-setup.md)）放在同一目录下。

**文件存放位置**：

- **Web 应用**：`public/viewer.html` + `public/marked.min.js`
- **小程序应用**：`src/static/viewer.html` + `src/static/marked.min.js`

模板随包自带这两个文件（web 在 `public/`、小程序在 `src/static/`），下面的 HTML 是模板 `public/viewer.html` 的原样副本，只在文件缺失或损坏时按它重新生成。随包版本**没有默认文件**：不带 `?file=` 参数打开只显示「未指定文件路径」。

**访问方式**：

| URL | 加载文件 |
|-----|---------|
| `http://localhost:{port}/viewer.html?file=changelog.md` | 加载 changelog |
| `http://localhost:{port}/viewer.html?file=spec.md` | 加载项目规格 |
| `http://localhost:{port}/viewer.html?file=specs/首页.md` | 加载页面规格 |

通过 `?file=` 参数指定任意 `.md` 文件的相对路径。

---

## 文件内容

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Markdown Viewer</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial,
        'Noto Sans', sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol',
        'Noto Color Emoji';
      line-height: 1.7;
      color: #1f2937;
      background: #f9fafb;
      padding: 0;
    }

    .viewer-header {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      padding: 20px 32px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
      position: sticky;
      top: 0;
      z-index: 100;
    }

    .viewer-header h1 {
      font-size: 20px;
      font-weight: 600;
      letter-spacing: 0.5px;
    }

    .viewer-header .back-btn {
      background: rgba(255, 255, 255, 0.2);
      border: 1px solid rgba(255, 255, 255, 0.3);
      color: white;
      padding: 8px 16px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 14px;
      transition: background 0.2s;
      text-decoration: none;
    }

    .viewer-header .back-btn:hover {
      background: rgba(255, 255, 255, 0.35);
    }

    .markdown-body {
      max-width: 960px;
      margin: 0 auto;
      padding: 32px;
      background: white;
      min-height: calc(100vh - 72px);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
    }

    .markdown-body h1 {
      font-size: 28px;
      font-weight: 700;
      margin-bottom: 16px;
      padding-bottom: 12px;
      border-bottom: 2px solid #e5e7eb;
      color: #111827;
    }

    .markdown-body h2 {
      font-size: 22px;
      font-weight: 600;
      margin-top: 32px;
      margin-bottom: 12px;
      color: #1f2937;
    }

    .markdown-body h3 {
      font-size: 18px;
      font-weight: 600;
      margin-top: 24px;
      margin-bottom: 8px;
      color: #374151;
    }

    .markdown-body h4 {
      font-size: 16px;
      font-weight: 600;
      margin-top: 20px;
      margin-bottom: 8px;
      color: #4b5563;
    }

    .markdown-body p {
      margin-bottom: 12px;
    }

    .markdown-body ul,
    .markdown-body ol {
      margin-bottom: 12px;
      padding-left: 24px;
    }

    .markdown-body li {
      margin-bottom: 4px;
    }

    .markdown-body strong {
      font-weight: 600;
      color: #111827;
    }

    .markdown-body code {
      background: #f3f4f6;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 0.9em;
      color: #dc2626;
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
    }

    .markdown-body pre {
      background: #1e1e2e;
      color: #cdd6f4;
      padding: 16px;
      border-radius: 8px;
      overflow-x: auto;
      margin-bottom: 16px;
      line-height: 1.5;
    }

    .markdown-body pre code {
      background: none;
      color: inherit;
      padding: 0;
      font-size: 0.875em;
    }

    .markdown-body blockquote {
      border-left: 4px solid #667eea;
      padding: 8px 16px;
      margin-bottom: 12px;
      background: #eff6ff;
      color: #374151;
    }

    .markdown-body table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
      font-size: 14px;
    }

    .markdown-body th {
      background: #f9fafb;
      font-weight: 600;
      text-align: left;
      padding: 10px 12px;
      border: 1px solid #e5e7eb;
    }

    .markdown-body td {
      padding: 10px 12px;
      border: 1px solid #e5e7eb;
    }

    .markdown-body tr:hover td {
      background: #f9fafb;
    }

    .markdown-body hr {
      border: none;
      border-top: 1px solid #e5e7eb;
      margin: 24px 0;
    }

    .markdown-body a {
      color: #667eea;
      text-decoration: none;
    }

    .markdown-body a:hover {
      text-decoration: underline;
    }

    .markdown-body img {
      max-width: 100%;
      border-radius: 8px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
    }

    .loading {
      text-align: center;
      padding: 60px;
      color: #6b7280;
      font-size: 16px;
    }

    .error {
      text-align: center;
      padding: 60px;
      color: #dc2626;
    }

    @media (max-width: 768px) {
      .markdown-body {
        padding: 16px;
      }

      .viewer-header {
        padding: 16px;
      }

      .viewer-header h1 {
        font-size: 16px;
      }
    }
  </style>
</head>
<body>
  <div class="viewer-header">
    <h1 id="viewer-title">Markdown Viewer</h1>
    <a class="back-btn" href="javascript:history.back()">&larr; 返回</a>
  </div>
  <div class="markdown-body" id="content">
    <div class="loading">加载中...</div>
  </div>

  <script src="marked.min.js"></script>
  <script>
    (function () {
      var params = new URLSearchParams(window.location.search);
      var file = params.get('file');

      if (!file) {
        document.getElementById('content').innerHTML =
          '<div class="error">未指定文件路径。用法: viewer.html?file=path/to/file.md</div>';
        return;
      }

      document.getElementById('viewer-title').textContent =
        file.split('/').pop().replace(/\.md$/i, '') + ' - Markdown Viewer';

      fetch(file)
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.text();
        })
        .then(function (text) {
          var html = marked.parse(text, { gfm: true, breaks: true });
          document.getElementById('content').innerHTML = html;
          document.title = file.split('/').pop() + ' - Viewer';
        })
        .catch(function (err) {
          document.getElementById('content').innerHTML =
            '<div class="error">加载失败: ' + err.message + '</div>';
        });
    })();
  </script>
</body>
</html>
```

## 自定义

如需修改页面默认标题样式，编辑 `.header h1` 相关 CSS。页面标题会根据加载的文件名自动设置。
