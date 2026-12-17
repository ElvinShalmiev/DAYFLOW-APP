"""Optional browser integration test. Requires Playwright and Chromium."""
import json
from pathlib import Path
import secrets
import tempfile
import threading
import unittest
from app import Sessions, Handler, ThreadingHTTPServer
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
            server.test_key = secrets.token_hex(12)
            server.store.initialize(server.test_key)
            server.sessions = Sessions(server.store)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                import shutil
                browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=[
                    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                ])
                p = browser.new_page(reduced_motion="reduce")
                p.clock.install()

                def unlock():
                    expect(p.locator(".app")).to_be_hidden()
                    p.fill("#password", server.test_key)
                    p.press("#password", "Enter")
                    expect(p.locator(".app")).to_be_visible()

                p.set_default_timeout(20000)
                errors = []
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.goto('http://127.0.0.1:%s/' % server.server_port)
                p.fill("#password", "incorrect")
                p.click("#reveal")
                expect(p.locator("#password")).to_have_attribute("type", "text")
                p.click("#unlock")
                expect(p.locator("#error")).to_contain_text("Incorrect")
                unlock()
                p.click("nav [data-page=Settings]")
                p.click("#logout")
                p.wait_for_selector("#password")
                unlock()
                p.clock.fast_forward(901000)
                p.wait_for_selector("#password")
                unlock()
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
                unlock()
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
                unlock()
                p.click('#end')
                expect(p.locator('#note')).to_have_value('Test note')
                p.click('[data-page=Settings]')
                p.click('#backup')
                p.wait_for_selector('.restore')
                p.goto('http://127.0.0.1:%s/index.html' % server.server_port)
                p.wait_for_selector("#confirmPassword")
                p.fill("#password", server.test_key)
                p.fill("#confirmPassword", server.test_key + "x")
                p.click("#unlock")
                expect(p.locator("#error")).to_contain_text("match")
                p.fill("#password", server.test_key)
                p.fill("#confirmPassword", server.test_key)
                p.click("#unlock")
                p.wait_for_selector("#quick")
                p.reload()
                p.fill("#password", "incorrect")
                p.click("#reveal")
                expect(p.locator("#password")).to_have_attribute("type", "text")
                p.click("#unlock")
                expect(p.locator("#error")).to_contain_text("Incorrect")
                unlock()
                p.click("nav [data-page=Settings]")
                p.click("#logout")
                p.wait_for_selector("#password")
                unlock()
                p.clock.fast_forward(901000)
                p.wait_for_selector("#password")
                unlock()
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
                unlock()
                p.wait_for_selector("body.dark.reduced")
                expect(p.locator(".title")).to_have_text("Priority test")
                p.check(".row input")
                p.wait_for_selector("#expand")
                p.reload()
                unlock()
                p.click("#expand")
                expect(p.locator(".row input")).to_be_checked()
                p.click("nav [data-page=Settings]")
                p.click("#export")
                backup_key = secrets.token_urlsafe(20)
                p.fill("#backupPass", backup_key)
                p.fill("#backupConfirm", backup_key)
                with p.expect_download() as download:
                    p.click("#submitTransfer")
                portable = Path(tmp) / "backup.dayflow"
                download.value.save_as(portable)
                self.assertNotIn("Priority test", portable.read_text())
                p.click("#logout")
                p.wait_for_selector("#password:enabled")
                stored = p.evaluate("""() => new Promise(resolve => {
                  const r = indexedDB.open("DAYFLOW-APP");
                  r.onsuccess = () => {
                    const q = r.result.transaction("workspace").objectStore("workspace").get("daily");
                    q.onsuccess = () => {resolve(q.result);r.result.close()};
                  };
                })""")
                self.assertNotIn("Priority test", json.dumps(stored))
                self.assertNotIn("data", stored)
                self.assertEqual(stored["format"], "DAYFLOW-2")
                p.goto("http://127.0.0.1:%s/" % server.server_port)
                unlock()
                p.click("nav [data-page=Settings]")
                p.set_input_files("#file", portable)
                p.fill("#backupPass", backup_key + "x")
                p.click("#submitTransfer")
                expect(p.locator("#transferError")).to_contain_text("Incorrect")
                p.fill("#backupPass", backup_key)
                p.once("dialog", lambda dialog: dialog.accept())
                p.click("#submitTransfer")
                expect(p.locator("dialog")).not_to_be_visible()
                p.click("nav [data-page=Today]")
                p.click("#expand")
                expect(p.locator(".title")).to_have_text("Priority test")
                for width in [1280, 375]:
                    p.set_viewport_size(dict(width=width, height=940))
                    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                self.assertEqual(errors, [])
                browser.close()
            finally:
                server.shutdown()

    def test_browser_migration(self):
        import shutil
        with ThreadingHTTPServer(('127.0.0.1', 0), PreviewHandler) as server, sync_playwright() as pw:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=[
                    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                ])
                p = browser.new_page(reduced_motion='reduce')
                p.route("**/background.js", lambda route: route.fulfill(body="", content_type="text/javascript"))
                base = 'http://127.0.0.1:%s/' % server.server_port
                p.goto(base)
                p.evaluate("""() => new Promise((resolve,reject) => {
                  const request = indexedDB.open("DAYFLOW-APP",1);
                  request.onupgradeneeded = () => request.result.createObjectStore("workspace");
                  request.onsuccess = () => {
                    const store = request.result;
                    const tx = store.transaction("workspace","readwrite");
                    const data = emptyWorkspace();
                    create(data,"Legacy synthetic task",today());
                    tx.objectStore("workspace").put({rev:4,data}, "daily");
                    tx.oncomplete = () => {store.close();resolve()};
                    tx.onabort = reject;
                  };
                })""")
                p.goto(base + 'index.html')
                expect(p.locator('#unlock')).to_have_text('Encrypt existing tasks')
                key = secrets.token_urlsafe(22)
                p.fill('#password', key)
                p.fill('#confirmPassword', key)
                p.click('#unlock')
                expect(p.locator('.title')).to_have_text('Legacy synthetic task')
                p.reload()
                expect(p.locator('#unlock')).to_have_text('Unlock')
                p.fill('#password', key)
                p.press('#password', 'Enter')
                expect(p.locator('.title')).to_have_text('Legacy synthetic task')
                self.assertTrue(p.evaluate("""() => {
                  const bad=emptyWorkspace();
                  create(bad,'test',today()).priority='Unknown';
                  try {Vault.validate(bad); return false} catch {return true}
                }"""))
                self.assertTrue(p.evaluate("""async () => {
                  const secret = crypto.randomUUID();
                  const copy=await Vault.pack(secret, emptyWorkspace());
                  copy.iv = btoa(new Uint8Array(12).join('').slice(0,12));
                  try {await Vault.unpack(secret,copy);return false} catch {return true}
                }"""))
                browser.close()
            finally:
                server.shutdown()
