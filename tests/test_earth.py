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
            executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]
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

    def test_motion_clock_and_pause(self):
        page = self.page
        page.emulate_media(reduced_motion="no-preference")
        page.set_viewport_size({"width": 360, "height": 540})
        # Step just the Earth loop and observe the final shader's actual clock.
        page.add_init_script("""
          const raf = window.requestAnimationFrame;
          const cancel = window.cancelAnimationFrame;
          let pending, clock, time;
          window.hasFrame = () => !!pending;
          window.requestAnimationFrame = fn => {
            if (fn.name !== "frame") return raf(fn);
            if (pending) throw Error("Duplicate Earth frame");
            pending = fn;
            document.getElementById("gl").dataset.queued = "true";
            return -1;
          };
          window.cancelAnimationFrame = id => {
            if (id === -1) pending = null;
            else cancel(id);
          };
          const glProto = WebGLRenderingContext.prototype;
          const lookup = glProto.getUniformLocation, write = glProto.uniform1f;
          glProto.getUniformLocation = function(program, name) {
            const loc = lookup.call(this, program, name);
            if (name === "iTime") clock = loc;
            return loc;
          };
          glProto.uniform1f = function(loc, value) {
            if (loc === clock) time = value;
            write.call(this, loc, value);
          };
          window.step = ms => {
            const next = pending;
            pending = null;
            next(ms);
            return time;
          };
          window.hide = value => {
            Object.defineProperty(document, "hidden", {value, configurable: true});
            document.dispatchEvent(new Event("visibilitychange"));
          };
          window.still = value => {
            document.body.classList.toggle("still", value);
            dispatchEvent(new Event("appearance"));
          };
        """)
        page.goto(self.url)
        page.wait_for_selector("#gl[data-queued]", state="attached")
        self.assertEqual(page.evaluate("step(1000)"), 0)
        self.assertAlmostEqual(page.evaluate("step(1050)"), 0.02)
        page.evaluate("hide(true)")
        self.assertFalse(page.evaluate("hasFrame()"))
        self.assertAlmostEqual(page.evaluate("hide(false); step(61050)"), 0.02)
        self.assertAlmostEqual(page.evaluate("step(61100)"), 0.04)
        self.assertAlmostEqual(page.evaluate("still(true); step(61150)"), 0.04)
        self.assertFalse(page.evaluate("hasFrame()"))
        self.assertAlmostEqual(page.evaluate("still(false); step(90000)"), 0.04)
        self.assertAlmostEqual(page.evaluate("step(90050)"), 0.06)
        self.assertTrue(page.evaluate("EarthBackground.ready"))
        self.assertEqual(self.errors, [])

    def test_missing_asset(self):
        self.page.route("**/planet.glb", lambda route: route.abort())
        self.open("asset-error")
        self.assertFalse(self.page.is_visible("#gl"))
