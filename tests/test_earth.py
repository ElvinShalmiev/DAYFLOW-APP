"""Exercise the real r143 renderer through the loopback server, with no user data."""
import shutil
import threading
import unittest

from app import Handler, ThreadingHTTPServer

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


@unittest.skipUnless(sync_playwright, "Playwright not installed")
class EarthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.addClassCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_port}/"
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader"]
        )
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page(
            reduced_motion="reduce", viewport={"width": 800, "height": 560}
        )
        self.addCleanup(self.page.close)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

    def open(self, state):
        self.page.goto(self.url)
        self.page.wait_for_selector(f'#gl[data-earth-state="{state}"]', state="attached")
        self.assertTrue(self.page.is_visible("#password"))
        self.assertEqual(self.page.locator("canvas").count(), 1)
        self.page.click("#reveal")
        self.assertEqual(self.page.get_attribute("#password", "type"), "text")
        self.assertEqual(self.errors, [])

    def test_layers_and_resize(self):
        # Observe real draw calls. No changes to rendering, timing or shader inputs.
        self.page.add_init_script("""
          const proto = WebGLRenderingContext.prototype;
          const arrays = proto.drawArrays, elements = proto.drawElements;
          window.points = [];
          window.shells = 0;
          proto.drawArrays = function(mode, first, count) {
            if (mode === this.POINTS) points.push(count);
            return arrays.apply(this, arguments);
          };
          proto.drawElements = function(mode, count) {
            if (count === 64 * 63 * 6) window.shells++;
            return elements.apply(this, arguments);
          };
        """)
        self.open("ready")
        self.assertEqual(sorted(self.page.evaluate("points")), [60, 320, 1400])
        self.assertEqual(self.page.evaluate("shells"), 3)
        self.assertEqual(self.page.evaluate("gl.getContext('webgl').getError()"), 0)
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.wait_for_selector('#gl[width="390"][height="844"]')
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        self.page.evaluate("EarthBackground.dispose()")
        self.assertFalse(self.page.is_visible("#gl"))

    def test_webgl_fallback(self):
        self.page.add_init_script("HTMLCanvasElement.prototype.getContext = () => null")
        self.open("webgl-unavailable")
        self.assertFalse(self.page.is_visible("#gl"))

    def test_missing_asset(self):
        self.page.route("**/planet.glb", lambda route: route.abort())
        self.open("asset-error")
        self.assertFalse(self.page.is_visible("#gl"))
