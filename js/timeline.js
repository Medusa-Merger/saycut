// The timeline: scroll to move through the video, pull the ends to trim, hold a clip to reorder it.
import { clamp, ENV } from './dsp.js';
import { media } from './media.js';
import { layout, duration, find, ripple, captionLines } from './model.js';
import { TRANSITIONS, CUTS } from './render.js';

const H = 54, el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
export const clock = (t, d = 0) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${(d ? s.toFixed(d) : String(Math.floor(s))).padStart(d ? 3 + d : 2, '0')}`; };

export class Timeline {
  constructor(root, app) {
    this.root = root; this.app = app; this.pps = 46; this.scroll = root.querySelector('.tl-scroll'); this.inner = root.querySelector('.tl-inner');
    this.scroll.addEventListener('scroll', () => { if (this.quiet && performance.now() < this.quiet) return; if (app.player.playing) { if (!this.touching) return; app.player.pause(); } app.player.t = clamp(this.scroll.scrollLeft / this.pps, 0, duration(app.p)); app.player.refresh(); app.tick(app.player.t, true); });
    this.scroll.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoom(this.pps * Math.exp(-e.deltaY * 0.01)); } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && this.scroll.scrollHeight <= this.scroll.clientHeight + 2) { e.preventDefault(); if (app.player.playing) app.player.pause(); this.scroll.scrollLeft += e.deltaY; } }, { passive: false });
    let gap = 0, base = 0;
    this.scroll.addEventListener('touchstart', (e) => { this.touching = true; if (app.player.playing) app.player.pause(); if (e.touches.length === 2) { gap = Math.abs(e.touches[0].clientX - e.touches[1].clientX) || 1; base = this.pps; } }, { passive: true });
    this.scroll.addEventListener('touchmove', (e) => { if (this.reordering) e.preventDefault(); if (e.touches.length === 2) { e.preventDefault(); this.zoom(base * Math.abs(e.touches[0].clientX - e.touches[1].clientX) / gap); } }, { passive: false });
    for (const n of ['touchend', 'touchcancel']) this.scroll.addEventListener(n, (e) => { if (!e.touches.length) this.touching = false; });
    this.inner.addEventListener('click', (e) => { if (e.target === this.inner || e.target.classList.contains('lane') || e.target.classList.contains('ruler')) { app.select(null); if (matchMedia('(pointer:fine)').matches) app.player.seek((e.clientX - this.inner.getBoundingClientRect().left - this.pad) / this.pps); } });
    this.ro = new ResizeObserver(() => { this.pad = this.scroll.clientWidth / 2; this.inner.style.paddingInline = this.pad + 'px'; this.follow(app.player?.t || 0); }); this.ro.observe(this.scroll);
  }
  zoom(v) { this.pps = clamp(v, 4, 260); this.draw(); this.follow(this.app.player.t); }
  fit() { const d = duration(this.app.p); if (d) this.zoom(clamp((this.scroll.clientWidth * 0.86) / d, 4, 90)); }
  follow(t) { this.quiet = performance.now() + 60; this.scroll.scrollLeft = t * this.pps; }

  draw() {
    const { app, pps } = this, p = app.p, L = layout(p), dur = duration(p), sel = app.sel; this.pad = this.scroll.clientWidth / 2; this.ink = getComputedStyle(this.root.querySelector('.tl-ink')).color;
    const frag = document.createDocumentFragment(), wide = Math.max(dur * pps, 1);
    const ruler = el('div', 'ruler'); ruler.style.width = wide + 'px'; const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps > 58) || 600;
    for (let t = 0; t <= dur + step * 0.2; t += step) { const m = el('span', '', step < 1 ? clock(t, 1) : clock(t)); m.style.left = t * pps + 'px'; ruler.append(m); } frag.append(ruler);
    const lanes = (list, cls) => { const rows = []; for (const l of [...list].sort((a, b) => a.start - b.start)) { let r = rows.find((r) => r[r.length - 1].start + r[r.length - 1].dur <= l.start + 0.001); if (!r) rows.push(r = []); r.push(l); } for (const r of rows) { const d = el('div', 'lane ' + cls); d.style.width = wide + 'px'; for (const l of r) d.append(this.item(l, l.start, l.dur, sel === l.id)); frag.append(d); } };
    lanes(p.layers.filter((l) => l.type === 'text'), 'l-text');
    if (p.captions.on) { const d = el('div', 'lane l-cap'); d.style.width = wide + 'px'; for (const c of captionLines(p)) { const b = el('button', 'cap', c.words.map((w) => w.w).join(' ')); b.style.left = c.a * pps + 'px'; b.style.width = Math.max(3, (c.b - c.a) * pps - 1) + 'px'; b.onclick = () => { app.select(null); app.player.seek(c.a + 0.02); app.open('captions'); }; d.append(b); } frag.append(d); }
    lanes(p.layers.filter((l) => l.type === 'video' || l.type === 'image'), 'l-over');
    const main = el('div', 'lane l-main'); main.style.width = wide + 'px';
    L.forEach((s, i) => { main.append(this.item(s.c, s.start, s.len - s.tr / 2 * (s.tr ? 1 : 0), sel === s.c.id, true)); });
    L.forEach((s, i) => { if (i === L.length - 1) return; const b = el('button', 'join' + (s.c.trans ? ' on' : '')); b.style.left = (s.end - s.tr / 2) * pps + 'px'; b.ariaLabel = s.c.trans ? `Transition: ${TRANSITIONS[s.c.trans.type] || CUTS[s.c.trans.type]}` : 'Add a transition here'; b.onclick = (e) => { e.stopPropagation(); app.select(s.c.id); app.open('transition'); }; if (s.len * pps > 34) main.append(b); });
    if (!L.length) { const b = el('button', 'tl-add', 'Add clips'); b.onclick = () => app.pick(); main.append(b); main.style.width = '140px'; }
    frag.append(main);
    lanes(p.layers.filter((l) => l.type === 'audio' && l.role !== 'music'), 'l-audio'); lanes(p.layers.filter((l) => l.type === 'audio' && l.role === 'music'), 'l-audio');
    this.inner.replaceChildren(frag); this.inner.style.paddingInline = this.pad + 'px'; this.inner.style.width = wide + this.pad * 2 + 'px';
  }
  item(it, start, len, on, isClip) {
    const { app, pps } = this, m = media.get(it.media), w = Math.max(6, len * pps - 1), d = el('div', `item k-${isClip ? 'clip' : it.type}${it.role ? ' r-' + it.role : ''}${on ? ' on' : ''}`); d.style.left = start * pps + 'px'; d.style.width = w + 'px'; d.tabIndex = 0; d.role = 'button'; d.dataset.id = it.id;
    const name = it.type === 'text' ? it.text : m?.name || 'Missing file'; d.ariaLabel = `${isClip ? 'Clip' : it.type}: ${name}`;
    if (m?.thumbs && it.type !== 'audio') {
      const h = isClip ? H : 30, tw = m.thumbs.w * h / m.thumbs.h, strip = el('div', 'strip'), n = Math.min(80, Math.ceil(w / tw));
      for (let i = 0; i < n; i++) { const s = (it.in || 0) + (i + 0.5) * tw / pps * (it.speed || 1), k = m.dur ? clamp(Math.floor(s / m.dur * m.thumbs.n), 0, m.thumbs.n - 1) : 0, b = el('i'); b.style.cssText = `width:${tw}px;background:url(${m.thumbs.url}) ${-k * tw}px 0/${m.thumbs.n * tw}px ${h}px`; strip.append(b); }
      d.append(strip);
    }
    if (m?.env && m.hasAudio && (it.type === 'audio' || isClip) && w > 14) {
      const c = el('canvas', 'wave'), W = Math.min(1600, Math.ceil(w)), hh = it.type === 'audio' ? 30 : 16; c.width = W; c.height = hh; const g = c.getContext('2d'); g.fillStyle = it.type === 'audio' ? this.ink : '#ffffffb8'; let top = 0.02; for (const v of m.env) if (v > top) top = v;
      const a = it.in || 0, sp = it.speed || 1; for (let x = 0; x < W; x += 2) { let t = a + x / W * len * sp; if (it.loop) t %= m.dur; const v = Math.min(1, (m.env[Math.floor(t * ENV)] || 0) / top * (it.vol > 1 ? 1 : Math.max(0.15, it.vol))), y = Math.max(1, v ** 0.7 * hh); g.fillRect(x, it.type === 'audio' ? (hh - y) / 2 : hh - y, 1.4, y); } d.append(c);
    }
    if (!isClip || w > 60) { const tag = el('span', 'tag', isClip ? [it.speed !== 1 ? `${+it.speed.toFixed(2)}×` : '', it.vol === 0 ? 'Muted' : ''].filter(Boolean).join(' · ') : name); if (tag.textContent) d.append(tag); }
    if (on) for (const side of ['l', 'r']) { const h = el('b', 'grip ' + side); h.addEventListener('pointerdown', (e) => this.trim(e, it, side, isClip)); d.append(h); }
    d.addEventListener('pointerdown', (e) => { if (!e.target.classList.contains('grip') && e.button === 0) isClip ? this.reorder(e, it, d) : on && this.shift(e, it, d); });
    d.addEventListener('click', (e) => { e.stopPropagation(); if (this.moved) { this.moved = false; return; } app.select(on ? null : it.id); if (!on) { const s = isClip ? layout(app.p).find((s) => s.c === it) : { start: it.start, end: it.start + it.dur }; if (app.player.t < s.start || app.player.t > s.end) app.player.seek(s.start + 0.02); } });
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); app.select(it.id); } });
    return d;
  }
  drag(e, move, done) { e.preventDefault(); e.stopPropagation(); const id = e.pointerId, x0 = e.clientX; const mv = (q) => { if (q.pointerId === id) move(q.clientX - x0, q); }, up = (q) => { if (q.pointerId !== id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); done?.(); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); }
  trim(e, it, side, isClip) {
    const { app, pps } = this, m = media.get(it.media), o = { ...it }, was = app.snap(), free = !m || m.kind === 'image' || it.loop, clip = isClip && layout(app.p).find((s) => s.c === it).start; this.touching = false; if (app.player.playing) app.player.pause();
    this.drag(e, (dx) => {
      const d = dx / pps, sp = it.speed || 1; app.load(was, true); it = find(app.p, o.id).it;
      if (isClip) ripple(app.p, () => { if (free) it.out = Math.max(o.in + 0.1, o.out + (side === 'r' ? d : -d) * sp); else if (side === 'l') it.in = clamp(o.in + d * sp, 0, o.out - 0.08); else it.out = clamp(o.out + d * sp, o.in + 0.08, m.dur); });
      else if (side === 'l') { let k = Math.min(this.snapTo(o.start + d, o.id), o.start + o.dur - 0.1) - o.start; if (o.start + k < 0) k = -o.start; if (!free && it.type !== 'text') k = Math.max(k, -o.in / sp); it.start = o.start + k; it.dur = o.dur - k; if (!free && it.type !== 'text') it.in = o.in + k * sp; }
      else { it.dur = Math.max(0.1, this.snapTo(o.start + o.dur + d, o.id) - o.start); if (!free && it.type !== 'text') it.dur = Math.min(it.dur, (m.dur - o.in) / sp); }
      const s = isClip && layout(app.p).find((s) => s.c === it); app.player.L = null; app.player.t = isClip ? (side === 'l' ? s.start : s.end - 0.03) : side === 'l' ? it.start : it.start + it.dur - 0.03; app.player.refresh(); this.draw(); if (isClip && side === 'r') this.follow(s.end); else if (!isClip) {/* stay put */} app.tick(app.player.t, true);
    }, () => { app.commit(was); });
  }
  snapTo(t, skip) { const p = this.app.p, pts = [0, this.app.player.t, ...layout(p).flatMap((s) => [s.start, s.end]), ...p.layers.filter((l) => l.id !== skip).flatMap((l) => [l.start, l.start + l.dur])]; const b = pts.reduce((a, x) => Math.abs(x - t) < Math.abs(a - t) ? x : a, Infinity); return Math.abs(b - t) * this.pps < 7 ? b : t; }
  shift(e, it, d) { const { app, pps } = this, was = app.snap(), s0 = it.start; let go = false; d.style.touchAction = 'none'; this.drag(e, (dx) => { if (!go && Math.abs(dx) < 5) return; go = this.moved = true; let t = this.snapTo(s0 + dx / pps, it.id); if (t === s0 + dx / pps) { const e2 = this.snapTo(t + it.dur, it.id); t = e2 - it.dur; } it.start = Math.max(0, t); d.style.left = it.start * pps + 'px'; app.player.L = null; app.player.refresh(); }, () => { if (go) app.commit(was); setTimeout(() => { this.moved = false; }, 30); }); }
  reorder(e, it, d) {
    const { app } = this, touch = e.pointerType !== 'mouse', x0 = e.clientX, y0 = e.clientY, id = e.pointerId; if (app.p.main.length < 2) return; let on = false, to = null; const from = app.p.main.indexOf(it), mark = el('div', 'drop');
    const start = () => { on = this.reordering = this.moved = true; navigator.vibrate?.(8); d.classList.add('lift'); d.parentNode?.append(mark); app.player.pause(); };
    const timer = touch ? setTimeout(start, 380) : 0;
    const mv = (q) => { if (q.pointerId !== id) return; const dx = q.clientX - x0; if (!on) { if (touch) { if (Math.hypot(dx, q.clientY - y0) > 8) end(); return; } if (Math.abs(dx) < 6) return; start(); } d.style.transform = `translate(${dx}px,-6px) scale(1.03)`; const t = (q.clientX - this.inner.getBoundingClientRect().left - this.pad) / this.pps, L = layout(app.p); to = L.filter((s) => t > (s.start + s.end) / 2).length; mark.style.left = (to < L.length ? L[to].start : L.dur) * this.pps + 'px'; };
    const end = () => { clearTimeout(timer); removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); mark.remove(); if (on) { this.reordering = false; d.classList.remove('lift'); d.style.transform = ''; const i = to > from ? to - 1 : to; if (to !== null && i !== from) app.do([{ op: 'move', id: it.id, index: i }]); setTimeout(() => { this.moved = false; }, 30); } };
    addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
}
