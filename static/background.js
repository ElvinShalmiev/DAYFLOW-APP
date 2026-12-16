// Gnomon. Keep the renderer independent of workspace redraws.
(() => {
  const CONFIG = {
    bgColor: "#f3e4d6",
    colorA: "#7fc9c0",
    colorB: "#f3b58c",
    colorC: "#cfe7e2",
    colorD: "#fbe6cf",
    angle: 0.4,
    contact: 0.2,
    cursor: 1,
    decay: 0.15,
    dither: 1.4,
    drift: 0.06,
    edgeCrush: 0,
    floorAmt: 0.22,
    glow: 0.08,
    grain: 0.07,
    grainAnim: 0,
    keyAmt: 0.75,
    maxDpr: 1,
    parallax: 0.003,
    pointerRadius: 0.1,
    pointerShadow: 0.45,
    radiusA: 0.35,
    radiusB: 0.28,
    ring: 0,
    scale: 0.2,
    shadowAmt: 0.5,
    sourceFar: 0.5,
    sourceSoft: 0.55,
    sourceStretch: 1.3,
    speed: 0.33,
    spread: 0.85,
    sweep: 0.05,
    vignette: 0.08,
  };
  const VERT = `#version 300 es
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(p*2.0-1.0,0.0,1.0);
}`;
  const FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 iResolution,iMouse,iLag,iTail;
uniform float iTime,iEnergy,iIntro,uScale;
uniform vec3 uBgColor,uColorA,uColorB,uColorC,uColorD;
uniform float uSpeed,uAngle,uSweep,uDrift;
uniform float uSourceFar,uSourceSoft,uKeyAmt,uFloorAmt,uSourceStretch,uRing;
uniform float uRadiusA,uRadiusB,uSpread,uContact,uDecay,uShadowAmt;
uniform float uGrain,uDither,uVignette,uEdgeCrush,uGrainAnim;
uniform float uPointerRadius,uPointerShadow,uGlow,uParallax;
float hash1(vec2 p){
 vec3 p3=fract(vec3(p.xyx)*0.1031);
 p3+=dot(p3,p3.yzx+33.33);
 return fract((p3.x+p3.y)*p3.z);
}
vec3 ramp4(float t){
 vec3 c=mix(uColorA,uColorB,smoothstep(0.00,0.38,t));
 c=mix(c,uColorC,smoothstep(0.34,0.74,t));
 return mix(c,uColorD,smoothstep(0.70,1.00,t));
}
float triDither(vec2 fc){return (hash1(fc)+hash1(fc+17.0)-1.0)/255.0;}
// As the penumbra widens, distribute the same missing light over its width.
float shade(vec2 p,vec2 c,float r,vec2 dir,vec2 nrm){
 float along=dot(p-c,dir);
 float across=dot(p-c,nrm);
 float w=max(1e-3,r+uSpread*max(0.0,along));
 float pen=exp(-(across*across)/(w*w));
 float start=smoothstep(-uContact,uContact,along);
 float far=exp(-max(0.0,along)*uDecay);
 return pen*start*far*(r/w);
}
float houseGrain(vec2 fc){
 uvec2 q=uvec2(fc)*uvec2(1597334677u,3812015801u)
  +uint(floor(iTime*24.0*uGrainAnim))*2654435769u;
 uint n=q.x^q.y; n=n*1664525u+1013904223u; n^=n>>16u; n*=2246822519u; n^=n>>13u;
 float a=float(n&0xffffu)/65535.0;
 n*=3266489917u; n^=n>>16u;
 float b=float(n&0xffffu)/65535.0;
 return a+b-1.0;
}
void main(){
 vec2 uv=(gl_FragCoord.xy-0.5*iResolution)/iResolution.y;
 uv*=uScale;
 vec2 iM=iMouse*uScale;
 float t=iTime*uSpeed;
 vec2 p=uv-iM*uParallax;
 vec2 ml=iLag-iM*uParallax;
 float a=uAngle+sin(t*0.13)*uSweep;
 vec2 dir=vec2(cos(a),sin(a));
 vec2 nrm=vec2(-dir.y,dir.x);
 vec2 src=-dir*uSourceFar;
 vec2 ds=p-src;
 float sd=length(vec2(dot(ds,dir)/max(0.05,uSourceStretch),dot(ds,nrm)))-uRing;
 float key=uKeyAmt*exp(-(sd*sd)/max(1e-4,uSourceSoft*uSourceSoft));
 float lit=key+uFloorAmt;
 vec2 ca=vec2(sin(t*0.19)*0.5,cos(t*0.23)*0.34)+vec2(-0.3,0.15)*uDrift;
 vec2 cb=vec2(cos(t*0.27+2.4)*0.45,sin(t*0.17+1.2)*0.4)+vec2(0.4,-0.2)*uDrift;
 float charge=(0.4+0.6*iEnergy)*iIntro;
 float sh=shade(p,ca,uRadiusA,dir,nrm)+shade(p,cb,uRadiusB,dir,nrm)
  +shade(p,ml,uPointerRadius,dir,nrm)*uPointerShadow*iIntro;
 lit*=1.0-uShadowAmt*clamp(sh,0.0,1.0);
 vec2 dm=p-ml;
 lit+=exp(-dot(dm,dm)/max(1e-4,uPointerRadius*uPointerRadius*6.0))*uGlow*charge;
 vec3 col=ramp4(clamp(lit,0.0,1.0));
 col=mix(col,uBgColor,0.16*dot(uv,uv));
 vec2 q=abs(gl_FragCoord.xy/iResolution*2.0-1.0);
 col*=1.0-uEdgeCrush*smoothstep(0.35,1.0,max(q.x,q.y));
 col*=1.0-uVignette*dot(uv,uv);
 float hgL=clamp(dot(col,vec3(0.299,0.587,0.114)),0.0,1.0);
 col+=houseGrain(gl_FragCoord.xy)*uGrain*mix(1.0,4.0*hgL*(1.0-hgL),0.6);
 col+=triDither(gl_FragCoord.xy)*uDither;
 fragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;
  const canvas = document.getElementById("gl");
  canvas.hidden = true;
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) return;
  let program,
    locations,
    raf = 0,
    visible = true,
    dirty = true,
    clock = 0,
    prev = performance.now(),
    intro = 0,
    seeded = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const paused = () =>
    reduced.matches || document.body.matches(".still,.reduced");
  const P = { tx: 0, ty: 0, hx: 0, hy: 0, mx: 0, my: 0, sx: 0, sy: 0, e: 0 };
  function aim(e) {
    if (paused() || !CONFIG.cursor) return;
    P.tx = ((e.clientX / innerWidth - 0.5) * innerWidth) / innerHeight;
    P.ty = 0.5 - e.clientY / innerHeight;
    if (!seeded) {
      seeded = true;
      P.hx = P.mx = P.sx = P.tx;
      P.hy = P.my = P.sy = P.ty;
    }
  }
  for (const event of ["pointermove", "pointerdown"])
    addEventListener(event, aim, { passive: true });
  const loc = (n) =>
    n in locations
      ? locations[n]
      : (locations[n] = gl.getUniformLocation(program, n));
  const hexToVec3 = (hex) =>
    hex
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16) / 255);
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, CONFIG.maxDpr);
    const w = Math.max(1, Math.round(innerWidth * dpr)),
      h = Math.max(1, Math.round(innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(loc("iResolution"), w, h);
    dirty = false;
  }
  function schedule() {
    if (!raf && program && visible && !document.hidden)
      raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    raf = 0;
    if (!program || !visible || document.hidden) return;
    if (dirty) resize();
    const dt = paused() ? 0 : Math.min(50, Math.max(4.167, now - prev)) * 0.001;
    prev = now;
    clock += dt;
    const kh = 1 - Math.exp(-5.6 * dt),
      km = 1 - Math.exp(-2.4 * dt),
      ks = 1 - Math.exp(-1.15 * dt);
    P.hx += (P.tx - P.hx) * kh;
    P.hy += (P.ty - P.hy) * kh;
    P.mx += (P.hx - P.mx) * km;
    P.my += (P.hy - P.my) * km;
    P.sx += (P.mx - P.sx) * ks;
    P.sy += (P.my - P.sy) * ks;
    const ex = P.hx - P.sx,
      ey = P.hy - P.sy;
    const want = Math.min(Math.sqrt(ex * ex + ey * ey) * 5.5, 1);
    P.e += (want - P.e) * (1 - Math.exp(-(want > P.e ? 4.5 : 0.42) * dt));
    intro += ((seeded ? 1 : 0) - intro) * (1 - Math.exp(-3 * dt));
    gl.uniform1f(loc("iTime"), clock);
    gl.uniform1f(loc("iIntro"), intro);
    gl.uniform1f(loc("iEnergy"), P.e);
    gl.uniform2f(loc("iMouse"), P.hx, P.hy);
    gl.uniform2f(loc("iLag"), P.mx, P.my);
    gl.uniform2f(loc("iTail"), P.sx, P.sy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (dt) schedule();
  }
  function init() {
    try {
      locations = {};
      program = gl.createProgram();
      for (const [type, src] of [
        [gl.VERTEX_SHADER, VERT],
        [gl.FRAGMENT_SHADER, FRAG],
      ]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindVertexArray(gl.createVertexArray());
      for (const [k, v] of Object.entries(CONFIG)) {
        if (k === "maxDpr" || k === "cursor") continue;
        const l = loc("u" + k[0].toUpperCase() + k.slice(1));
        if (typeof v === "string") gl.uniform3fv(l, hexToVec3(v));
        else gl.uniform1f(l, v);
      }
      dirty = true;
      canvas.hidden = false;
      frame(performance.now());
    } catch (error) {
      program = null;
      canvas.hidden = true;
      console.warn(error);
    }
  }
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    raf = 0;
    program = null;
    canvas.hidden = true;
  });
  canvas.addEventListener("webglcontextrestored", init);
  addEventListener(
    "resize",
    () => {
      dirty = true;
      schedule();
    },
    { passive: true },
  );
  document.addEventListener("visibilitychange", schedule);
  reduced.addEventListener("change", schedule);
  addEventListener("appearance", schedule);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }).observe(canvas);
  init();
})();
