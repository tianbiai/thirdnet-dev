# -*- coding: utf-8 -*-
"""flow-test Python 骨架的单测（标准库 unittest）。

把 lib-skeletons 渲染到临时目录，注入假的 playwright 与假的登录驱动，
跑 run_all.py 的 main()，断言：
- 非交互环境变量 E2E_MODE / E2E_START / E2E_ONLY 生效（不弹菜单、按声明过滤）；
- 开跑前写 reports/plan.json（已按起始阶段与 E2E_ONLY 过滤）；
- 每条结果带 module 字段，findings.json 落盘；
- 结尾打印「[run_all] 退出码：N」且进程退出码一致；
- 失败现场截图多页时文件名不重复（harness.TestRunner，进程内注入假 playwright）；
- 首登强制改密三态：无弹窗不动 / 空密码报错 / 有密码改密并回写（web_login）；
- console 监听器按 Python 版 Playwright 的真实形状记消息（location 是字典，harness.Findings）；
- 两个骨架目录（lib-skeletons / adapt-skeletons）的全部骨架在临时副本上 py_compile（不在 assets/ 留 __pycache__）。

由 Node 侧的 e2e-orchestrator.test.mjs 调用，也可直接跑：
python scripts/skeleton-python.test.py
"""
import json
import os
import py_compile
import shutil
import subprocess
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LIB_SKELETONS = os.path.normpath(os.path.join(HERE, '..', 'assets', 'lib-skeletons'))
ADAPT_SKELETONS = os.path.normpath(os.path.join(HERE, '..', 'assets', 'adapt-skeletons'))

FAKE_WEB_LOGIN = '''# -*- coding: utf-8 -*-
"""假的登录驱动（单测注入用，真骨架的 web_login 在 adapt-skeletons）。"""

def login(h, page, user, pwd):
    return page
'''

FAKE_SYNC_API = '''# -*- coding: utf-8 -*-
"""假的 playwright.sync_api：不起真浏览器，只把生命周期记到 CALLS。"""
CALLS = []


class _Browser:
    def new_context(self, **kwargs):
        return _Context()

    def close(self):
        CALLS.append("browser.close")


class _Context:
    def set_default_timeout(self, ms):
        pass

    def new_page(self):
        raise NotImplementedError("单测不建真页面")


class _Chromium:
    def launch(self, **kwargs):
        CALLS.append("chromium.launch")
        return _Browser()


class _PW:
    chromium = _Chromium()

    def start(self):
        CALLS.append("pw.start")
        return self

    def stop(self):
        CALLS.append("pw.stop")


def sync_playwright():
    return _PW()


Request = Response = ConsoleMessage = Error = object
'''

# 默认 STAGES 引用的三个模块（骨架原样渲染即可跑通，不用改 STAGES）
TEST_00 = 'ID, NAME = "TC-01", "引导"\n\n\ndef run(h):\n    assert True\n'
TEST_01 = 'ID, NAME = "TC-02", "必失败"\n\n\ndef run(h):\n    raise RuntimeError("故意失败")\n'
TEST_02 = 'ID, NAME = "TC-03", "角色"\n\n\ndef run(h):\n    assert True\n'

# 跑 run_all 的垫片：注入假 playwright 后按 __main__ 执行 run_all.py（触发它的 sys.exit）
RUNNER = '''# -*- coding: utf-8 -*-
import os
import runpy
import sys
import types

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
sys.path.insert(0, os.path.join(here, "_fakes"))
import fake_sync_api as m

sync_api = types.ModuleType("playwright.sync_api")
for name in ("sync_playwright", "Request", "Response", "ConsoleMessage", "Error"):
    setattr(sync_api, name, getattr(m, name))
sys.modules["playwright"] = types.ModuleType("playwright")
sys.modules["playwright.sync_api"] = sync_api

sys.argv = sys.argv[1:]  # 去掉垫片自身，剩下的就是 run_all.py 的 argv
runpy.run_path(sys.argv[0], run_name="__main__")
'''


DEFAULT_STAGES = '''STAGES = [
    {"name": "基础（登录/账号/角色/权限）", "modules": [
        "tests.test_00_bootstrap",
        "tests.test_01_scaffold",
        "tests.test_02_roles",
    ]},'''
TWO_STAGE_STAGES = '''STAGES = [
    {"name": "基础", "modules": [
        "tests.test_00_bootstrap",
        "tests.test_01_scaffold",
    ]},
    {"name": "角色", "modules": [
        "tests.test_02_roles",
    ]},'''


def make_suite(tmp):
    """把骨架渲染成一个可跑的最小套件：通用层原样拷贝，用例模块按 STAGES 提供。

    落点以骨架代码的 import 为准：config.py 与 run_all.py 在套件根，state / data_factory /
    harness / sessions 在 lib/（harness 里 `from lib import state`）。
    STAGES 渲染成两个阶段，E2E_START 的阶段过滤才有得测。
    """
    shutil.copy(os.path.join(LIB_SKELETONS, 'config.py.tpl'), os.path.join(tmp, 'config.py'))
    lib_dir = os.path.join(tmp, 'lib')
    os.makedirs(lib_dir, exist_ok=True)
    shutil.copy(os.path.join(LIB_SKELETONS, 'state.py'), os.path.join(lib_dir, 'state.py'))
    shutil.copy(os.path.join(LIB_SKELETONS, 'harness.py'), os.path.join(lib_dir, 'harness.py'))
    shutil.copy(os.path.join(LIB_SKELETONS, 'sessions.py'), os.path.join(lib_dir, 'sessions.py'))
    with open(os.path.join(lib_dir, '__init__.py'), 'w', encoding='utf-8') as f:
        f.write('')
    with open(os.path.join(lib_dir, 'web_login.py'), 'w', encoding='utf-8') as f:
        f.write(FAKE_WEB_LOGIN)
    fakes_dir = os.path.join(tmp, '_fakes')
    os.makedirs(fakes_dir, exist_ok=True)
    with open(os.path.join(fakes_dir, 'fake_sync_api.py'), 'w', encoding='utf-8') as f:
        f.write(FAKE_SYNC_API)
    with open(os.path.join(tmp, '_run_runner.py'), 'w', encoding='utf-8') as f:
        f.write(RUNNER)
    tests_dir = os.path.join(tmp, 'tests')
    os.makedirs(tests_dir, exist_ok=True)
    with open(os.path.join(tests_dir, '__init__.py'), 'w', encoding='utf-8') as f:
        f.write('')
    for name, content in (('test_00_bootstrap.py', TEST_00),
                          ('test_01_scaffold.py', TEST_01),
                          ('test_02_roles.py', TEST_02)):
        with open(os.path.join(tests_dir, name), 'w', encoding='utf-8') as f:
            f.write(content)
    with open(os.path.join(LIB_SKELETONS, 'run_all.py.tpl'), encoding='utf-8') as f:
        template = f.read()
    assert DEFAULT_STAGES in template, '骨架的默认 STAGES 块变了，单测的渲染替换要跟着改'
    with open(os.path.join(tmp, 'run_all.py'), 'w', encoding='utf-8') as f:
        f.write(template.replace(DEFAULT_STAGES, TWO_STAGE_STAGES))
    return tmp


def run_runner(tmp, extra_env=None):
    env = dict(os.environ)
    for key in ('E2E_MODE', 'E2E_START', 'E2E_ONLY'):
        env.pop(key, None)
    env['PYTHONIOENCODING'] = 'utf-8'
    for key, value in (extra_env or {}).items():
        env[key] = value
    return subprocess.run(
        [sys.executable, os.path.join(tmp, '_run_runner.py'), os.path.join(tmp, 'run_all.py')],
        cwd=tmp, env=env, capture_output=True, timeout=120, stdin=subprocess.DEVNULL,
    )


class SkeletonRunAllTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='e2e-skeleton-')
        make_suite(cls.tmp)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_full_run_exit_one_plan_and_module_fields(self):
        """全量（E2E_MODE=3）：有失败退出 1，plan/findings 落盘且带 module，打印退出码行。"""
        proc = run_runner(self.tmp, {'E2E_MODE': '3'})
        self.assertEqual(proc.returncode, 1, proc.stdout.decode('utf-8', 'replace') + proc.stderr.decode('utf-8', 'replace'))
        stdout = proc.stdout.decode('utf-8', 'replace')
        self.assertIn('[run_all] 退出码：1', stdout)
        plan = json.load(open(os.path.join(self.tmp, 'reports', 'plan.json'), encoding='utf-8'))
        modules = [m for stage in plan['stages'] for m in stage['modules']]
        self.assertEqual(modules, ['tests.test_00_bootstrap', 'tests.test_01_scaffold', 'tests.test_02_roles'])
        findings = json.load(open(os.path.join(self.tmp, 'reports', 'findings.json'), encoding='utf-8'))
        self.assertEqual(len(findings['results']), 3)
        self.assertEqual({rec['module'] for rec in findings['results']}, set(modules))
        failed = [rec for rec in findings['results'] if rec['status'] == 'fail']
        self.assertEqual(len(failed), 1)
        self.assertIn('故意失败', failed[0]['error'])

    def test_start_env_filters_plan(self):
        """E2E_START=2：只声明并只跑第 2 阶段的模块（含会失败的 TC-02 之前的都不跑），退出 0。"""
        proc = run_runner(self.tmp, {'E2E_MODE': '3', 'E2E_START': '2'})
        self.assertEqual(proc.returncode, 0, proc.stdout.decode('utf-8', 'replace') + proc.stderr.decode('utf-8', 'replace'))
        self.assertIn('[run_all] 退出码：0', proc.stdout.decode('utf-8', 'replace'))
        plan = json.load(open(os.path.join(self.tmp, 'reports', 'plan.json'), encoding='utf-8'))
        self.assertEqual([m for stage in plan['stages'] for m in stage['modules']], ['tests.test_02_roles'])
        findings = json.load(open(os.path.join(self.tmp, 'reports', 'findings.json'), encoding='utf-8'))
        self.assertEqual([rec['id'] for rec in findings['results']], ['TC-03'])

    def test_only_env_filters_modules(self):
        """E2E_ONLY 只跑列出的模块；plan.json 同步过滤（编排器判未执行的依据）。"""
        proc = run_runner(self.tmp, {'E2E_MODE': '3', 'E2E_ONLY': 'tests.test_00_bootstrap,tests.test_02_roles'})
        self.assertEqual(proc.returncode, 0, proc.stdout.decode('utf-8', 'replace') + proc.stderr.decode('utf-8', 'replace'))
        plan = json.load(open(os.path.join(self.tmp, 'reports', 'plan.json'), encoding='utf-8'))
        modules = [m for stage in plan['stages'] for m in stage['modules']]
        self.assertEqual(modules, ['tests.test_00_bootstrap', 'tests.test_02_roles'])
        findings = json.load(open(os.path.join(self.tmp, 'reports', 'findings.json'), encoding='utf-8'))
        self.assertEqual([rec['id'] for rec in findings['results']], ['TC-01', 'TC-03'])


class SkeletonCompileTest(unittest.TestCase):
    def test_all_skeletons_compile(self):
        """两个骨架目录的全部 .py / .py.tpl 在临时副本上 py_compile（语法层），pyc 落到隔离目录，
        assets/ 不留 __pycache__。按目录枚举而不是点名单——此前只编 6 个 lib 文件，
        adapt-skeletons（含 web_login / selectors / test_template）改坏了没人查。"""
        tmp = tempfile.mkdtemp(prefix='e2e-skeleton-compile-')
        pyc_dir = os.path.join(tmp, '_pyc')
        os.makedirs(pyc_dir, exist_ok=True)
        try:
            count = 0
            for dir_label, skeleton_dir in (('lib', LIB_SKELETONS), ('adapt', ADAPT_SKELETONS)):
                for entry in sorted(os.listdir(skeleton_dir)):
                    if not (entry.endswith('.py') or entry.endswith('.py.tpl')):
                        continue
                    source = os.path.join(skeleton_dir, entry)
                    if not os.path.isfile(source):
                        continue
                    target = os.path.join(tmp, entry.replace('.py.tpl', '.py'))
                    shutil.copy(source, target)
                    py_compile.compile(target, cfile=os.path.join(pyc_dir, f'{dir_label}__{entry}c'), doraise=True)
                    count += 1
            # 编译的是临时副本：骨架目录里不该出现任何 __pycache__
            for skeleton_dir in (LIB_SKELETONS, ADAPT_SKELETONS):
                self.assertEqual([n for n in os.listdir(skeleton_dir) if n == '__pycache__'], [])
            self.assertGreaterEqual(count, 14)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


# ---- 进程内单测：注入假 playwright 后直接 import 骨架模块（harness / web_login） ----

def _install_fake_playwright():
    """给本进程装一个假的 playwright.sync_api：sync_playwright 不会被调到（不起浏览器），
    expect 的 to_be_visible 由被注入定位器的 _visible 决定。"""
    fake = types.ModuleType("playwright")
    sync_api = types.ModuleType("playwright.sync_api")
    sync_api.sync_playwright = lambda: None
    sync_api.Request = sync_api.Response = sync_api.ConsoleMessage = sync_api.Error = object

    def fake_expect(locator):
        visible = getattr(locator, "_visible", False)

        class _Assert:
            def to_be_visible(self, timeout=None):
                if not visible:
                    raise AssertionError("element not visible")

        return _Assert()

    sync_api.expect = fake_expect
    sys.modules["playwright"] = fake
    sys.modules["playwright.sync_api"] = sync_api


class _FillTarget:
    """get_by_label(...) 的返回：fill 记录 (label, value)。"""

    def __init__(self, log, label):
        self._log, self._label = log, label

    def fill(self, value):
        self._log.append(("fill", self._label, value))


class _ConfirmLocator:
    """改密弹窗「确定」按钮的定位器：_visible 给 expect 用，click 记录。"""

    def __init__(self, log, visible):
        self._log, self._visible = log, visible

    def click(self):
        self._log.append(("confirm.click", ""))


class _FakeDialog:
    def __init__(self, log, visible):
        self._log, self._visible = log, visible

    def get_by_role(self, role, name=None):
        return _ConfirmLocator(self._log, self._visible)

    def get_by_label(self, label):
        return _FillTarget(self._log, label)

    def wait_for(self, state, timeout):
        self._log.append(("dialog.hidden", state))


class _FakePage:
    def __init__(self, log, visible):
        self._log, self._visible = log, visible

    def get_by_role(self, role, name=None):
        if role == "dialog":
            return _FakeDialog(self._log, self._visible)
        raise AssertionError(f"unexpected get_by_role({role})")


class _FakeShotPage:
    """screenshot(path=..., full_page=...) 落一个空文件，行为与真页面一致（写成功才算截到）。"""

    def screenshot(self, path, full_page):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(b'png')


class SkeletonHelpersTest(unittest.TestCase):
    """harness.TestRunner 的失败截图与 web_login 的首登改密三态（进程内，假 playwright）。"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='e2e-skeleton-helpers-')
        os.makedirs(os.path.join(cls.tmp, 'lib'), exist_ok=True)
        shutil.copy(os.path.join(LIB_SKELETONS, 'config.py.tpl'), os.path.join(cls.tmp, 'config.py'))
        shutil.copy(os.path.join(LIB_SKELETONS, 'state.py'), os.path.join(cls.tmp, 'lib', 'state.py'))
        shutil.copy(os.path.join(LIB_SKELETONS, 'harness.py'), os.path.join(cls.tmp, 'lib', 'harness.py'))
        shutil.copy(os.path.join(ADAPT_SKELETONS, 'selectors.py.tpl'), os.path.join(cls.tmp, 'lib', 'selectors.py'))
        shutil.copy(os.path.join(ADAPT_SKELETONS, 'web_login.py.tpl'), os.path.join(cls.tmp, 'lib', 'web_login.py'))
        with open(os.path.join(cls.tmp, 'lib', '__init__.py'), 'w', encoding='utf-8') as f:
            f.write('')
        _install_fake_playwright()
        sys.path.insert(0, cls.tmp)
        import config as config_module
        import lib.harness as harness_module
        import lib.selectors as selectors_module
        import lib.web_login as web_login_module
        cls.cfg = config_module
        cls.harness_module = harness_module
        cls.selectors = selectors_module
        cls.web_login = web_login_module

    @classmethod
    def tearDownClass(cls):
        sys.path.remove(cls.tmp)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        self.cfg.FIRST_LOGIN_NEW_PWD = ''
        self.cfg.ADMIN_PWD = 'old'
        self.cfg.ensure_artifacts()

    def test_failure_screenshots_unique_names(self):
        """失败现场多页截图文件名不重复、artifacts 不重复；单页保持 fail_<编号>.png 不变。"""
        shots_dir = os.path.join(self.cfg.ARTIFACTS_DIR, 'screenshots')

        def boom(hh):
            raise RuntimeError('故意失败')

        def run_case(tc_id, pages):
            for name in os.listdir(shots_dir):
                os.remove(os.path.join(shots_dir, name))
            h = self.harness_module.Harness()
            h._pages = pages
            runner = self.harness_module.TestRunner(h)
            return runner.run(tc_id, '截图', boom, module='tests.test_x')

        rec_two = run_case('TC-90', [_FakeShotPage(), _FakeShotPage()])
        self.assertEqual(sorted(os.listdir(shots_dir)), ['fail_TC-90_1.png', 'fail_TC-90_2.png'])
        self.assertEqual(len(rec_two.get('artifacts', [])), 2)
        self.assertNotEqual(rec_two['artifacts'][0], rec_two['artifacts'][1])

        rec_one = run_case('TC-91', [_FakeShotPage()])
        single = os.path.join(shots_dir, 'fail_TC-91.png')
        self.assertEqual(os.listdir(shots_dir), ['fail_TC-91.png'])
        self.assertEqual(rec_one['artifacts'], [f'screenshot: {single}'])

    def test_forced_password_change_states(self):
        """首登强制改密三态：无弹窗不动；空密码报错且不提交；有密码改密并回写 ADMIN_PWD。"""
        log = []
        # ① 无弹窗（expect 抛 AssertionError 的路径）：什么都不做
        self.web_login._handle_forced_password_change(_FakePage(log, visible=False), 'old')
        self.assertEqual(log, [])
        self.assertEqual(self.cfg.ADMIN_PWD, 'old')
        # ② 弹窗出现但 FIRST_LOGIN_NEW_PWD 为空：直接报错，不拿空密码提交、不改 ADMIN_PWD
        with self.assertRaises(RuntimeError) as ctx:
            self.web_login._handle_forced_password_change(_FakePage(log, visible=True), 'old')
        self.assertIn('FIRST_LOGIN_NEW_PWD', str(ctx.exception))
        self.assertEqual([entry for entry in log if entry[0] == 'fill'], [])
        self.assertEqual(self.cfg.ADMIN_PWD, 'old')
        # ③ 配了新密码：填旧/新/确认三次、点确定、等弹窗消失、回写 ADMIN_PWD
        log.clear()
        self.cfg.FIRST_LOGIN_NEW_PWD = 'N3w-Pwd!'
        self.web_login._handle_forced_password_change(_FakePage(log, visible=True), 'old')
        fills = [entry for entry in log if entry[0] == 'fill']
        self.assertEqual(fills, [
            ('fill', self.selectors.LBL_OLD_PWD, 'old'),
            ('fill', self.selectors.LBL_NEW_PWD, 'N3w-Pwd!'),
            ('fill', self.selectors.LBL_CONFIRM_PWD, 'N3w-Pwd!'),
        ])
        self.assertIn(('confirm.click', ''), log)
        self.assertIn(('dialog.hidden', 'hidden'), log)
        self.assertEqual(self.cfg.ADMIN_PWD, 'N3w-Pwd!')

    def test_console_listener_records_messages_as_python_playwright_shapes_them(self):
        """console 监听器按 Python 版 Playwright 的真实形状工作：location 是字典，不是对象。

        2026-12-21 实测（Playwright for Python）：ConsoleMessage.location 返回
        {'url', 'lineNumber', 'columnNumber'} 字典。此前写成 msg.location.url，每条 console 消息
        都抛 AttributeError，console error / warning 一条也记不进 findings。
        """
        class _Msg:
            def __init__(self, type_, text, location):
                self.type = type_
                self.text = text
                self.location = location  # Python 版给的是字典；没有来源时是空串 / 0 组成的字典

        findings = self.harness_module.Findings()
        findings.on_console('TC-95', _Msg(
            'error', 'TypeError: x is not a function',
            {'url': 'http://127.0.0.1:4173/assets/index-abc.js', 'lineNumber': 12, 'columnNumber': 7}))
        findings.on_console('TC-95', _Msg('warning', '[Vue warn] Missing required prop', {'url': '', 'lineNumber': 0, 'columnNumber': 0}))
        findings.on_console('TC-95', _Msg('log', '不进 findings 的级别', {'url': '', 'lineNumber': 0, 'columnNumber': 0}))
        self.assertEqual(
            [(item['kind'], item['severity'], item['message'], item.get('url')) for item in findings.items],
            [
                ('console', 'error', 'TypeError: x is not a function', 'http://127.0.0.1:4173/assets/index-abc.js'),
                ('console', 'warning', '[Vue warn] Missing required prop', ''),
            ])


if __name__ == '__main__':
    unittest.main()
