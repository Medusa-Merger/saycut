// Plays the edit. The sound card is the clock; pictures follow it.
import { SR, clamp } from './dsp.js';
import { media, urlOf, imageOf, stillOf } from './media.js';
import { layout, duration, clipAt } from './model.js';
import { Renderer } from './render.js';
import { mix } from './mix.js';

const CHUNK = SR / 2, SHORT = 0.24, mid = (s) => s.c.in + (s.c.out - s.c.in) / 2, brief = (s) => s && s.len < SHORT && media.get(s.c.media)?.kind === 'video';
export class Player {
  constructor(canvas, project, onTime) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.project = project; this.onTime = onTime; this.t = 0; this.playing = false; this.pool = new Map(); this.run = 0;
    this.host = document.createElement('div'); this.host.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:.01;pointer-events:none;z-index:-1'; this.host.ariaHidden = 'true'; document.body.append(this.host);
    this.buf = document.createElement('canvas'); this.R = new Renderer(2, 2); this.resize();
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
  }
  resize() { const p = this.project(), k = (matchMedia('(min-width:900px)').matches ? 720 : 576) / Math.min(p.w, p.h), w = Math.round(p.w * k), h = Math.round(p.h * k); if (this.buf.width !== w || this.buf.height !== h || this.cv.width !== w) { for (const c of [this.cv, this.buf]) { c.width = w; c.height = h; } this.R.size(w, h); } this.bg = this.buf.getContext('2d', { alpha: false }); this.refresh(); }

  // ---------- Pictures ----------
  video(id, m, src, live) {
    let e = this.pool.get(id);
    if (!e) { // carry on with the same player across a cut in one shot, when it is already in the right place
      for (const [k, o] of this.pool) if (o.m === m && !live.has(k) && Math.abs(o.v.currentTime - src) < 0.2) { this.pool.delete(k); this.pool.set(id, o); return o; }
      if (this.pool.size >= 6) for (const [k, o] of this.pool) if (!live.has(k)) { this.drop(k, o); break; }
      const v = document.createElement('video'); v.muted = true; v.defaultMuted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.disablePictureInPicture = true; v.src = urlOf(m); this.host.append(v);
      e = { v, m, want: -1 }; for (const n of ['seeked', 'loadeddata', 'canplay']) v.addEventListener(n, () => { if (!this.playing) this.refresh(); }); this.pool.set(id, e); this.prime(e);
    }
    return e;
  }
  /** Phones don't load pictures until a video has been told to play, so do that once, silently. */
  prime(e) { const { v } = e; e.primed = true; v.play().then(() => { if (!this.playing) { v.pause(); this.refresh(); } }).catch(() => {}); }
  drop(k, o) { this.pool.delete(k); o.v.pause(); o.v.removeAttribute('src'); o.v.load(); o.v.remove(); }
  draw() {
    const p = this.project(), L = this.L ||= layout(p), t = this.t, needs = Renderer.needs(p, t, L), live = new Set(needs.map((n) => n.it.id)), got = new Map(); let miss = false;
    if (this.playing) for (const s of L) if (s.start > t && s.start < t + 1.4 && !brief(s) && !live.has(s.c.id)) { const m = media.get(s.c.media); if (m?.kind === 'video') { live.add(s.c.id); const e = this.video(s.c.id, m, s.c.in, live); if (e.v.paused && Math.abs(e.v.currentTime - s.c.in) > 0.05 && !e.v.seeking && e.v.readyState) e.v.currentTime = s.c.in; } }
    for (const s of L) if (brief(s) && s.start < t + 4 && s.end > t) stillOf(media.get(s.c.media), mid(s), () => { if (!this.playing) this.refresh(); });
    for (const n of needs) {
      if (brief(n.seg) || n.hold) { const c = stillOf(n.m, n.hold ? n.src : mid(n.seg), () => { if (!this.playing) this.refresh(); }); if (c) got.set(n.it.id, c); else miss = true; continue; }
      if (n.m.kind === 'image') { const i = imageOf(n.m); if (i) got.set(n.it.id, i); else miss = true; continue; }
      const { v } = this.video(n.it.id, n.m, n.src, live), sp = n.it.speed || 1;
      if (this.playing) {
        const off = v.currentTime - n.src, r = clamp(sp, 0.07, 16);
        if (v.paused) { if (Math.abs(off) > 0.08 && !v.seeking) v.currentTime = n.src; v.playbackRate = r; v.play().catch(() => {}); }
        else if (Math.abs(off) > 0.35 * Math.max(1, sp) && !v.seeking) v.currentTime = n.src + 0.04 * sp;
        else { const want = Math.abs(off) > 0.05 ? clamp(r * (1 - off * 0.6), 0.07, 16) : r; if (Math.abs(v.playbackRate - want) > 0.01) v.playbackRate = want; }
      } else { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - n.src) > 0.012 && !v.seeking) v.currentTime = n.src; }
      if (v.readyState >= 2) got.set(n.it.id, v); else miss = true;
    }
    for (const [k, o] of this.pool) if (!live.has(k) && !o.v.paused) o.v.pause();
    this.R.draw(this.bg, p, t, (n) => got.get(n.it.id) || null, { layout: L });
    if (this.ghost && !this.playing) this.onion(p, L, t);
    if (!miss || !this.playing && performance.now() - (this.missed ||= performance.now()) > 1500) { this.g.drawImage(this.buf, 0, 0); this.missed = 0; } else if (!this.playing) setTimeout(() => this.refresh(), 200);
  }
  /** The end of the shot before, half see-through, for lining one shot up with the last. */
  onion(p, L, t) { const s = clipAt(p, t), i = L.findIndex((x) => x.c === s?.c), a = L[i - 1]; if (!a) return; const m = media.get(a.c.media), src = Math.max(a.c.in, a.c.out - 0.03), f = m.kind === 'image' ? imageOf(m) : stillOf(m, src, () => this.refresh()); if (!f) return; const c = this.R.b; this.R.clip(c.getContext('2d'), { it: a.c, m, seg: a, src }, f, a.end - 0.001, true); this.bg.globalAlpha = 0.5; this.bg.drawImage(c, 0, 0); this.bg.globalAlpha = 1; }
  refresh() { if (this.queued) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; if (!this.playing) this.draw(); }); }
  /** Call after any change to the edit. */
  changed() { this.L = null; const d = duration(this.project()); if (this.t > d) this.t = d; for (const [k, o] of [...this.pool]) if (!this.project().main.some((c) => c.id === k) && !this.project().layers.some((l) => l.id === k)) this.drop(k, o); if (this.playing) { this.restart(); } else this.refresh(); }
  seek(t) { this.t = clamp(t, 0, duration(this.project())); if (this.playing) this.restart(); else this.refresh(); this.onTime(this.t); }

  // ---------- Sound and time ----------
  context() { if (!this.ac) { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} this.ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR, latencyHint: 'playback' }); } if (this.ac.state !== 'running') this.ac.resume(); return this.ac; }
  async play() {
    const ac = this.context(), dur = duration(this.project()); if (!dur) return; if (this.t >= dur - 0.05) this.t = 0;
    this.playing = true; this.onState?.(true); await this.start(ac);
  }
  restart() { clearTimeout(this.rs); this.stopSound(); this.hold = true; this.rs = setTimeout(() => { if (this.playing) this.start(this.ac); }, 90); }
  stopSound() { this.run++; for (const s of this.nodes || []) try { s.stop(); } catch {} this.nodes = []; }
  async start(ac) {
    this.stopSound(); const run = this.run, p = this.project(), from = this.t, dur = duration(p), L = this.L ||= layout(p); this.hold = true;
    const make = async (k) => { const at = from + k * CHUNK / SR; if (at >= dur) return null; const ch = await mix(p, at, CHUNK, L).catch(() => null); if (!ch) return null; const b = ac.createBuffer(2, CHUNK, SR); b.copyToChannel(ch[0], 0); b.copyToChannel(ch[1], 1); return b; };
    const first = await make(0); if (run !== this.run || !this.playing) return;
    const zero = ac.currentTime + 0.08, put = (b, k) => { const s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); const at = zero + k * CHUNK / SR, late = ac.currentTime - at; if (late < CHUNK / SR) s.start(Math.max(at, ac.currentTime), Math.max(0, late)); this.nodes.push(s); if (this.nodes.length > 12) this.nodes.shift(); };
    if (first) put(first, 0); this.hold = false;
    const lag = Math.min(0.2, ac.outputLatency || 0);
    const tick = () => {
      if (run !== this.run || !this.playing) return;
      this.t = Math.max(from, from + ac.currentTime - zero - lag);
      if (this.t >= dur) { this.t = dur; this.pause(); this.onTime(this.t); return; }
      this.draw(); this.onTime(this.t); requestAnimationFrame(tick);
    }; tick();
    for (let k = 1; run === this.run && this.playing; k++) { const b = await make(k); if (!b || run !== this.run) break; put(b, k); while (run === this.run && this.playing && zero + (k - 1) * CHUNK / SR - ac.currentTime > 0.9) await new Promise((r) => setTimeout(r, 100)); }
  }
  pause() { if (!this.playing) return; this.playing = false; this.stopSound(); for (const o of this.pool.values()) o.v.pause(); this.onState?.(false); this.refresh(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  /** Play one sound file by itself, for choosing music and effects. */
  async preview(ch) { const ac = this.context(); this.pre?.stop(); const b = ac.createBuffer(2, ch[0].length, SR); b.copyToChannel(ch[0], 0); b.copyToChannel(ch[1], 1); const s = this.pre = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(); }
}
