// One document owns one canvas. DAYFLOW updates <article> without remounting it.
const canvas = document.getElementById("gl");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const lifecycle = new AbortController();
const { signal } = lifecycle;
let renderer, scene, frameId, timeout, last, entryStart;
const isStatic = () =>
  motion.matches || document.body.matches(".reduced, .still");
let frozen = isStatic();
let manualProgress = null,
  sizing = true,
  loaded = false,
  lost = false;

function stop() {
  cancelAnimationFrame(frameId);
  frameId = null;
  last = null;
}

function dispose(state = "disposed") {
  if (signal.aborted) return;
  lifecycle.abort();
  stop();
  clearTimeout(timeout);
  loaded = false;
  canvas.dataset.earthState = state;
  scene?.dispose();
  renderer?.dispose();
  scene = renderer = null;
}

function fail(error, state) {
  console.warn("Earth background unavailable", error);
  dispose(state);
}

function schedule() {
  if (loaded && !lost && !document.hidden && frameId == null)
    frameId = requestAnimationFrame(frame);
}

function frame(tms) {
  frameId = null;
  if (!loaded || lost || document.hidden) return;
  try {
    const reduced = isStatic();
    frozen = reduced;
    const now = tms / 1000;
    const dt = Math.max(0, Math.min(0.05, now - (last ?? now)));
    last = now;
    entryStart ??= now;
    // Switching back to animation should not replay a skipped entrance.
    if (reduced) entryStart = -Infinity;
    if (sizing) {
      scene.resize();
      sizing = false;
    }
    const range = Math.max(
      1,
      document.documentElement.scrollHeight - innerHeight,
    );
    const progress =
      manualProgress ?? Math.max(0, Math.min(1, scrollY / range));
    scene.render(now, dt, progress, reduced, now - entryStart);
    // The planet can enter the frustum several frames after the other layers.
    if (renderer.info.programs.some((p) => p.diagnostics?.runnable === false))
      throw new Error("Earth shader compilation failed");
    if (canvas.dataset.earthState !== "ready") {
      canvas.dataset.earthState = "ready";
    }
    if (!reduced) schedule();
  } catch (error) {
    fail(error, "render-error");
  }
}

function resize() {
  sizing = true;
  schedule();
}

window.EarthBackground = {
  setProgress(p) {
    manualProgress = Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : null;
    schedule();
  },
  usePageScroll() {
    this.setProgress(null);
  },
  get ready() {
    return canvas.dataset.earthState === "ready";
  },
  dispose,
};

async function mount() {
  canvas.dataset.earthState = "loading";
  const context = canvas.getContext("webgl", { antialias: true, alpha: false });
  if (!context || !context.getExtension("OES_standard_derivatives")) {
    dispose("webgl-unavailable");
    return;
  }
  const { createScene, WebGL1Renderer } = await import("./earth/scene.js");
  if (signal.aborted) return;
  renderer = new WebGL1Renderer({ canvas, context, antialias: true });
  canvas.addEventListener(
    "webglcontextlost",
    (event) => {
      event.preventDefault();
      lost = true;
      stop();
      canvas.dataset.earthState = "context-lost";
      scene?.releaseGPU();
    },
    { signal },
  );
  canvas.addEventListener(
    "webglcontextrestored",
    () => {
      lost = false;
      resize();
    },
    { signal },
  );
  scene = createScene(renderer);
  timeout = setTimeout(
    () => fail(new Error("Asset timeout"), "asset-error"),
    30000,
  );
  await scene.load();
  clearTimeout(timeout);
  if (signal.aborted) return;
  loaded = true;
  addEventListener("resize", resize, { passive: true, signal });
  // DAYFLOW signals appearance after every task edit. A frozen background
  // needs a new frame only when the actual motion preference changes.
  addEventListener(
    "appearance",
    () => {
      if (isStatic() !== frozen) schedule();
    },
    { signal },
  );
  motion.addEventListener("change", schedule, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) stop();
      else schedule();
    },
    { signal },
  );
  schedule();
}

addEventListener(
  "pagehide",
  (event) => {
    if (event.persisted) stop();
    else dispose();
  },
  { signal },
);
addEventListener("pageshow", schedule, { signal });
// Context creation can block while a previous document releases its GPU.
// Let login and navigation finish loading before starting decorative work.
function start() {
  if (signal.aborted) return;
  mount().catch((error) => fail(error, "asset-error"));
}
if (document.readyState === "complete") start();
else addEventListener("load", start, { once: true, signal });
