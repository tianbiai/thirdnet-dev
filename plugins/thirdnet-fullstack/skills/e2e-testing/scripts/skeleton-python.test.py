# -*- coding: utf-8 -*-
"""e2e-testing Python 骨架的单测（标准库 unittest）。

把 lib-skeletons 渲染到临时目录，注入假的 playwright 与假的登录驱动，
跑 run_all.py 的 main()，断言：
- 非交互环境变量 E2E_MODE / E2E_START / E2E_ONLY 生效（不弹菜单、按声明过滤）；
- 开跑前写 reports/plan.json（已按起始阶段与 E2E_ONLY 过滤）；
- 每条结果带 module 字段，findings.json 落盘；
- 结尾打印「[run_all] 退出码：N」且进程退出码一致；
- 全部骨架在临时副本上 py_compile（不在 assets/ 留 __pycache__）。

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
        """全部骨架在临时副本上 py_compile（语法层），pyc 落到隔离目录，assets/ 不留 __pycache__。"""
        tmp = tempfile.mkdtemp(prefix='e2e-skeleton-compile-')
        pyc_dir = os.path.join(tmp, '_pyc')
        os.makedirs(pyc_dir, exist_ok=True)
        try:
            for name in ('run_all.py.tpl', 'config.py.tpl', 'calibrate.py.tpl'):
                target = os.path.join(tmp, name.replace('.py.tpl', '.py'))
                shutil.copy(os.path.join(LIB_SKELETONS, name), target)
                py_compile.compile(target, cfile=os.path.join(pyc_dir, name + 'c'), doraise=True)
            for name in ('harness.py', 'sessions.py', 'state.py'):
                target = os.path.join(tmp, name)
                shutil.copy(os.path.join(LIB_SKELETONS, name), target)
                py_compile.compile(target, cfile=os.path.join(pyc_dir, name + 'c'), doraise=True)
            # 编译的是临时副本：骨架目录里不该出现任何 __pycache__
            self.assertEqual([n for n in os.listdir(LIB_SKELETONS) if n == '__pycache__'], [])
            self.assertEqual(len(os.listdir(pyc_dir)), 6)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
