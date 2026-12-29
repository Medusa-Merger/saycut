// The edit itself: one main track that closes its own gaps, plus layers that sit on top of it.
import { clamp } from './dsp.js';
import { uid, media } from './media.js';

export const ASPECTS = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350], '4:3': [1440, 1080], '3:2': [1620, 1080] };
/** Cuts that last a set number of frames, [before the cut, after it]. They never overlap the clips, so a cut on the beat stays on the beat. */
export const HARD = { streak: [5, 0], swipe: [2, 3], stretch: [1, 1], land: [0, 4], dive: [15, 0], turn: [1, 3], burn: [0, 1], white: [0, 1], invert: [0, 1], punchin: [2, 0], carry: [0, 2] };
export const newProject = (name = 'New video') => ({ id: uid('p'), name, media: [], w: 1080, h: 1920, bg: '#000000', main: [], layers: [], captions: { on: false, style: 'pop', y: 0.74, size: 1, words: 4, color: '', accent: '', font: '' }, duck: true, edited: Date.now() });

export const CLIP = { in: 0, out: 3, speed: 1, vol: 1, fit: 'fill', x: 0, y: 0, scale: 1, rot: 0, fx: 0.5, fy: 0.5, flip: false, look: 'none', lookAmount: 1, adj: {}, effect: 'none', effectAmount: 0.6, trans: null, fadeIn: 0, fadeOut: 0, voice: false, denoise: false, key: null, move: 'none', opacity: 1, keys: null, box: 'none', hits: null, lit: 0.1, dim: 0.12, track: false, under: false };
export const LAYER = {
  text: { x: 0.5, y: 0.3, size: 0.09, font: 'Archivo', weight: 800, color: '#ffffff', bg: '', stroke: '', shadow: true, align: 'center', caps: false, width: 0.86, in: 'pop', out: 'fade', rot: 0, opacity: 1, keys: null, hollow: false, spacing: 0, pace: 0.4 },
  video: { in: 0, speed: 1, vol: 1, x: 0.5, y: 0.5, scale: 0.45, rot: 0, radius: 0.04, opacity: 1, adj: {}, look: 'none', lookAmount: 1, key: null, flip: false, blend: 'normal', anim: 'pop', border: '', shadow: true, fadeIn: 0, fadeOut: 0, keys: null, voice: false, denoise: false },
  audio: { in: 0, speed: 1, vol: 0.8, fadeIn: 0, fadeOut: 0.6, role: 'music', loop: false, voice: false, denoise: false },
};
LAYER.image = LAYER.video;

/** Where each main clip lands. Transitions overlap the two clips they join. */
export function layout(p) {
  const out = []; let t = 0;
  p.main.forEach((c, i) => {
    const len = Math.max(0.05, (c.out - c.in) / c.speed), next = p.main[i + 1];
    const tr = c.trans && next && !HARD[c.trans.type] ? Math.min(c.trans.dur, len * 0.45, (next.out - next.in) / next.speed * 0.45) : 0;
    out.push({ c, start: t, end: t + len, len, tr }); t += len - tr;
  });
  out.dur = Math.max(out.length ? out[out.length - 1].end : 0, 0);
  return out;
}
export const duration = (p) => { const d = layout(p).dur; return d || p.layers.reduce((a, l) => Math.max(a, l.start + l.dur), 0); };
export const clipAt = (p, t) => { const L = layout(p); return L.find((s, i) => t >= s.start && (t < s.end - s.tr || i === L.length - 1)) || null; };
export const find = (p, id) => { const i = p.main.findIndex((c) => c.id === id); if (i >= 0) return { it: p.main[i], where: 'main', i }; const j = p.layers.findIndex((l) => l.id === id); return j >= 0 ? { it: p.layers[j], where: 'layers', i: j } : null; };

/** Change the main track while layers stay with the moment they were placed on. */
export function ripple(p, fn) {
  const before = layout(p), pin = new Map();
  for (const l of p.layers) if (!(l.type === 'audio' && l.role === 'music')) { const s = before.find((s, i) => l.start < s.end - s.tr || i === before.length - 1); if (s && l.start <= before.dur + 0.01) pin.set(l, { media: s.c.media, id: s.c.id, root: s.c.root || s.c.id, src: s.c.in + (l.start - s.start) * s.c.speed }); }
  const r = fn();
  const after = layout(p);
  for (const [l, a] of pin) {
    if (!p.layers.includes(l)) continue;
    const kin = after.filter((s) => s.c.id === a.id || (s.c.root || s.c.id) === a.root);
    if (!kin.length) { if (l.auto || (before.dur && !after.length)) l.gone = true; else l.start = clamp(l.start, 0, Math.max(0, after.dur - 0.3)); continue; }
    const hit = kin.find((s) => a.src >= s.c.in - 0.02 && a.src < s.c.out + 0.02) || kin.reduce((b, s) => Math.min(Math.abs(s.c.in - a.src), Math.abs(s.c.out - a.src)) < Math.min(Math.abs(b.c.in - a.src), Math.abs(b.c.out - a.src)) ? s : b);
    l.start = Math.max(0, hit.start + (clamp(a.src, hit.c.in, hit.c.out) - hit.c.in) / hit.c.speed);
  }
  p.layers = p.layers.filter((l) => !l.gone);
  return r;
}

export function makeClip(m, o = {}) {
  const c = { ...structuredClone(CLIP), id: uid('c'), media: m.id, in: 0, out: m.kind === 'image' ? 3 : m.dur, ...o };
  if (m.kind === 'image' && !o.move) c.move = 'in';
  c.root ||= c.id; return c;
}
export function makeLayer(type, o = {}) { return { ...structuredClone(LAYER[type]), id: uid(type[0]), type, start: 0, dur: 3, ...o }; }

export function splitAt(p, t) {
  const s = clipAt(p, t); if (!s) return null;
  const at = s.c.in + (t - s.start) * s.c.speed; if (at - s.c.in < 0.08 || s.c.out - at < 0.08) return null;
  const i = p.main.indexOf(s.c), b = { ...structuredClone(s.c), id: uid('c'), root: s.c.root || s.c.id, in: at, fadeIn: 0 };
  s.c.out = at; s.c.trans = null; s.c.fadeOut = 0; p.main.splice(i + 1, 0, b); return b;
}
/** Remove a stretch of the timeline and close the gap. Later stretches must be cut first. */
export function cutRange(p, a, b) {
  const L = layout(p); a = clamp(a, 0, L.dur); b = clamp(b, 0, L.dur); if (b - a < 0.02) return;
  const out = [];
  for (const s of L) {
    const x = s.c.in + (a - s.start) * s.c.speed, y = s.c.in + (b - s.start) * s.c.speed;
    if (b <= s.start || a >= s.end) { out.push(s.c); continue; }
    const left = x - s.c.in > 0.06, right = s.c.out - y > 0.06;
    if (left) out.push({ ...s.c, out: x, trans: right ? null : s.c.trans });
    if (right) out.push({ ...structuredClone(s.c), id: left ? uid('c') : s.c.id, root: s.c.root || s.c.id, in: y });
  }
  if (out.length) out[out.length - 1].trans = null;
  p.main = out;
}
/** Cut stretches of source time out of one clip. */
export function cutSource(p, clip, cuts) {
  const i = p.main.indexOf(clip); if (i < 0) return 0;
  let parts = [[clip.in, clip.out]];
  for (const [a, b] of cuts) parts = parts.flatMap(([x, y]) => b <= x || a >= y ? [[x, y]] : [[x, Math.max(x, a)], [Math.min(y, b), y]]).filter(([x, y]) => y - x > 0.09);
  const made = parts.map(([a, b], k) => ({ ...structuredClone(clip), id: k ? uid('c') : clip.id, root: clip.root || clip.id, in: a, out: b, trans: k === parts.length - 1 ? clip.trans : null }));
  p.main.splice(i, 1, ...made); return cuts.length;
}

/** Captions follow the words in the footage, so they survive every cut. */
export function captionLines(p) {
  const st = p.captions, all = [];
  for (const s of layout(p)) {
    const w = media.get(s.c.media)?.words; if (!w || s.c.vol === 0) continue;
    for (const x of w) { const mid = (x.a + x.b) / 2; if (x.hide || mid < s.c.in || mid > s.c.out) continue; all.push({ w: x.w, a: s.start + (Math.max(x.a, s.c.in) - s.c.in) / s.c.speed, b: s.start + (Math.min(x.b, s.c.out) - s.c.in) / s.c.speed }); }
  }
  for (const l of p.layers) if (l.type === 'audio' && l.role === 'voice') for (const x of media.get(l.media)?.words || []) if (!x.hide && x.a >= l.in && x.b <= l.in + l.dur * l.speed) all.push({ w: x.w, a: l.start + (x.a - l.in) / l.speed, b: l.start + (x.b - l.in) / l.speed });
  all.sort((a, b) => a.a - b.a);
  const lines = []; let cur = null; const max = clamp(Math.round(st.words) || 4, 1, 12);
  for (const x of all) {
    const prev = cur?.words[cur.words.length - 1];
    if (!cur || (cur.words.length >= max && !(cur.words.length === max && /[.?!]$/.test(x.w))) || x.a - prev.b > 0.7 || (/[.?!]$/.test(prev.w)) || (cur.words.length >= max * 0.6 && /[,;:]$/.test(prev.w)) || cur.words.reduce((n, y) => n + y.w.length + 1, 0) + x.w.length > max * 7 + 6) lines.push(cur = { words: [], a: x.a, b: x.b });
    cur.words.push(x); cur.b = x.b;
  }
  lines.forEach((l, i) => { const n = lines[i + 1]; l.b = n ? Math.min(n.a, l.b + 0.5) : l.b + 0.5; });
  return lines;
}

/** Value of an animatable property, following its keyframes when it has any. Times are seconds from the item's start. */
export function valueAt(it, prop, t) {
  const k = it.keys?.[prop]; if (!k?.length) return it[prop];
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t < k[i][0]) { const u = (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]), e = u * u * (3 - 2 * u); return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * e; }
  return k[k.length - 1][1];
}
export const srt = (p) => { const f = (t) => new Date(Math.max(0, t) * 1000).toISOString().slice(11, 23).replace('.', ','); return captionLines(p).map((l, i) => `${i + 1}\n${f(l.a)} --> ${f(l.b)}\n${l.words.map((w) => w.w).join(' ')}\n`).join('\n'); };
