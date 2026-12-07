"""Headless browser rendering for the agent and the user.

``render_page`` drives a headless Chromium instance, captures a screenshot,
collects console messages and page errors, and returns a text report.  The
screenshot is saved as a JPEG in the chat's workspace so the user can view it
in the side panel.
"""
import base64
import os

from backend import config as C


def render_page_playwright(url=None, html=None, width=1280, height=800,
                          full_page=False, wait_ms=1000, screenshot_path=None,
                          limit=20000):
    u = (url or "").strip() if url else None
    from playwright.sync_api import sync_playwright
    console = []
    errors = []
    title = ""
    text = ""
    final_url = "about:blank"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": int(width), "height": int(height)})
        page = context.new_page()

        def on_console(msg):
            try:
                console.append({"type": msg.type, "text": msg.text})
            except Exception:
                pass

        def on_pageerror(err):
            try:
                errors.append(str(err))
            except Exception:
                pass

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        try:
            if html is not None:
                page.set_content(str(html), wait_until="domcontentloaded", timeout=25000)
                final_url = "inline-html"
            elif u:
                target = u
                if "://" not in target:
                    target = "file://" + os.path.abspath(os.path.expanduser(target))
                page.goto(target, wait_until="domcontentloaded", timeout=25000)
                final_url = target
            try:
                page.wait_for_timeout(int(wait_ms))
            except Exception:
                pass
            try:
                title = (page.title() or "").strip()
            except Exception:
                title = ""
            try:
                text = page.inner_text("body") or ""
            except Exception:
                text = ""
            if not text.strip():
                try:
                    text = page.content() or ""
                except Exception:
                    text = ""
            if screenshot_path:
                try:
                    os.makedirs(os.path.dirname(screenshot_path) or ".", exist_ok=True)
                    page.screenshot(path=screenshot_path, full_page=bool(full_page),
                                    type="jpeg", quality=72)
                except Exception:
                    pass
        finally:
            try:
                context.close()
            except Exception:
                pass
            try:
                browser.close()
            except Exception:
                pass

    b64 = ""
    if screenshot_path and os.path.exists(screenshot_path):
        try:
            with open(screenshot_path, "rb") as f:
                b64 = base64.b64encode(f.read()).decode("ascii")
        except Exception:
            b64 = ""
    return {"url": final_url, "title": title, "text": (text or "")[:limit],
            "console": console, "errors": errors,
            "screenshot_path": screenshot_path if (screenshot_path and os.path.exists(screenshot_path)) else "",
            "screenshot_b64": b64,
            "viewport": {"width": int(width), "height": int(height)},
            "backend": "playwright"}
