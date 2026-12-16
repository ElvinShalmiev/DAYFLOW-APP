"""Optional browser integration test. Requires Playwright and Chromium."""
import tempfile
import threading
import unittest
from app import Handler, ThreadingHTTPServer
from database import Store

try:
    from playwright.sync_api import sync_playwright, expect
except ImportError:
    sync_playwright = None


class PreviewHandler(Handler):
    def do_GET(self):
        if self.path == "/index.html":
            self.path = "/"
        super().do_GET()


@unittest.skipUnless(sync_playwright, 'Playwright not installed')

class Browser(unittest.TestCase):
    def test_workflow(self):
        with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), PreviewHandler) as server, sync_playwright() as pw:
            server.store = Store(tmp)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                import shutil
                browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
                p = browser.new_page()
                p.set_default_timeout(3500)
                errors = []
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.goto('http://127.0.0.1:%s/' % server.server_port)
                p.wait_for_selector('#quick')
                assert p.locator('.row').count() == 0
                p.fill('#quick', '<img src=x> & example')
                p.press('#quick', 'Enter')
                p.click('.title')
                p.fill('[name=notes]', 'One')
                p.wait_for_timeout(900)
                p.fill('[name=notes]', 'Two')
                p.wait_for_timeout(900)
                p.reload()
                p.click('.title')
                expect(p.locator('[name=notes]')).to_have_value('Two')
                assert not p.locator('img').count()
                p.click('#close')
                p.check('.row input')
                p.click('#expand')
                p.uncheck('.row input')
                p.click('.title')
                p.click('#plan')
                p.click('nav [data-page=Tomorrow]')
                p.wait_for_selector('.title')
                p.fill('#quick', 'Second')
                p.press('#quick', 'Enter')
                p.get_by_text('Second', exact=True).click()
                p.click('#up')
                expect(p.locator('.title').first).to_have_text('Second')
                p.click('nav [data-page=Today]')
                p.fill('#search', 'Second')
                p.wait_for_selector('.title')
                p.click('#end')
                p.fill('#note', 'Test note')
                p.press('#note', 'Tab')
                p.wait_for_timeout(200)
                p.reload()
                p.click('#end')
                expect(p.locator('#note')).to_have_value('Test note')
                p.click('[data-page=Settings]')
                p.click('#backup')
                p.wait_for_selector('.restore')
                p.goto('http://127.0.0.1:%s/index.html' % server.server_port)
                p.wait_for_selector('#quick')
                self.assertEqual(p.locator('.row').count(), 0)
                p.select_option("#priority", "High")
                p.fill("#quick", "Priority test")
                p.press("#quick", "Enter")
                expect(p.locator(".row").filter(has_text="Priority test").locator(".High")).to_have_count(1)
                p.click("nav [data-page=Settings]")
                p.select_option("[data-pref=motion]", "Reduced")
                p.select_option("[data-pref=theme]", "Dark")
                p.reload()
                p.wait_for_selector("body.dark.reduced")
                expect(p.locator(".title")).to_have_text("Priority test")
                p.check(".row input")
                p.wait_for_selector("#expand")
                p.reload()
                p.click("#expand")
                expect(p.locator(".row input")).to_be_checked()
                for width in [1280, 375]:
                    p.set_viewport_size(dict(width=width, height=940))
                    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                self.assertEqual(errors, [])
                browser.close()
            finally:
                server.shutdown()
