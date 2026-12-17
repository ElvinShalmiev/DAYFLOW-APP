import * as THREE from "./three-r143.js";
import {
  EffectComposer,
  RenderPass,
  UnrealBloomPass,
  ShaderPass,
  GammaCorrectionShader,
  CopyShader,
  GLTFLoader,
  DRACOLoader,
  OrbitControls,
} from "./three-r143.js";
import {
  SNOISE,
  finalShaders,
  PLANET_FRAGMENT,
  CLOUD_FRAGMENT,
  HALO_VERTEX,
  HALO_FRAGMENT,
  MOTE_VERTEX,
  MOTE_FRAGMENT,
  STAR_VERTEX,
  STAR_FRAGMENT,
  MARKER_VERTEX,
  MARKER_FRAGMENT,
} from "./shaders.js";
const CONFIG = Object.freeze({
  rimColor: "#c1faff",
  rimPower: 2.4,
  nightLights: 10,
  terrainDepth: 0.33,
  terrainShade: 1.3,
  oceanGlint: 0.45,
  oceanDeep: 0.12,
  oceanFlow: 3,
  oceanFlowSpeed: 0.8,
  oceanFlowScale: 2.1,
  glowColor: "#3a6cff",
  glowIntensity: 3.35,
  planetRadius: 1.95,
  spin: 0.03,
  initRotation: 2.07,
  tilt: 0.37,
  autoRotate: 0,
  cloud1Height: 1.005,
  cloud1Opacity: 0.6,
  cloud1Spin: 0.06,
  cloud2Height: 1.03,
  cloud2Opacity: 0.5,
  cloud2Spin: 0.14,
  cloud3Height: 1.075,
  cloud3Opacity: 0.5,
  cloud3Spin: 0.1,
  bgColor: "#040a1e",
  flameColor: "#3a6cff",
  flameColor2: "#c1faff",
  flameAmt: 0.15,
  atmoColor: "#9fc4ff",
  atmoCount: 320,
  atmoSize: 22,
  atmoSpeed: 0.8,
  starColor: "#cfe0ff",
  starCount: 1400,
  starSize: 1.6,
  starFlicker: 1,
  markerColor: "#ffd27a",
  markerCount: 60,
  markerSize: 16,
  markerSpeed: 0.5,
});
const LAYERS = { NONE: 0, TORUS_SCENE: 1, BLOOM_SCENE: 2, ENTIRE_SCENE: 3 };
const ASSET_BASE_URL = new URL(".", import.meta.url).href;
const PLANET_GLB = ASSET_BASE_URL + "planet.glb",
  PLANET_LIGHTS_GLB = ASSET_BASE_URL + "planet-lights.glb",
  PLANET_CLOUDS_PNG = ASSET_BASE_URL + "planet-clouds.png";
const STOPS_X = [
  { p: 0, v: 0 },
  { p: 0.32, v: -3.1 },
  { p: 0.64, v: 3.2 },
  { p: 1, v: 0 },
];
const STOPS_Y = [
  { p: 0, v: -4.5 },
  { p: 0.32, v: 0.55 },
  { p: 0.64, v: 0.45 },
  { p: 1, v: 0.15 },
];
const STOPS_S = [
  { p: 0, v: 2.15 },
  { p: 0.32, v: 1.0 },
  { p: 0.64, v: 0.92 },
  { p: 1, v: 1.12 },
];
// Play the original choreography at half speed. Scroll follows the user
// a little more closely than the ambient animation.
const PLAYBACK_RATE = 0.5,
  SCROLL_RATE = 0.65,
  ENTRY_DUR = 1.9,
  ENTRY_START_Y = -6.5;
const Lerp = (a, b, t) => a + (b - a) * t,
  clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function hexToVec3(hex) {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(
    ((n >> 16) & 255) / 255,
    ((n >> 8) & 255) / 255,
    (n & 255) / 255,
  );
}
function sample(stops, p) {
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1],
      b = stops[i];
    if (p <= b.p) {
      const t = clamp((p - a.p) / (b.p - a.p), 0, 1);
      return Lerp(a.v, b.v, t * t * (3 - 2 * t));
    }
  }
  return stops.at(-1).v;
}
const U = (value) => ({ value });
const FinalPass = {
  uniforms: {
    iTime: U(0),
    tDiffuse: U(null),
    torusTexture: U(null),
    bloomTexture: U(null),
    haloTexture: U(null),
    uBg: U(hexToVec3(CONFIG.bgColor)),
    uFlameA: U(hexToVec3(CONFIG.flameColor)),
    uFlameB: U(hexToVec3(CONFIG.flameColor2)),
    uFlameAmt: U(CONFIG.flameAmt),
  },
  ...finalShaders,
};

export function createScene(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const camera = new THREE.PerspectiveCamera(
    40,
    innerWidth / innerHeight,
    0.1,
    200,
  );
  camera.position.set(0, 0, 8);
  for (const l of [1, 2, 3]) camera.layers.enable(l);
  scene.add(camera);
  const ambient = new THREE.AmbientLight(0xffffff, 1.8),
    sun = new THREE.DirectionalLight(0xffffff, 0.8);
  sun.position.set(0, 10, 2);
  for (const light of [ambient, sun]) {
    light.layers.set(LAYERS.ENTIRE_SCENE);
    scene.add(light);
  }
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.enabled = false;
  controls.autoRotate = true;
  controls.autoRotateSpeed = CONFIG.autoRotate;
  controls.minDistance = 3.5;
  controls.maxDistance = 16;
  controls.target.set(0, 0, 0);

  // Halo, additive particles and lit geometry each have their own processing chain.
  const torusComposer = new EffectComposer(renderer);
  // Preserve faint variations before gamma correction. 8-bit linear values
  // otherwise form visible concentric bands around the halo.
  const halfFloat =
    renderer.extensions.has("EXT_color_buffer_half_float") &&
    renderer.extensions.has("OES_texture_half_float_linear");
  if (halfFloat) torusComposer.readBuffer.texture.type = THREE.HalfFloatType;
  torusComposer.renderToScreen = false;
  torusComposer.addPass(new RenderPass(scene, camera));
  torusComposer.addPass(new ShaderPass(GammaCorrectionShader));
  torusComposer.addPass(
    new UnrealBloomPass(
      new THREE.Vector2(innerWidth, innerHeight),
      0.22,
      0.2,
      0,
    ),
  );
  torusComposer.addPass(new ShaderPass(CopyShader));
  const bloomComposer = new EffectComposer(renderer);
  bloomComposer.renderToScreen = false;
  bloomComposer.addPass(new RenderPass(scene, camera));
  const particleBloom = new UnrealBloomPass(
    new THREE.Vector2(innerWidth, innerHeight),
    0.5,
    0.6,
    0,
  );
  bloomComposer.addPass(particleBloom);
  bloomComposer.addPass(new ShaderPass(GammaCorrectionShader));
  // Low-precision bloom turns dim particles into flickering squares. Both
  // ping-pong targets need the same precision. This layer never tests depth.
  for (const target of [
    bloomComposer.readBuffer,
    bloomComposer.writeBuffer,
    particleBloom.renderTargetBright,
    ...particleBloom.renderTargetsHorizontal,
    ...particleBloom.renderTargetsVertical,
  ]) {
    target.depthBuffer = false;
    if (halfFloat) target.texture.type = THREE.HalfFloatType;
  }
  const finalComposer = new EffectComposer(renderer);
  finalComposer.addPass(new RenderPass(scene, camera));
  const finalPass = new ShaderPass(FinalPass);
  finalComposer.addPass(finalPass);

  // The halo is drawn in the torus pass; initialize the unused additional sampler to black.
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;
  finalPass.uniforms.haloTexture.value = black;
  const worldGroup = new THREE.Group(),
    planetGroup = new THREE.Group(),
    cloudGroup = new THREE.Group();
  scene.add(worldGroup);
  worldGroup.add(planetGroup, cloudGroup);
  planetGroup.rotation.z = cloudGroup.rotation.z = CONFIG.tilt;
  planetGroup.rotation.y = CONFIG.initRotation;
  cloudGroup.visible = false;
  let curX = STOPS_X[0].v,
    curY = STOPS_Y[0].v,
    curS = STOPS_S[0].v,
    curP = 0,
    scrollTurn = 0,
    entry = 0,
    time = 0;
  worldGroup.position.set(curX, curY, 0);
  worldGroup.scale.setScalar(curS);
  const glowMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        uGlow: U(hexToVec3(CONFIG.glowColor)),
        uIntensity: U(CONFIG.glowIntensity),
      },
      vertexShader: HALO_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  glowMesh.scale.setScalar(CONFIG.planetRadius * 2.3);
  glowMesh.layers.set(LAYERS.TORUS_SCENE);
  glowMesh.visible = false;
  worldGroup.add(glowMesh);
  const planetTime = U(0),
    cloudTime = U(0),
    starTime = U(0),
    markerTime = U(0),
    moteTime = U(0),
    res = U(
      new THREE.Vector2(
        innerWidth * devicePixelRatio,
        innerHeight * devicePixelRatio,
      ),
    );
  function points(
    positions,
    attrs,
    uniforms,
    vertexShader,
    fragmentShader,
    depthTest,
    layer,
  ) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    for (const [name, values] of Object.entries(attrs))
      g.setAttribute(name, new THREE.Float32BufferAttribute(values, 1));
    const m = new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest,
    });
    const o = new THREE.Points(g, m);
    o.layers.set(layer);
    o.frustumCulled = false;
    return o;
  }
  const rand = Math.random;
  const mp = [],
    ms = [],
    md = [];
  for (let i = 0; i < CONFIG.atmoCount; i++) {
    mp.push(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
    ms.push(CONFIG.atmoSize * (0.4 + rand()));
    md.push(rand());
  }
  const motes = points(
    mp,
    { size: ms, seed: md },
    { uTime: moteTime, uRes: res, uColor: U(hexToVec3(CONFIG.atmoColor)) },
    MOTE_VERTEX,
    MOTE_FRAGMENT,
    false,
    LAYERS.BLOOM_SCENE,
  );
  scene.add(motes);

  const sp = [],
    sd = [],
    sb = [];
  for (let i = 0; i < CONFIG.starCount; i++) {
    const y = rand() * 2 - 1,
      a = rand() * Math.PI * 2,
      r = Math.sqrt(1 - y * y);
    sp.push(90 * r * Math.cos(a), 90 * y, 90 * r * Math.sin(a));
    sd.push(rand() * Math.PI * 2);
    sb.push(0.35 + rand() * 0.65);
  }
  const stars = points(
    sp,
    { seed: sd, bright: sb },
    {
      uTime: starTime,
      uSize: U(CONFIG.starSize),
      uFlicker: U(CONFIG.starFlicker),
      uColor: U(hexToVec3(CONFIG.starColor)),
      uRes: res,
    },
    STAR_VERTEX,
    STAR_FRAGMENT,
    true,
    LAYERS.ENTIRE_SCENE,
  );
  scene.add(stars);

  // Inject into r143 MeshStandardMaterial, retaining glTF texture handling.
  function inject(material, uniforms, declarations, varying, fragment) {
    material.customProgramCacheKey = () => varying;
    material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms);
      s.vertexShader =
        `varying vec2 ${varying};\n` +
        s.vertexShader.replace(
          /void\s+main\s*\(\s*\)\s*\{/,
          (m) => `${m}\n${varying}=uv;`,
        );
      s.fragmentShader =
        `varying vec2 ${varying};\n${declarations}\n${SNOISE}\n` +
        s.fragmentShader.replace("#include <dithering_fragment>", fragment);
    };
  }
  function makePlanetMaterial(original, nightTex) {
    const m = original.clone();
    m.metalness = 0;
    m.roughness = 1;
    m.envMapIntensity = 0;
    m.extensions = { ...m.extensions, derivatives: true };
    const uniforms = {
      time: planetTime,
      noiseScale: U(30),
      speedX: U(1.5),
      speedY: U(2),
      speedZ: U(2.5),
      rimColor: U(hexToVec3(CONFIG.rimColor)),
      nightBlendTexture: U(nightTex),
    };
    for (const key of [
      "rimPower",
      "nightLights",
      "terrainDepth",
      "terrainShade",
      "oceanGlint",
      "oceanDeep",
      "oceanFlow",
      "oceanFlowSpeed",
      "oceanFlowScale",
    ])
      uniforms[key] = U(CONFIG[key]);
    inject(
      m,
      uniforms,
      "uniform float time,noiseScale,speedX,speedY,speedZ,rimPower,nightLights,terrainDepth,terrainShade,oceanGlint,oceanDeep,oceanFlow,oceanFlowSpeed,oceanFlowScale; uniform vec3 rimColor; uniform sampler2D nightBlendTexture;",
      "vCustomUv",
      PLANET_FRAGMENT,
    );
    return m;
  }
  const cloudLayers = [
    {
      h: CONFIG.cloud1Height,
      o: CONFIG.cloud1Opacity,
      s: CONFIG.cloud1Spin,
      ry: 0,
      phase: 0,
    },
    {
      h: CONFIG.cloud2Height,
      o: CONFIG.cloud2Opacity,
      s: CONFIG.cloud2Spin,
      ry: 2.2,
      phase: 13,
    },
    {
      h: CONFIG.cloud3Height,
      o: CONFIG.cloud3Opacity,
      s: CONFIG.cloud3Spin,
      ry: 4.3,
      phase: 27,
    },
  ];
  const cloudMeshes = [];
  function addClouds(tex) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    for (const l of cloudLayers) {
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
      });
      inject(
        mat,
        {
          uTime: cloudTime,
          noiseScale: U(20),
          uSpeedX: U(1),
          uSpeedY: U(2),
          uSpeedZ: U(2),
          uOpacity: U(l.o),
          uPhase: U(l.phase),
        },
        "uniform float uTime,noiseScale,uSpeedX,uSpeedY,uSpeedZ,uOpacity,uPhase;",
        "vCloudUv",
        CLOUD_FRAGMENT,
      );
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(CONFIG.planetRadius * l.h, 64, 64),
        mat,
      );
      mesh.rotation.y = l.ry;
      mesh.renderOrder = 2;
      mesh.layers.set(LAYERS.ENTIRE_SCENE);
      cloudGroup.add(mesh);
      cloudMeshes.push({ mesh, start: l.ry, spin: l.s });
    }
  }
  function makeMarkers(mesh) {
    const g = mesh.geometry,
      p = g.attributes.position,
      uv = g.attributes.uv,
      idx = g.index;
    const tex = mesh.material.map,
      img = tex.image;
    if (!uv || !img)
      throw new Error("Land markers require a base-color texture and UVs");
    const c = document.createElement("canvas");
    // Probe individual texels instead of copying a whole 6000² map into JS.
    c.width = c.height = 1;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (tex.matrixAutoUpdate) tex.updateMatrix();
    const n = Math.floor((idx ? idx.count : p.count) / 3),
      cumulative = new Float64Array(n),
      a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      d = new THREE.Vector3(),
      e1 = new THREE.Vector3(),
      e2 = new THREE.Vector3();
    const id = (i) => (idx ? idx.getX(i) : i);
    let total = 0;
    for (let i = 0; i < n; i++) {
      a.fromBufferAttribute(p, id(i * 3));
      b.fromBufferAttribute(p, id(i * 3 + 1));
      d.fromBufferAttribute(p, id(i * 3 + 2));
      total += e1.subVectors(b, a).cross(e2.subVectors(d, a)).length() * 0.5;
      cumulative[i] = total;
    }
    const pos = [],
      seeds = [],
      q = new THREE.Vector3(),
      tu = new THREE.Vector2();
    for (
      let tries = 0;
      pos.length / 3 < CONFIG.markerCount && tries < CONFIG.markerCount * 500;
      tries++
    ) {
      const target = rand() * total;
      let lo = 0,
        hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cumulative[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      const ia = id(lo * 3),
        ib = id(lo * 3 + 1),
        ic = id(lo * 3 + 2);
      const r = Math.sqrt(rand()),
        s = rand(),
        wa = 1 - r,
        wb = r * (1 - s),
        wc = r * s;
      tu.set(
        uv.getX(ia) * wa + uv.getX(ib) * wb + uv.getX(ic) * wc,
        uv.getY(ia) * wa + uv.getY(ib) * wb + uv.getY(ic) * wc,
      );
      tex.transformUv(tu);
      const x = clamp(Math.floor(tu.x * img.width), 0, img.width - 1);
      const y = clamp(Math.floor(tu.y * img.height), 0, img.height - 1);
      ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
      const [cr, cg, cb] = ctx.getImageData(0, 0, 1, 1).data;
      if (cb > cr + 6 && cb > cg + 6) continue;
      a.fromBufferAttribute(p, ia);
      b.fromBufferAttribute(p, ib);
      d.fromBufferAttribute(p, ic);
      q.copy(a)
        .multiplyScalar(wa)
        .addScaledVector(b, wb)
        .addScaledVector(d, wc)
        .multiplyScalar(1.012);
      pos.push(q.x, q.y, q.z);
      seeds.push(rand());
    }
    if (seeds.length !== CONFIG.markerCount)
      throw Error("Could not sample land markers");
    const markers = points(
      pos,
      { seed: seeds },
      {
        uTime: markerTime,
        uColor: U(hexToVec3(CONFIG.markerColor)),
        uSize: U(CONFIG.markerSize),
        uSpeed: U(CONFIG.markerSpeed),
        uRes: res,
      },
      MARKER_VERTEX,
      MARKER_FRAGMENT,
      true,
      LAYERS.ENTIRE_SCENE,
    );
    mesh.add(markers);
  }
  function firstMesh(root) {
    let mesh;
    root.traverse((o) => {
      if (!mesh && o.isMesh) mesh = o;
    });
    if (!mesh) throw new Error("Asset contains no mesh");
    return mesh;
  }

  // The glTF models embed their WebP maps. Decode their Draco geometry in a
  // single local worker, without requiring WebAssembly or eval in the app CSP.
  const draco = new DRACOLoader()
    .setDecoderPath(ASSET_BASE_URL)
    .setDecoderConfig({ type: "js" })
    .setWorkerLimit(1);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  // Decode directly to the power-of-two sizes WebGL1 r143 would allocate.
  // Avoid retaining three 6000² bitmaps alongside their smaller GPU copies.
  loader.register((parser) => {
    if (parser.textureLoader.isImageBitmapLoader) {
      const nightOnly = parser.json.images.length === 1;
      const size = Math.min(
        renderer.capabilities.maxTextureSize,
        nightOnly ? 2048 : 4096,
      );
      parser.textureLoader.setOptions({
        premultiplyAlpha: "none",
        resizeWidth: size,
        resizeHeight: size,
      });
    }
    return { name: "DAYFLOW_texture_size" };
  });
  const textures = new Set();
  let disposed = false;
  function releaseDecoder() {
    draco.dispose();
    if (draco.workerSourceURL) URL.revokeObjectURL(draco.workerSourceURL);
  }
  async function load() {
    try {
      // Catch decoder fetch failures before r143 starts callback-only decoding.
      draco.preload();
      await draco.decoderPending;
      if (disposed) return;
      // Wait for both decoder jobs before cleanup, even on partial failure.
      const assets = await Promise.allSettled([
        loader.loadAsync(PLANET_GLB),
        loader.loadAsync(PLANET_LIGHTS_GLB),
        new THREE.TextureLoader().loadAsync(PLANET_CLOUDS_PNG),
      ]);
      const failure = assets.find((asset) => asset.status === "rejected");
      if (failure) throw failure.reason;
      if (disposed) return;
      const [model, lights, tex] = assets.map((asset) => asset.value);
      const source = firstMesh(model.scene),
        nightMesh = firstMesh(lights.scene);
      const night = nightMesh.material.map;
      if (
        !night ||
        !source.material.map ||
        !source.material.normalMap ||
        !source.material.roughnessMap
      )
        throw Error("Missing Earth textures");
      textures.add(night);
      textures.add(tex);
      nightMesh.geometry.dispose();
      nightMesh.material.dispose();
      const mesh = new THREE.Mesh(
        source.geometry,
        makePlanetMaterial(source.material, night),
      );
      source.material.dispose();
      mesh.geometry.computeBoundingSphere();
      mesh.scale.setScalar(
        CONFIG.planetRadius / mesh.geometry.boundingSphere.radius,
      );
      mesh.layers.set(LAYERS.ENTIRE_SCENE);
      planetGroup.add(mesh);
      // The separate glow pass has no scene depth. Reuse the actual land
      // geometry as a depth-only occluder so the halo stays behind Earth.
      const mask = new THREE.Mesh(
        mesh.geometry,
        new THREE.MeshBasicMaterial({ colorWrite: false }),
      );
      mask.layers.set(LAYERS.TORUS_SCENE);
      mesh.add(mask);
      makeMarkers(mesh);
      addClouds(tex);
      cloudGroup.visible = true;
      glowMesh.visible = true;
      for (const map of new Set([
        tex,
        night,
        mesh.material.map,
        mesh.material.normalMap,
        mesh.material.roughnessMap,
      ])) {
        if (disposed) return;
        renderer.initTexture(map);
        // Give pending input a chance to run between large GPU uploads.
        if (globalThis.scheduler?.yield) await scheduler.yield();
      }
    } finally {
      releaseDecoder();
    }
  }

  const composers = [torusComposer, bloomComposer, finalComposer];
  let previousDpr = 1;
  function resize(renderScale) {
    const w = Math.max(innerWidth, 1),
      h = Math.max(innerHeight, 1);
    // Each pixel also occupies several full-size post-processing targets.
    // Limit only oversized backing buffers, keeping the camera in CSS pixels.
    const fullDpr = Math.min(
      window.devicePixelRatio || 1,
      renderer.capabilities.maxTextureSize / Math.max(w, h),
      Math.sqrt(4194304 / (w * h)),
    );
    // Avoid reducing already small mobile buffers below roughly 720 × 450.
    const dpr = Math.min(
      fullDpr,
      Math.max(fullDpr * renderScale, Math.sqrt(324000 / (w * h))),
    );
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    for (const composer of composers) {
      if (dpr !== previousDpr) composer.setPixelRatio(dpr);
      composer.setSize(w, h);
    }
    renderer.getDrawingBufferSize(res.value);
    previousDpr = dpr;
  }

  function render(dt, target, reduced, seek) {
    const step = dt * PLAYBACK_RATE;
    time += step;
    entry = reduced ? 1 : Math.min(1, entry + step / ENTRY_DUR);

    // Static redraws keep their position unless explicitly seeking. Exponential
    // damping keeps the same response on slow and high-refresh displays.
    const snap = reduced && seek;
    const follow = snap ? 1 : 1 - Math.exp(-4.5 * SCROLL_RATE * dt);
    const k = snap ? 1 : 1 - Math.exp(-3.2 * SCROLL_RATE * dt),
      sideScale = clamp(innerWidth / 1200, 0.5, 1);
    curP = Lerp(curP, target, follow);
    scrollTurn = Lerp(scrollTurn, curP, k);
    curX = Lerp(curX, sample(STOPS_X, curP), k);
    curY = Lerp(curY, sample(STOPS_Y, curP), k);
    curS = Lerp(curS, sample(STOPS_S, curP), k);
    const entryY = ENTRY_START_Y * (1 - entry) ** 3;
    worldGroup.position.set(curX * sideScale, curY + entryY, 0);
    worldGroup.scale.setScalar(curS);
    planetGroup.rotation.y =
      CONFIG.initRotation + time * CONFIG.spin + scrollTurn * Math.PI * 1.6;
    planetTime.value = time / 12;
    cloudTime.value = time / 20;
    starTime.value = markerTime.value = time;
    for (const { mesh, start, spin } of cloudMeshes)
      mesh.rotation.y = start + time * spin;
    glowMesh.quaternion.copy(camera.quaternion);
    motes.position.copy(camera.position);
    controls.update();

    // The corner shader already amplifies its input. Keep the glow gentler
    // than the drifting particles, without resetting either on pause.
    moteTime.value = time * CONFIG.atmoSpeed * 2;
    finalPass.uniforms.iTime.value = time * CONFIG.atmoSpeed;
    camera.layers.set(LAYERS.TORUS_SCENE);
    torusComposer.render(step);
    camera.layers.set(LAYERS.BLOOM_SCENE);
    bloomComposer.render(step);
    // ShaderPass swaps targets. Always sample this frame's output, even on odd frames.
    finalPass.uniforms.torusTexture.value = torusComposer.readBuffer.texture;
    finalPass.uniforms.bloomTexture.value = bloomComposer.readBuffer.texture;
    camera.layers.set(LAYERS.ENTIRE_SCENE);
    finalComposer.render(step);
  }

  // Release r143's cached GL handles before the context is reinitialised.
  // Keep decoded images available for upload until the page actually unmounts.
  function releaseGPU() {
    scene.traverse((o) => {
      o.geometry?.dispose();
      if (!o.material) return;
      for (const value of Object.values(o.material))
        if (value?.isTexture) textures.add(value);
      o.material.dispose();
    });
    for (const tex of textures) tex.dispose();
    black.dispose();
    for (const composer of composers) {
      for (const pass of [...composer.passes, composer.copyPass]) {
        pass.dispose?.();
        pass.fsQuad?.dispose();
        for (const value of Object.values(pass)) {
          if (value?.isMaterial) value.dispose();
        }
        pass.separableBlurMaterials?.forEach((m) => m.dispose());
      }
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
    }
  }
  function dispose() {
    disposed = true;
    releaseDecoder();
    controls.dispose();
    releaseGPU();
    for (const tex of textures) tex.image?.close?.();
  }
  return { load, resize, render, releaseGPU, dispose };
}
export { WebGL1Renderer } from "./three-r143.js";
