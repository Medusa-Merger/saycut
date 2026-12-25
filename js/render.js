// Draws one moment of the edit. The preview and the export both use this, so what you see is what you get.
import { clamp } from './dsp.js';
import { layout, captionLines, valueAt } from './model.js';
import { media } from './media.js';

// ---------- Colour, on the graphics chip ----------
/** Every look is a set of the same sliders the Adjust panel has, plus tints for shadows and highlights. */
export const LOOKS = {
  none: { name: 'Original' },
  golden: { name: 'Golden hour', temp: 0.2, contrast: 0.06, sat: 0.08, lo: [0.03, 0, -0.02], hi: [0.05, 0.02, -0.03] },
  portra: { name: 'Portrait film', temp: 0.1, contrast: -0.06, sat: -0.08, fade: 0.12, lo: [0, 0.015, 0.02], hi: [0.045, 0.02, -0.02], grain: 0.12 },
  tealrust: { name: 'Blockbuster', contrast: 0.16, sat: 0.05, lo: [-0.05, 0.02, 0.06], hi: [0.07, 0.015, -0.06] },
  coast: { name: 'Coast', temp: -0.14, exposure: 0.08, sat: 0.1, fade: 0.06, lo: [-0.03, 0.02, 0.05] },
  faded: { name: 'Faded print', fade: 0.26, contrast: -0.12, sat: -0.28, temp: 0.12, grain: 0.18, hi: [0.03, 0.02, -0.04] },
  moody: { name: 'Overcast', exposure: -0.1, contrast: 0.18, sat: -0.32, temp: -0.08, lo: [-0.01, 0.01, 0.03], vignette: 0.3 },
  vivid: { name: 'Vivid', sat: 0.38, contrast: 0.14, sharpen: 0.25 },
  night: { name: 'Neon night', contrast: 0.2, sat: 0.22, lo: [0.03, -0.03, 0.09], hi: [0.05, -0.04, 0.05], vignette: 0.25 },
  mono: { name: 'Mono', sat: -1, contrast: 0.12 },
  noir: { name: 'Noir', sat: -1, contrast: 0.42, exposure: -0.06, vignette: 0.5, grain: 0.3 },
  tape: { name: 'Home video', temp: 0.08, sat: 0.18, fade: 0.14, rgb: 0.3, scan: 0.5, grain: 0.35, blur: 0.02 },
};
export const ADJ = { exposure: 'Brightness', contrast: 'Contrast', sat: 'Colour', temp: 'Warmth', tint: 'Tint', highlights: 'Highlights', shadows: 'Shadows', fade: 'Fade', sharpen: 'Sharpen', vignette: 'Vignette', grain: 'Grain', blur: 'Blur' };
export const EFFECTS = { none: 'None', shake: 'Handheld', pulse: 'Pulse', glitch: 'Glitch', vhs: 'Tape', flash: 'Flash', dream: 'Dream', pixel: 'Pixels', spin: 'Tilt drift' };
export const MOVES = { none: 'Still', in: 'Slow push in', out: 'Slow pull out', left: 'Drift left', right: 'Drift right', up: 'Drift up', punch: 'Punch in' };
export const TRANSITIONS = { fade: 'Crossfade', dip: 'Through black', flash: 'Flash', slide: 'Slide', push: 'Push up', wipe: 'Wipe', zoom: 'Zoom through', whip: 'Whip pan', circle: 'Iris', glitch: 'Glitch', blur: 'Blur' };

const FRAG = `precision highp float; varying vec2 v; uniform sampler2D t; uniform vec2 px; uniform float T,R;
uniform float exposure,contrast,sat,temp,tint,highlights,shadows,fade,sharpen,vignette,grain,blur,rgb,scan,pixel,smear,gl; uniform vec3 lo,hi; uniform vec4 key; uniform float ksoft;
float n(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){ vec2 u=v;
 if(gl>0.){float b=floor(u.y*18.+floor(T*14.)*3.); float r=n(vec2(b,floor(T*14.))); if(r>1.-gl*.35) u.x+=(n(vec2(b,2.))-.5)*.18*gl;}
 if(pixel>0.){vec2 s=px*R*(4.+pixel*40.); u=(floor(u/s)+.5)*s;}
 vec4 c=texture2D(t,u);
 if(rgb>0.){float o=rgb*.012*(1.+gl*sin(T*31.)); c.r=texture2D(t,u+vec2(o,0.)).r; c.b=texture2D(t,u-vec2(o,0.)).b;}
 if(blur>0.||smear>0.){vec4 a=vec4(0.); for(int i=0;i<28;i++){float f=float(i),r=sqrt((f+.5)/28.),h=f*2.39996; vec2 d=smear>0.?vec2((f/27.-.5)*smear*.35,0.):vec2(cos(h),sin(h))*r*blur*vec2(.06,.06*px.y/px.x); a+=texture2D(t,clamp(u+d,.001,.999));} c=a/28.;}
 if(sharpen>0.){vec3 e=texture2D(t,u+vec2(px.x,0.)).rgb+texture2D(t,u-vec2(px.x,0.)).rgb+texture2D(t,u+vec2(0.,px.y)).rgb+texture2D(t,u-vec2(0.,px.y)).rgb; c.rgb+=(c.rgb*4.-e)*sharpen*.6;}
 float A=c.a; vec3 q=c.rgb;
 if(key.a>0.){ vec2 cc=vec2(dot(q,vec3(-.169,-.331,.5)),dot(q,vec3(.5,-.419,-.081))), kk=vec2(dot(key.rgb,vec3(-.169,-.331,.5)),dot(key.rgb,vec3(.5,-.419,-.081))); float d=distance(cc,kk);
  A*=smoothstep(key.a*.45,key.a*.45+ksoft*.3+.01,d); if(key.g>key.r&&key.g>key.b) q.g=min(q.g,max(q.r,q.b)*1.05); else if(key.b>key.r&&key.b>key.g) q.b=min(q.b,max(q.r,q.g)*1.05);}
 q*=pow(2.,exposure*1.6); q.r*=1.+temp*.22; q.b*=1.-temp*.24; q.g*=1.-tint*.14; q.r*=1.+tint*.05;
 float l=dot(q,vec3(.2126,.7152,.0722)); q+=shadows*.32*(1.-smoothstep(0.,.55,l))*(1.-l); q+=highlights*.3*smoothstep(.45,1.,l)*(highlights>0.?(1.-l*.6):l);
 q=(q-.5)*(1.+contrast*.9)+.5; l=clamp(dot(q,vec3(.2126,.7152,.0722)),0.,1.); q=mix(vec3(l),q,1.+sat);
 q+=lo*(1.-smoothstep(0.,.7,l))+hi*smoothstep(.3,1.,l); q=mix(q,q*.8+.13,fade);
 if(scan>0.) q*=1.-scan*.12*(.5+.5*sin(v.y/px.y/R*2.1));
 if(vignette!=0.){float d=distance(v,vec2(.5)); q*=1.-vignette*1.1*smoothstep(.3,.82,d);}
 if(grain>0.) q+=(n(floor(v/px/R/1.3)+fract(T*7.))-.5)*grain*.22;
 q=clamp(q,0.,1.); gl_FragColor=vec4(q*A,A);}`;
const NUM = ['exposure', 'contrast', 'sat', 'temp', 'tint', 'highlights', 'shadows', 'fade', 'sharpen', 'vignette', 'grain', 'blur', 'rgb', 'scan', 'pixel', 'smear', 'gl'];

class Grader {
  constructor() { this.c = document.createElement('canvas'); this.start(); this.c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.g = null; }); this.c.addEventListener('webglcontextrestored', () => this.start()); }
  start() {
    const g = this.c.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }); if (!g) return;
    const sh = (k, s) => { const o = g.createShader(k); g.shaderSource(o, s); g.compileShader(o); if (!g.getShaderParameter(o, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(o)); return o; };
    const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0.,1.);}')); g.attachShader(p, sh(g.FRAGMENT_SHADER, FRAG)); g.linkProgram(p); g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), g.STATIC_DRAW);
    const a = g.getAttribLocation(p, 'a'); g.enableVertexAttribArray(a); g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0);
    g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const [k, v] of [[g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE], [g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR]]) g.texParameteri(g.TEXTURE_2D, k, v);
    this.u = {}; for (const k of [...NUM, 't', 'px', 'T', 'R', 'lo', 'hi', 'key', 'ksoft']) this.u[k] = g.getUniformLocation(p, k); this.g = g;
  }
  run(src, w, h, s, T) {
    const g = this.g; if (!g) return src;
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    g.viewport(0, 0, w, h);
    try { g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src); } catch { return src; }
    for (const k of NUM) g.uniform1f(this.u[k], s[k] || 0);
    g.uniform2f(this.u.px, 1 / w, 1 / h); g.uniform1f(this.u.T, T % 100); g.uniform1f(this.u.R, Math.max(w, h) / 1024); g.uniform3fv(this.u.lo, s.lo || [0, 0, 0]); g.uniform3fv(this.u.hi, s.hi || [0, 0, 0]);
    g.uniform4fv(this.u.key, s.key || [0, 0, 0, 0]); g.uniform1f(this.u.ksoft, s.ksoft ?? 0.3);
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); return this.c;
  }
}

const hex = (h) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0x00ff00; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
/** Look, sliders and effect of an item, added up. Null when there is nothing to do. */
export function grade(it, t) {
  const look = LOOKS[it.look] || LOOKS.none, a = it.lookAmount ?? 1, s = {}; let any = false;
  for (const k in look) if (k !== 'name') { s[k] = Array.isArray(look[k]) ? look[k].map((v) => v * a) : look[k] * a; any = true; }
  for (const k in it.adj || {}) if (it.adj[k]) { s[k] = (s[k] || 0) + it.adj[k]; any = true; }
  const e = it.effect, q = it.effectAmount ?? 0.6;
  if (e === 'glitch') { const on = Math.sin(t * 5.3) + Math.sin(t * 2.1) > 0.3 ? 1 : 0.12; s.gl = q * on; s.rgb = q * on * 1.2; any = true; }
  if (e === 'vhs') { s.rgb = (s.rgb || 0) + q * 0.7; s.scan = q; s.grain = (s.grain || 0) + q * 0.3; s.fade = (s.fade || 0) + q * 0.15; any = true; }
  if (e === 'pixel') { s.pixel = q; any = true; }
  if (e === 'flash') { s.exposure = (s.exposure || 0) + Math.max(0, 1 - (t % 1) * 7) * q; any = true; }
  if (it.key?.on !== false && it.key?.color) { s.key = [...hex(it.key.color), clamp(it.key.amount ?? 0.35, 0.02, 1)]; s.ksoft = it.key.soft ?? 0.3; any = true; }
  return any ? s : null;
}

const make = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ease = (u) => u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2, out3 = (u) => 1 - (1 - u) ** 3;
const back = (u) => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;

export const CAPTIONS = {
  pop: { name: 'Pop', font: 'Archivo', weight: 900, color: '#ffffff', accent: '#ffd23f', caps: true, stroke: '#000000', size: 0.078 },
  clean: { name: 'Clean', font: 'Archivo', weight: 600, color: '#ffffff', shadow: true, size: 0.052 },
  tape: { name: 'Label', font: 'Archivo', weight: 700, color: '#16150f', bg: '#ffd23f', size: 0.056 },
  box: { name: 'Subtitle', font: 'Archivo', weight: 500, color: '#ffffff', bg: '#000000b0', size: 0.048 },
  karaoke: { name: 'Sing-along', font: 'Fredoka', weight: 700, color: '#ffffff', dim: 0.45, shadow: true, size: 0.07 },
  marker: { name: 'Handwritten', font: 'Caveat', weight: 700, color: '#ffffff', shadow: true, size: 0.09 },
  poster: { name: 'Poster', font: 'Anton', weight: 400, color: '#ffffff', caps: true, one: true, stroke: '#000000', size: 0.13, accent: '#ffffff' },
};
export const FONTS = ['Archivo', 'Anton', 'Fredoka', 'Playfair Display', 'Caveat', 'Pacifico', 'Space Mono'];

export class Renderer {
  constructor(w, h) { this.grader = new Grader(); this.size(w, h); }
  size(w, h) { if (this.w === w && this.h === h) return; this.w = w; this.h = h; this.a = make(w, h); this.b = make(w, h); this.tiny = make(32, 32); this.caps = null; }

  /** What has to be on screen at t: [{ it, m, src, layer }], src in seconds of the file. */
  static needs(p, t, L = layout(p)) {
    const out = [];
    for (const s of L) if (t >= s.start && (t < s.end || (s === L[L.length - 1] && t <= s.end + 0.05))) { const m = media.get(s.c.media); if (m) out.push({ it: s.c, m, seg: s, src: clamp(s.c.in + (t - s.start) * s.c.speed, s.c.in, Math.max(s.c.in, s.c.out - 0.02)) }); }
    for (const l of p.layers) if ((l.type === 'video' || l.type === 'image') && t >= l.start && t < l.start + l.dur) { const m = media.get(l.media); if (m) out.push({ it: l, m, layer: true, src: m.kind === 'image' ? 0 : Math.min(l.in + (t - l.start) * l.speed, m.dur - 0.03) }); }
    return out;
  }

  /** `frame(need)` gives the picture for one of the needs, or null while it loads. Returns false if anything was missing. */
  draw(g, p, t, frame, opt = {}) {
    const { w, h } = this, L = opt.layout || layout(p); let ok = true;
    const needs = Renderer.needs(p, t, L), main = needs.filter((n) => !n.layer), get = (n) => { const f = frame(n); if (!f) ok = false; return f; };
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = p.bg || '#000'; g.fillRect(0, 0, w, h);
    if (main.length > 1) {
      const [A, B] = main.slice(-2), u = clamp((t - B.seg.start) / (A.seg.tr || 0.01), 0, 1), fa = get(A);
      if (fa) this.clip(this.a.getContext('2d'), A, fa, t, true); const fb = get(B); if (fb) this.clip(this.b.getContext('2d'), B, fb, t, true);
      this.mix(g, A.it.trans?.type, u, t);
    } else if (main.length) { const f = get(main[0]); if (f) this.clip(g, main[0], f, t); }
    for (const l of p.layers) {
      if (t < l.start || t >= l.start + l.dur) continue;
      if (l.type === 'text') this.text(g, l, t - l.start);
      else if (l.type !== 'audio') { const n = needs.find((x) => x.it === l), f = n && get(n); if (f) this.overlay(g, n, f, t); }
    }
    if (p.captions.on) this.captions(g, p, t, L);
    g.restore(); return ok;
  }

  source(n, f, t) {
    const sw = f.videoWidth || f.width, sh = f.videoHeight || f.height, s = grade(n.it, t); if (!s) return [f, sw, sh];
    const k = Math.min(1, Math.max(this.w, this.h) * 1.1 / Math.max(sw, sh)), W = Math.round(sw * k), H = Math.round(sh * k), r = this.grader.run(f, W, H, s, t);
    return r === f ? [f, sw, sh] : [r, W, H];
  }
  clip(g, n, f, t, clear) {
    const { w, h } = this, c = n.it, at = t - n.seg.start, u = clamp(at / n.seg.len, 0, 1);
    if (clear) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
    const [img, sw, sh] = this.source(n, f, t), v = (k) => valueAt(c, k, at);
    let sc = v('scale'), x = v('x') * w, y = v('y') * h, r = v('rot') * Math.PI / 180;
    const m = c.move, e = c.effect, q = c.effectAmount ?? 0.6;
    if (m === 'in') sc *= 1 + 0.12 * u; if (m === 'out') sc *= 1.12 - 0.12 * u; if (m === 'punch') sc *= 1 + 0.14 * out3(clamp(at / 0.22, 0, 1));
    if (m === 'left' || m === 'right') { sc *= 1.12; x += (m === 'left' ? 1 : -1) * (0.5 - u) * 0.1 * w; } if (m === 'up') { sc *= 1.12; y += (0.5 - u) * 0.1 * h; }
    if (e === 'shake') { sc *= 1 + 0.05 * q; x += (Math.sin(t * 7.1) + Math.sin(t * 11.7 + 1)) * 0.008 * q * w; y += (Math.sin(t * 8.3 + 2) + Math.sin(t * 13.1)) * 0.007 * q * h; r += Math.sin(t * 5.7) * 0.012 * q; }
    if (e === 'pulse') sc *= 1 + 0.1 * q * Math.exp(-(t * 2 % 1) * 5); if (e === 'spin') { sc *= 1 + 0.12 * q; r += Math.sin(t * 0.9) * 0.05 * q; }
    const fill = Math.max(w / sw, h / sh), k = (c.fit === 'fill' ? fill : Math.min(w / sw, h / sh)) * sc, dw = sw * k, dh = sh * k;
    if (c.fit === 'blur' && (dw < w || dh < h)) { const T = this.tiny.getContext('2d'); T.drawImage(img, 0, 0, 32, 32); g.save(); g.globalAlpha = 1; g.imageSmoothingQuality = 'high'; const z = fill * 1.25; g.drawImage(this.tiny, (w - sw * z) / 2, (h - sh * z) / 2, sw * z, sh * z); g.fillStyle = '#0005'; g.fillRect(0, 0, w, h); g.restore(); }
    // The focus point decides which part of a wide shot stays in a tall frame.
    if (c.fit === 'fill') { const mx = Math.max(0, (dw - w) / 2), my = Math.max(0, (dh - h) / 2); x += clamp((0.5 - v('fx')) * dw, -mx, mx); y += clamp((0.5 - v('fy')) * dh, -my, my); }
    g.save(); g.globalAlpha = clamp(v('opacity') * (c.fadeIn ? clamp(at / c.fadeIn, 0, 1) : 1) * (c.fadeOut ? clamp((n.seg.len - at) / c.fadeOut, 0, 1) : 1), 0, 1);
    g.translate(w / 2 + x, h / 2 + y); g.rotate(r); g.scale(c.flip ? -1 : 1, 1); g.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    if (e === 'dream') { const T = this.tiny.getContext('2d'); T.drawImage(img, 0, 0, 32, 32); g.globalCompositeOperation = 'screen'; g.globalAlpha *= 0.5 * q; g.drawImage(this.tiny, -dw / 2, -dh / 2, dw, dh); }
    g.restore();
  }
  overlay(g, n, f, t) {
    const { w, h } = this, l = n.it, at = t - l.start, [img, sw, sh] = this.source(n, f, t), v = (k) => valueAt(l, k, at);
    let k = v('scale') * w / sw, a = v('opacity'), dy = 0; const i = clamp(at / 0.35, 0, 1), o = clamp((l.dur - at) / 0.25, 0, 1);
    if (l.anim === 'pop') { k *= Math.max(0.01, back(i)); a *= o; } else if (l.anim === 'fade') a *= i * o; else if (l.anim === 'rise') { dy = (1 - out3(i)) * 0.15 * h; a *= i * o; }
    const dw = sw * k, dh = sh * k, R = l.radius * Math.min(dw, dh) * 2;
    g.save(); g.globalAlpha = clamp(a, 0, 1); g.translate(v('x') * w, v('y') * h + dy); g.rotate(v('rot') * Math.PI / 180); if (l.blend !== 'normal') g.globalCompositeOperation = l.blend;
    const path = () => { g.beginPath(); g.roundRect ? g.roundRect(-dw / 2, -dh / 2, dw, dh, Math.min(R, dw / 2, dh / 2)) : g.rect(-dw / 2, -dh / 2, dw, dh); };
    if (l.shadow && !l.key?.color && l.blend === 'normal' && n.m.kind !== 'image') { g.save(); g.shadowColor = '#0007'; g.shadowBlur = w * 0.03; g.shadowOffsetY = w * 0.01; g.fillStyle = '#000'; path(); g.fill(); g.restore(); }
    g.save(); if (l.radius > 0) { path(); g.clip(); } g.scale(l.flip ? -1 : 1, 1); g.drawImage(img, -dw / 2, -dh / 2, dw, dh); g.restore();
    if (l.border) { g.strokeStyle = l.border; g.lineWidth = w * 0.008; path(); g.stroke(); }
    g.restore();
  }
  mix(g, type = 'fade', u, t) {
    const { w, h, a, b } = this, e = ease(u), put = (c, x = 0, y = 0, k = 1, al = 1) => { g.globalAlpha = al; g.drawImage(c, w / 2 - w * k / 2 + x, h / 2 - h * k / 2 + y, w * k, h * k); g.globalAlpha = 1; };
    const fx = (c, s) => this.grader.run(c, w, h, s, t);
    if (type === 'dip') { put(u < 0.5 ? a : b); g.globalAlpha = 1 - Math.abs(u - 0.5) * 2; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
    else if (type === 'flash') { put(u < 0.45 ? a : b); g.globalAlpha = (1 - Math.abs(u - 0.45) / 0.55) ** 1.5; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    else if (type === 'slide') { put(a, -e * w * 0.3); g.globalAlpha = 1; g.drawImage(b, (1 - e) * w, 0); }
    else if (type === 'push') { put(a, 0, -e * h); put(b, 0, (1 - e) * h); }
    else if (type === 'wipe') { put(a); g.save(); g.beginPath(); const s = e * (w + h * 0.3); g.moveTo(0, 0); g.lineTo(s, 0); g.lineTo(s - h * 0.3, h); g.lineTo(0, h); g.clip(); put(b); g.restore(); }
    else if (type === 'zoom') { put(b, 0, 0, 1.0 + 0.5 * (1 - out3(u))); put(a, 0, 0, 1 + 2.2 * e, 1 - clamp(u * 1.7, 0, 1)); }
    else if (type === 'whip') { const s = Math.sin(Math.PI * u), c = fx(u < 0.5 ? a : b, { smear: s }); put(c, u < 0.5 ? -e * w * 0.25 : (1 - e) * w * 0.25, 0, 1.5 - 0.5 * Math.abs(2 * u - 1)); }
    else if (type === 'circle') { put(a); g.save(); g.beginPath(); g.arc(w / 2, h / 2, e * Math.hypot(w, h) / 2, 0, 7); g.clip(); put(b); g.restore(); }
    else if (type === 'glitch') put(fx((u + Math.sin(u * 40) * 0.2) < 0.5 ? a : b, { gl: 1, rgb: 2.4 * Math.sin(Math.PI * u) }));
    else if (type === 'blur') { const s = Math.sin(Math.PI * u); put(fx(u < 0.5 ? a : b, { blur: s * 0.9 })); }
    else { put(a); put(b, 0, 0, 1, u); }
    g.globalAlpha = 1;
  }

  text(g, l, at, forced) {
    const { w, h } = this, v = (k) => valueAt(l, k, at), size = v('size') * w; let a = v('opacity'), sc = 1, dy = 0, dx = 0, cut = Infinity;
    const i = clamp(at / 0.32, 0, 1), o = clamp((l.dur - at) / 0.22, 0, 1);
    if (l.in === 'pop') { sc = 0.6 + 0.4 * back(i); a *= clamp(i * 3, 0, 1); } else if (l.in === 'fade') a *= i; else if (l.in === 'rise') { dy = (1 - out3(i)) * size; a *= i; } else if (l.in === 'slide') { dx = -(1 - out3(i)) * w * 0.5; a *= i; } else if (l.in === 'drop') { dy = -(1 - back(i)) * size * 1.6; a *= clamp(i * 3, 0, 1); } else if (l.in === 'type') cut = Math.floor(at * 22);
    if (l.out === 'fade') a *= o; else if (l.out === 'pop') { sc *= out3(o); } else if (l.out === 'slide') { dx += (1 - out3(o)) * w * 0.5; a *= o; }
    let s = String(l.text ?? ''); if (l.caps) s = s.toUpperCase();
    g.save(); g.globalAlpha = clamp(a, 0, 1); g.font = `${l.weight || 700} ${size}px "${l.font}", system-ui, sans-serif`; g.textBaseline = 'middle';
    const lines = wrap(g, s, l.width * w), lh = size * (l.font === 'Anton' ? 1.22 : 1.12), wid = Math.max(1, ...lines.map((x) => g.measureText(x).width)), H = lines.length * lh;
    g.translate(v('x') * w + dx, v('y') * h + dy); g.rotate(v('rot') * Math.PI / 180); g.scale(sc, sc);
    l._box = [wid / w, H / h];
    if (l.bg) { const px = size * 0.34, py = size * 0.2; g.fillStyle = l.bg; g.beginPath(); (g.roundRect || g.rect).call(g, -wid / 2 - px, -H / 2 - py, wid + 2 * px, H + 2 * py, size * 0.12); g.fill(); }
    g.textAlign = l.align; const x = l.align === 'left' ? -wid / 2 : l.align === 'right' ? wid / 2 : 0;
    lines.forEach((line, k) => {
      const y = -H / 2 + lh * (k + 0.5) + size * 0.04, shown = cut === Infinity ? line : line.slice(0, Math.max(0, cut)); cut -= line.length;
      this.ink(g, shown, x, y, size, l);
    });
    g.restore();
  }
  ink(g, s, x, y, size, st) {
    if (st.stroke) { g.lineJoin = 'round'; g.strokeStyle = st.stroke; g.lineWidth = size * 0.17; g.strokeText(s, x, y); }
    else if (st.shadow && !st.bg) { g.shadowColor = '#000a'; g.shadowBlur = size * 0.22; g.shadowOffsetY = size * 0.04; }
    g.fillStyle = st.color; g.fillText(s, x, y); g.shadowColor = 'transparent';
  }
  captions(g, p, t, L) {
    const key = JSON.stringify([p.main.map((c) => [c.id, c.in, c.out, c.speed, c.vol, c.trans?.dur]), p.captions.words, p.layers.filter((l) => l.role === 'voice').map((l) => [l.start, l.dur, l.in])]) + [...media.values()].reduce((n, m) => n + (m.wordsRev || 0), 0);
    if (this.capKey !== key) { this.capKey = key; this.caps = captionLines(p); }
    const line = this.caps.find((l) => t >= l.a && t < l.b); if (!line) return;
    const c = p.captions, st = { ...(CAPTIONS[c.style] || CAPTIONS.pop) }; if (c.color) st.color = c.color; if (c.accent) st.accent = c.accent; if (c.font) st.font = c.font;
    const { w, h } = this, size = st.size * Math.min(w, h * 0.72) * (c.size || 1), up = (s) => st.caps ? s.toUpperCase() : s;
    const now = line.words.reduce((k, x, i) => t >= x.a - 0.03 ? i : k, 0), words = st.one ? [line.words[now]] : line.words;
    g.save(); g.font = `${st.weight} ${size}px "${st.font}", system-ui, sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'left';
    const sp = g.measureText(' ').width, rows = [[]]; let x = 0;
    words.forEach((q, i) => { const s = up(q.w), W = g.measureText(s).width; if (x && x + W > w * 0.86) { rows.push([]); x = 0; } rows[rows.length - 1].push({ s, x, W, i }); x += W + sp; });
    const lh = size * 1.2, H = rows.length * lh, top = clamp(c.y * h - H / 2, size * 0.3, h - H - size * 0.3), i = clamp((t - (st.one ? words[0].a : line.a)) / 0.12, 0, 1);
    g.translate(w / 2, top + H / 2); const z = c.style === 'pop' || st.one ? 0.86 + 0.14 * back(i) : 1; g.scale(z, z); g.translate(-w / 2, -top - H / 2);
    rows.forEach((r, k) => {
      const e = r[r.length - 1], W = e.x + e.W, X = (w - W) / 2, y = top + lh * (k + 0.5);
      if (st.bg) { g.fillStyle = st.bg; g.beginPath(); (g.roundRect || g.rect).call(g, X - size * 0.32, y - lh * 0.56, W + size * 0.64, lh * 1.12, size * 0.1); g.fill(); }
      for (const q of r) { const on = !st.one && st.accent && q.i === now; g.globalAlpha = st.dim && q.i > now ? st.dim : 1; this.ink(g, q.s, X + q.x, y + size * 0.04, size, { ...st, color: on ? st.accent : st.color }); }
    });
    g.restore();
  }
}
function wrap(g, s, max) {
  const out = [];
  for (const para of s.split('\n')) { let cur = ''; for (const word of para.split(' ')) { const n = cur ? cur + ' ' + word : word; if (cur && g.measureText(n).width > max) { out.push(cur); cur = word; } else cur = n; } out.push(cur); }
  return out;
}
