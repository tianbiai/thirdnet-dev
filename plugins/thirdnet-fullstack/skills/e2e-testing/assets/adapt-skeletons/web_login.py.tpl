# -*- coding: utf-8 -*-
"""Web 后台登录驱动（纯 UI，原则 #1）。

【这是模板】机制通用；{{ADAPT}} 点：placeholder/按钮文案取自真实登录页；
验证码字段是否出现按真实页面探测（dev 通常关闭）；登录后落地的首页路由按项目改。
"""
import config as cfg
from lib import selectors as S
from playwright.sync_api import expect


def login(h, page, user=None, pwd=None):
    """驱动真实登录表单。验证码字段若存在则填占位值（dev 多关闭；若开启且无法识别，
    会在后续断言处暴露——届时把校准点写进 README）。"""
    user = user or cfg.ADMIN_USER
    pwd = pwd or cfg.ADMIN_PWD
    page.goto(f"{cfg.BASE_URL_WEB}/login")          # {{ADAPT}} 登录路由
    page.wait_for_load_state("networkidle")
    page.get_by_placeholder(S.LOGIN_USER_PH).fill(user)
    page.get_by_placeholder(S.LOGIN_PWD_PH).fill(pwd)
    captcha = page.get_by_placeholder(S.LOGIN_CAPTCHA_PH)
    if captcha.count() and captcha.first.is_visible():
        captcha.first.fill("abcd")
    page.get_by_role("button", name=S.LOGIN_BTN_TEXT).click()
    page.wait_for_load_state("networkidle")               # 登录请求落地后再判断有没有强制改密弹窗
    _handle_forced_password_change(page, old_pwd=pwd)   # 首次登录强制改密（种子账号必现）
    # 登录成功后离开 /login 并加载动态路由
    page.wait_for_url(lambda u: "/login" not in u, timeout=cfg.TIMEOUT)
    page.wait_for_load_state("networkidle")
    page.goto(f"{cfg.BASE_URL_WEB}/welcome")        # {{ADAPT}} 进工作台确保动态路由注册完成
    page.wait_for_load_state("networkidle")


def _handle_forced_password_change(page, old_pwd):
    """首次登录强制改密弹窗（ThirdNet 模板：种子账号第一次登录必现——标题「首次登录请修改密码」，
    不可关闭，不改密就一直停在登录页）。弹窗出现就改密；不出现（账号已激活）则什么都不做。
    新密码取 cfg.FIRST_LOGIN_NEW_PWD（须满足项目密码策略且不与旧密码相同），并回写 cfg.ADMIN_PWD，
    让同一轮里的后续登录用新密码。FIRST_LOGIN_NEW_PWD 留空表示不自动改密——此时弹窗出现会直接
    抛 RuntimeError（不拿空密码去提交，那会把密码真的改空）。"""
    dialog = page.get_by_role("dialog")
    confirm = dialog.get_by_role("button", name=S.BTN_CHANGE_PWD_OK)   # {{ADAPT}} 按真实文案
    try:
        expect(confirm).to_be_visible(timeout=min(3000, cfg.TIMEOUT // 4))
    except AssertionError:
        return                                          # 没有强制改密弹窗
    new_pwd = cfg.FIRST_LOGIN_NEW_PWD
    if not new_pwd:
        raise RuntimeError(
            "检测到首次登录强制改密弹窗，但 FIRST_LOGIN_NEW_PWD 为空（留空表示不自动改密）。"
            "用 E2E_FIRST_LOGIN_NEW_PWD 提供一个满足项目密码策略且不与旧密码相同的新密码，"
            "或改用已激活的账号（保证 ADMIN_USER 不是首次登录的种子账号）。"
        )
    dialog.get_by_label(S.LBL_OLD_PWD).fill(old_pwd)            # {{ADAPT}} 按真实 label
    dialog.get_by_label(S.LBL_NEW_PWD).fill(new_pwd)            # {{ADAPT}} 按真实 label
    dialog.get_by_label(S.LBL_CONFIRM_PWD).fill(new_pwd)        # {{ADAPT}} 按真实 label
    confirm.click()
    dialog.wait_for(state="hidden", timeout=cfg.TIMEOUT)
    cfg.ADMIN_PWD = new_pwd


def logout(h, page):
    """清除会话后回到登录页。"""
    try:
        page.evaluate("() => { sessionStorage.clear(); localStorage.clear(); }")
    except Exception:
        pass
    page.goto(f"{cfg.BASE_URL_WEB}/login")
    page.wait_for_load_state("networkidle")


def switch_user(h, page, user, pwd):
    logout(h, page)
    login(h, page, user, pwd)
