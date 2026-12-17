// One document owns one canvas. DAYFLOW updates <article> without remounting it.
const canvas = document.getElementById("gl");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const lifecycle = new AbortController();
const { signal } = lifecycle;
let renderer, scene, frameId, timeout, last;
const isStatic = () =>
  motion.matches || document.body.matches(".reduced, .still");
let frozen = isStatic();
let slowFrames = 0,
  renderScale = 1;
let manualProgress = null,
  seek = true,
  sizing = true,
  loaded = false,
  lost = false;

function stop() {
  cancelAnimationFrame(frameId);
  frameId = null;
  last = null;
  slowFrames = 0;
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
    // Only visible, animated frames advance the shared scene clock. The first
    // frame after a pause or context loss redraws the exact previous instant.
    const reduced = isStatic();
    const dt =
      reduced || frozen || last == null
        ? 0
        : Math.max(0, Math.min(0.4, (tms - last) / 1000));
    last = tms;
    // A sustained rate below 15 fps warrants a smaller drawing buffer.
    // Adjust once to avoid oscillating, and keep still frames at full quality.
    slowFrames = dt > 1 / 15 ? slowFrames + 1 : 0;
    if (renderScale === 1 && slowFrames === 6) {
      renderScale = dt > 0.15 ? 0.6 : 0.8;
      sizing = true;
    }
    if (renderScale < 1 && reduced !== frozen) sizing = true;
    frozen = reduced;
    if (sizing) {
      scene.resize(reduced ? 1 : renderScale);
      sizing = false;
    }
    // A few pixels of overflow (e.g. the mobile keyboard or a new row)
    // must not send the globe along its entire path.
    const range = Math.max(
      1,
      innerHeight,
      document.documentElement.scrollHeight - innerHeight,
    );
    const progress =
      manualProgress ?? Math.max(0, Math.min(1, scrollY / range));
    scene.render(dt, progress, reduced, seek);
    seek = false;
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
    seek = true;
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
