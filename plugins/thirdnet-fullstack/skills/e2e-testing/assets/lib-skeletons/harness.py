# -*- coding: utf-8 -*-
"""
测试中枢（通用层）：
- 启动/关闭 Playwright 与浏览器；
- 自动捕获 bug：console error/warning、pageerror、请求失败（requestfailed）、未处理的 promise rejection、
  4xx/5xx 响应（原则 #5 被动监听）；
- 页面冒烟断言：mark() + assert_clean_since()——导航之后有报错级捕获就让用例失败（白屏、chunk 加载失败、
  路由组件加载失败不能靠「步骤都过了」通过）；
- 支持标记「预期失败」（如冲突 409、负向 4xx）以免误报；
- 失败截图；
- 后端健康检查轮询（仅探活）；
- 汇总 findings.json + TEST_REPORT.md。

【通用层】按原样拷贝即可。被动监听是纯 UI 套件的「捕虫网」——它只观察被测前端
自身发出的请求与报错，不连接后端、不替前端发请求。
"""
import json
import os
import time
import traceback
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, Request, Response, ConsoleMessage, Error as PWError

import config as cfg
from lib import state

# {{ADAPT}} 报告标题
REPORT_TITLE = "E2E 测试报告"

# 未处理的 promise rejection 不触发 pageerror：动态 import 的 chunk 求值时抛错，错误以 rejection 的形式回到路由器，
# 由路由器 console.error 记录——只听 pageerror 的页面冒烟遇到白屏也会通过。用下面的钩子转成带标记的 console.error。
REJECTION_TAG = "[e2e-unhandledrejection]"
UNHANDLED_REJECTION_HOOK = """
if (!window.__e2eRejectionHook) {
  window.__e2eRejectionHook = true;
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    var detail = (reason instanceof Error) ? (reason.stack || reason.message) : String(reason);
    console.error('%s ' + detail);
  });
}
""" % REJECTION_TAG


class Findings:
    def __init__(self):
        self.items = []              # 所有捕获项
        self._expect = []            # 预期失败规则 [(url_substring, status), ...]
        self._console_disabled = []  # 忽略的控制台消息子串
        self.current_stage = None    # 当前阶段名（由 TestRunner.set_stage 设置，给捕获项盖阶段戳）
        self._aborted = []           # 被取消的脚本 / 样式请求：收尾断言时再分是不是离开页面造成的
        self._navigations = []       # 主框架整页导航请求到达的时刻（本机的钟）
        self._requested_at = {}      # 在途的脚本 / 样式请求 → 它的请求事件到达的时刻（本机的钟）

    # ---- 预期失败注册 ----
    def expect_response(self, url_substring, status):
        """注册一个「预期会发生的失败」（如会议冲突 409），不计为 bug。"""
        self._expect.append((url_substring, status))

    def ignore_console(self, substring):
        self._console_disabled.append(substring)

    def _is_expected(self, url, status):
        for sub, st in self._expect:
            if sub in url and st == status:
                return True
        return False

    # ---- 捕获 ----
    def add(self, kind, severity, message, tag="", **extra):
        item = {
            "kind": kind, "severity": severity, "message": message,
            "tag": tag, "time": time.strftime("%H:%M:%S"),
            "stage": self.current_stage, **extra,   # 阶段归属；extra 显式传 stage 则覆盖
        }
        self.items.append(item)

    def on_console(self, tag, msg: ConsoleMessage):
        if msg.type not in ("error", "warning"):
            return
        text = msg.text or ""
        for sub in self._console_disabled:
            if sub in text:
                return
        # 噪音过滤：第三方资源加载失败、favicon、开发工具提示等
        if any(s in text for s in ("favicon", "Failed to load resource", "Download the React DevTools")):
            return
        # location 在 Python 版里是字典 {url, lineNumber, columnNumber}，不是对象——按对象取属性会让监听器抛异常、这条捕获丢失
        self.add("console", msg.type, text, tag=tag, url=(msg.location or {}).get("url", ""))

    def on_pageerror(self, tag, err: PWError):
        self.add("pageerror", "error", str(err), tag=tag)

    # ---- 「被取消的脚本请求」的归类依据：都用本机的钟、按事件先后比 ----
    # 别用 req.timing["startTime"]：失败的请求读出来是 0；也别拿 framenavigated 当锚点：一次导航触发多次，会把真正的 chunk 失败吞掉
    def note_navigation(self, now=None):
        """主框架整页导航的请求到达时调用（Harness.attach 里挂 request）。"""
        self._navigations.append(time.time() if now is None else now)

    def note_request(self, req, now=None):
        """脚本 / 样式请求到达时调用（Harness.attach 里挂 request）。"""
        self._requested_at[req] = time.time() if now is None else now

    def forget_request(self, req):
        self._requested_at.pop(req, None)

    def on_requestfailed(self, tag, req: Request):
        try:
            error = req.failure or ""
        except Exception:
            error = ""
        try:
            kind = req.resource_type
        except Exception:
            kind = ""
        message = f"{req.method} {kind} {req.url} → {error}"
        requested_at = self._requested_at.pop(req, None)
        if "ERR_ABORTED" not in error:
            self.add("requestfailed", "error", message, tag=tag, url=req.url)
            return
        # 离开页面时在途请求被取消（ERR_ABORTED）不是缺陷：非脚本 / 样式的直接忽略；脚本 / 样式的先记下，收尾断言时再分——
        # 被整页导航取消的是离开页面造成的，其余是 chunk 加载失败的直接信号，不放过
        if kind not in ("script", "stylesheet"):
            return
        aborted_at = time.time()
        self._aborted.append({
            "tag": tag, "message": message, "url": req.url,
            "requested_at": requested_at if requested_at is not None else aborted_at, "aborted_at": aborted_at,
        })

    def _settle_aborted(self):
        """把记下的「被取消的脚本 / 样式请求」归类：发起在某个整页导航之前、取消又发生在那次导航发起之后——是离开页面造成的，
        丢掉；当前文档自己发起后加载失败的 chunk（发起在导航之后）不满足前一条，按 chunk 加载失败记为报错。"""
        for item in self._aborted:
            cancelled_by_navigation = any(item["requested_at"] < at and item["aborted_at"] >= at - 0.05
                                          for at in self._navigations)
            if not cancelled_by_navigation:
                self.add("requestfailed", "error", item["message"], tag=item["tag"], url=item["url"])
        self._aborted = []

    # ---- 页面冒烟断言 ----
    def mark(self):
        """记下当前捕获位置：页面冒烟用例在导航【之前】调用，收尾用 assert_clean_since 断言这之后没有报错级捕获。"""
        return len(self.items)

    def assert_clean_since(self, mark, allow=()):
        """页面冒烟的收尾断言：mark 之后不得有 console error / pageerror / requestfailed / unhandledrejection /
        意外的 HTTP 4xx-5xx（整行命中 allow 里某个子串的除外：报错原文或来源 URL——浏览器打的「Failed to load resource」
        原文里没有地址，只按原文匹配就放行不了指定的第三方资源）。有问题就抛 AssertionError 让用例失败。
        allow 只放确认与被测行为无关的第三方噪音，每条在用例旁注明原因——chunk 加载失败类的报错不许进白名单。"""
        self._settle_aborted()
        bad = [item for item in self.items[mark:]
               if item.get("severity") == "error"
               and not any(sub in item.get("message", "") or sub in item.get("url", "") for sub in allow)]
        if bad:
            # 报错原文加来源 URL 一起列：浏览器与第三方脚本打的 console.error 原文里常常没有地址，看不出是哪来的
            raise AssertionError("页面冒烟未通过，导航后捕获到：" + "；".join(
                f"{item['kind']}: {item['message']}" + (f"（{item['url']}）" if item.get("url") else "") for item in bad))

    def on_response(self, tag, resp: Response):
        try:
            status = resp.status
        except Exception:
            return
        if status < 400:
            return
        url = resp.url
        path = urlparse(url).path
        # 静态资源 4xx：图片 / 字体 / 图标 / source map 缺失是噪音；脚本与样式不是——
        # chunk 的 404 就是「chunk 加载失败」，当成噪音丢掉，白屏就只剩 console 一条线索
        if any(path.endswith(ext) for ext in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
                                              ".woff2", ".woff", ".ttf", ".map")):
            return
        expected = self._is_expected(url, status)
        body = ""
        try:
            if status >= 500 or status in (409, 422):
                body = resp.text()[:500]
        except Exception:
            body = ""
        self.add(
            "http", "warning" if expected else "error",
            f"HTTP {status} {url}", tag=tag, status=status, expected=expected, body=body,
        )


class Harness:
    def __init__(self):
        self.findings = Findings()
        self._pw = None
        self.browser = None

    # ---- 生命周期 ----
    def start(self):
        cfg.ensure_artifacts()
        self._pw = sync_playwright().start()
        self.browser = self._pw.chromium.launch(headless=cfg.HEADLESS, slow_mo=cfg.SLOW_MO, args=["--no-sandbox"])
        return self

    def stop(self):
        try:
            if self.browser:
                self.browser.close()
        finally:
            if self._pw:
                self._pw.stop()

    # ---- 上下文 ----
    def new_web_context(self):
        ctx = self.browser.new_context(viewport=cfg.WEB_VIEWPORT, locale="zh-CN")
        ctx.set_default_timeout(cfg.TIMEOUT)
        return ctx

    def new_mobile_context(self):
        ctx = self.browser.new_context(
            viewport=cfg.MOBILE_VIEWPORT, locale="zh-CN",
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 "
                       "(KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
            is_mobile=True, has_touch=True,
        )
        ctx.set_default_timeout(cfg.TIMEOUT)
        return ctx

    def attach(self, page, tag):
        """给页面挂上被动捕获监听器。tag 用于区分来源（如 web/admin、mobile/visitor）。"""
        if not hasattr(self, "_pages"):
            self._pages = []
        self._pages.append(page)   # 记录页面：TestRunner 失败时对最近的页面截图留现场
        page.on("console", lambda m: self.findings.on_console(tag, m))
        page.on("pageerror", lambda e: self.findings.on_pageerror(tag, e))
        page.on("response", lambda r: self.findings.on_response(tag, r))
        page.on("requestfailed", lambda r: self.findings.on_requestfailed(tag, r))
        # 请求事件的到达时刻：脚本 / 样式的，和主框架整页导航的——收尾断言据此把「离开页面时在途被取消的脚本请求」
        # 和真正的 chunk 加载失败分开
        def on_request(req):
            now = time.time()
            # Python 版里 service_worker 是属性（不是方法）；只认主框架的整页导航请求
            if req.is_navigation_request() and not req.service_worker and req.frame == page.main_frame:
                self.findings.note_navigation(now)
            if req.resource_type in ("script", "stylesheet"):
                self.findings.note_request(req, now)
        page.on("request", on_request)
        page.on("requestfinished", lambda r: self.findings.forget_request(r))
        # unhandledrejection：init script 管之后的整页加载；页面已经打开时（SPA 内跳转不换文档）再给当前文档注入一次。
        # 钩子自带防重复标记，两条路径都走到也只挂一个监听器
        page.add_init_script(UNHANDLED_REJECTION_HOOK)
        try:
            page.evaluate(UNHANDLED_REJECTION_HOOK)
        except Exception:
            pass  # 当前文档注入不了（如页面已关闭）不影响后续整页加载的捕获

    def screenshot(self, page, name):
        try:
            path = os.path.join(cfg.ARTIFACTS_DIR, "screenshots", f"{name}.png")
            page.screenshot(path=path, full_page=True)
            return path
        except Exception:
            return None

    # ---- 健康检查（仅探活后端，不测业务）----
    def wait_backends_ready(self):
        import http.client
        for base, path in cfg.BACKEND_HEALTH.items():
            if not path:
                continue
            parsed = urlparse(base)
            host, port = parsed.hostname, parsed.port or 80
            deadline = time.time() + cfg.HEALTH_TIMEOUT
            last = ""
            while time.time() < deadline:
                try:
                    conn = http.client.HTTPConnection(host, port, timeout=3)
                    conn.request("GET", path)
                    r = conn.getresponse()
                    r.read()
                    conn.close()
                    # 就绪判据：返回 200 才算就绪。ThirdNet 模板的 /health/ready 未就绪时会回 4xx / 5xx，不能当就绪
                    if r.status == 200:
                        break
                    last = f"status {r.status}"
                except Exception as e:
                    last = str(e)
                time.sleep(2)
            else:
                raise RuntimeError(f"后端 {base} 未就绪（{path}）：{last}")


# ============ 用例运行框架 ============
class TestRunner:
    def __init__(self, harness: Harness):
        self.h = harness
        self.results = []       # [{"id","name","status","error","duration","stage_idx","stage_name"}]
        self.cur_stage = None   # (idx, name) 当前阶段
        self.stage_order = []   # [(idx, name), ...] 已跑阶段（按序，供总报告分节）

    def set_stage(self, idx, name):
        """进入一个新阶段：盖戳当前阶段，并让被动捕获（HTTP/console）也能归属到本阶段。"""
        self.cur_stage = (idx, name)
        self.h.findings.current_stage = name
        if not self.stage_order or self.stage_order[-1][0] != idx:
            self.stage_order.append((idx, name))

    def run(self, tc_id, name, fn, module=""):
        stage_idx, stage_name = self.cur_stage or (0, "")
        print(f"\n===== [{tc_id}] {name} =====")
        start = time.time()
        rec = {"id": tc_id, "name": name, "status": "pass", "error": "", "duration": 0,
               "stage_idx": stage_idx, "stage_name": stage_name, "module": module}
        try:
            fn(self.h)
            rec["status"] = "pass"
            print(f"[{tc_id}] 通过 ({time.time()-start:.1f}s)")
        except Exception as e:
            rec["status"] = "fail"
            rec["error"] = f"{e}\n{traceback.format_exc()}"
            # 失败现场：最近的页面（多会话时最多两页）各尽力截一张全页截图；多页时文件名带序号
            # （fail_<编号>_1.png / _2.png），避免同名互相覆盖（截图本身失败不影响记录）
            shots = []
            recent_pages = getattr(self.h, "_pages", [])[-2:]
            for index, page in enumerate(recent_pages, start=1):
                name = f"fail_{tc_id}" if len(recent_pages) == 1 else f"fail_{tc_id}_{index}"
                shot = self.h.screenshot(page, name)
                if shot:
                    shots.append(f"screenshot: {shot}")
            if shots:
                rec["artifacts"] = shots
            self.h.findings.add("test-failure", "error", f"{tc_id} {name} 失败：{e}", tag=tc_id)
            print(f"[{tc_id}] 失败：{e}")
        finally:
            rec["duration"] = round(time.time() - start, 1)
            self.results.append(rec)
        return rec

    # ---- 阶段内结果过滤 ----
    def _stage_results(self, idx):
        return [r for r in self.results if r.get("stage_idx") == idx]

    def _stage_findings(self, name):
        """归属到本阶段的捕获项。被动捕获在测试执行期间触发，按 current_stage 盖戳。"""
        return [i for i in self.h.findings.items if i.get("stage") == name]

    # ---- 渲染：单个阶段的报告章节（阶段报告与总报告复用）----
    @staticmethod
    def _render_section(idx, name, results, findings, with_detail=True):
        total = len(results)
        passed = sum(1 for r in results if r["status"] == "pass")
        has_fail = total - passed > 0
        head = (f"## 阶段 {idx}：{name}  ❌ 有 {total-passed} 条失败"
                if has_fail else f"## 阶段 {idx}：{name}  ✅ 全部通过")
        lines = [head, "", f"- 用例：{total}  通过：{passed}  失败：{total-passed}", "",
                 "| 编号 | 用例 | 结果 | 耗时(s) |", "|---|---|---|---|"]
        for r in results:
            lines.append(f"| {r['id']} | {r['name']} | {'✅通过' if r['status']=='pass' else '❌失败'} | {r['duration']} |")
        unexpected = [i for i in findings if i.get("kind") == "http" and not i.get("expected")]
        pageerrs = [i for i in findings if i.get("kind") == "pageerror"]
        # 前端自身报错：控制台 error（含 unhandledrejection）、页面未捕获异常、请求失败
        frontend = [i for i in findings if i.get("kind") in ("console", "pageerror", "requestfailed")
                    and i.get("severity") == "error"]
        lines += ["", "### 本阶段捕获的潜在问题", "",
                  f"- 意外 HTTP 4xx/5xx（可能 bug）：{len(unexpected)}",
                  f"- 控制台/页面错误：{len(frontend)}（其中页面未捕获异常 {len(pageerrs)}）", ""]
        if unexpected:
            lines += ["| 状态 | URL | 来源 | 响应片段 |", "|---|---|---|---|"]
            for i in unexpected:
                lines.append(f"| {i.get('status')} | `{(i.get('message',''))[:100]}` | {i.get('tag','')} | {(i.get('body','') or '').replace('|','/')[:100]} |")
            lines.append("")
        if with_detail and has_fail:
            lines += ["### 本阶段失败详情", ""]
            for r in [x for x in results if x["status"] == "fail"]:
                lines += [f"#### {r['id']} {r['name']}", "```", r["error"][-3000:], "```", ""]
        return lines, has_fail

    # ---- 阶段报告 ----
    def write_stage_report(self, idx, name):
        results = self._stage_results(idx)
        findings = self._stage_findings(name)
        body, has_fail = self._render_section(idx, name, results, findings)
        md = os.path.join(cfg.REPORTS_DIR, f"stage_{idx:02d}.md")
        out = [f"# {REPORT_TITLE} — 阶段 {idx}：{name}", "",
               f"生成时间：{time.strftime('%Y-%m-%d %H:%M:%S')}", ""]
        out += body
        out += ["", "## 建议", "",
                ("- 本阶段有失败，建议先排查再继续下一阶段。" if has_fail
                 else "- 本阶段全部通过，可继续下一阶段。"), ""]
        with open(md, "w", encoding="utf-8") as f:
            f.write("\n".join(out))
        sj = os.path.join(cfg.REPORTS_DIR, f"stage_{idx:02d}.json")
        with open(sj, "w", encoding="utf-8") as f:
            json.dump({"stage_idx": idx, "stage_name": name, "results": results, "findings": findings},
                      f, ensure_ascii=False, indent=2)
        print(f"阶段 {idx} 报告：{md}")
        return has_fail

    # ---- 滚动总报告（每阶段后覆写，任何时候都是截至当前的全量快照）----
    def write_reports(self):
        fj = os.path.join(cfg.REPORTS_DIR, "findings.json")
        with open(fj, "w", encoding="utf-8") as f:
            json.dump({"results": self.results, "findings": self.h.findings.items, "state": state.all()}, f,
                      ensure_ascii=False, indent=2)
        md = os.path.join(cfg.REPORTS_DIR, "TEST_REPORT.md")
        total = len(self.results)
        passed = sum(1 for r in self.results if r["status"] == "pass")
        lines = [f"# {REPORT_TITLE}", "", f"生成时间：{time.strftime('%Y-%m-%d %H:%M:%S')}", "",
                 "## 总览", "", f"- 用例：{total}  通过：{passed}  失败：{total-passed}", ""]
        for idx, name in self.stage_order:                 # 已跑阶段各一节
            sec, _ = self._render_section(idx, name, self._stage_results(idx),
                                          self._stage_findings(name), with_detail=False)
            lines += ["", *sec]
        failed = [r for r in self.results if r["status"] == "fail"]
        if failed:
            lines += ["", "## 失败用例详情（汇总）", ""]
            for r in failed:
                lines += [f"### {r['id']} {r['name']}（阶段 {r.get('stage_idx')}：{r.get('stage_name')}）",
                          "```", r["error"][-3000:], "```", ""]
        lines += ["", "## 说明", "",
                  "- 「意外 HTTP 错误」中除标注「预期」外的 4xx/5xx 均需排查（可能是真实 bug）。",
                  "- 负向用例（如冲突 409、越权 4xx）已在代码中标记为预期，不计为 bug。",
                  "- 各阶段明细见 `reports/stage_NN.md`；失败截图见 `artifacts/screenshots/`；原始数据见 `reports/findings.json`。", ""]
        with open(md, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print(f"总报告：{md}")
        print(f"原始数据：{fj}")
