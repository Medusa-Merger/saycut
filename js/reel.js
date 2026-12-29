// Reel edits: fast montage techniques as commands. Beat grids, bursts, ramps, flicker, match cuts, tracking and rhythm study.
import { clamp } from './dsp.js';
import { media, eachFrame, beatsOf, pcm, addFile, saveMedia, uid, rateOf } from './media.js';
import { layout, ripple, makeClip, makeLayer, duration, HARD } from './model.js';

const F = 1 / 30, sum = (a) => a.reduce((x, y) => x + y, 0), median = (a) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shade = (c) => { const g = c.getContext('2d', { willReadFrequently: true }); return g.getImageData(0, 0, c.width, c.height).data; };
const gray = (c) => { const d = shade(c), o = new Float32Array(c.width * c.height); for (let i = 0; i < o.length; i++) o[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255; return o; };
const copy = (f, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d', { willReadFrequently: true }).drawImage(f, 0, 0, w, h); return c; };

export const musicOf = (p) => p.layers.find((l) => l.type === 'audio' && l.role === 'music');
/** Beat times on the timeline, following the music's trim, speed and repeats. */
export async function grid(p, l = musicOf(p)) {
  const m = l && media.get(l.media); if (!m) return []; const raw = await beatsOf(m), out = [], sp = l.speed || 1;
  for (let k = 0; k < (l.loop ? 200 : 1); k++) { const off = k * m.dur; if ((off - l.in) / sp > l.dur) break; for (const b of raw) { const t = l.start + (b + off - l.in) / sp; if (t >= l.start - 0.001 && t <= l.start + l.dur) out.push(t); } }
  return out;
}
const gapOf = (b) => median(b.slice(1).map((x, i) => x - b[i])) || 0.5;

// ---------- Looking at footage ----------
const scans = new Map();
/** Movement and brightness through a file, used to pick moments. */
async function scan(m, say) {
  if (scans.has(m.id)) return scans.get(m.id);
  const s = { step: 1, l: [], v: [] }; if (m.kind === 'image') { await eachFrame(m, [0], 64, (c) => { const g = gray(c); s.l.push(sum([...g]) / g.length); s.v.push(0.3); }); scans.set(m.id, s); return s; }
  s.step = Math.max(0.2, m.dur / 240); const times = []; for (let t = 0; t < m.dur - 0.03; t += s.step) times.push(t); let prev = null; say?.(`Looking through ${m.name}`);
  await eachFrame(m, times, 64, (c, i) => { const g = gray(c); let l = 0, d = 0; for (let k = 0; k < g.length; k++) { l += g[k]; if (prev) d += Math.abs(g[k] - prev[k]); } s.l[i] = l / g.length; s.v[i] = d / g.length; prev = g; });
  for (let i = 0; i < times.length; i++) { s.l[i] ??= 0; s.v[i] ??= 0; } const top = Math.max(...s.v, 0.004); s.v = s.v.map((x) => x / top); scans.set(m.id, s); return s;
}
const near = (s, t) => clamp(Math.round(t / s.step), 0, s.l.length - 1);

/** Which stretches of footage a montage may draw from. A second montage goes back to the original clips. */
function sources(p) {
  const fresh = p.main.filter((c) => !c.cut && media.get(c.media)?.made !== 'card').map((c) => ({ media: c.media, in: c.in, out: c.out, fx: c.fx, fy: c.fy, look: c.look, adj: c.adj, flip: c.flip }));
  const had = p.main.some((c) => c.cut) ? (p.pool || []).filter((s) => media.has(s.media)) : []; let pool = [...had, ...fresh.filter((f) => !had.some((h) => h.media === f.media && f.in >= h.in - 0.01 && f.out <= h.out + 0.01))];
  if (!pool.length) pool = p.media.map((id) => media.get(id)).filter((m) => m && m.kind !== 'audio' && !m.made && !m.study).map((m) => ({ media: m.id, in: 0, out: m.dur || 3 }));
  return pool;
}
/** Fill a list of slots, each { len, kind }, with the liveliest unused moments, alternating clips and brightness. */
async function fill(p, slots, { say, seed = 1, look } = {}) {
  const pool = sources(p); if (!pool.length) throw new Error('Add some clips first'); const rand = rng(seed * 7919 + 5), S = new Map();
  for (const s of pool) if (!S.has(s.media)) S.set(s.media, await scan(media.get(s.media), say));
  const used = [], out = []; let last = null, lum = null, run = 0;
  for (const slot of slots) {
    let best = null;
    for (const s of pool) {
      const m = media.get(s.media), q = S.get(s.media), still = m.kind === 'image', room = still ? 0 : s.out - s.in, L = still ? 0 : Math.min(slot.len, room), n = still ? 1 : clamp(Math.ceil((room - L) / Math.max(q.step, 0.2)) + 1, 1, 60);
      for (let i = 0; i < n; i++) {
        const t = still ? 0 : s.in + (n > 1 ? (room - L) * i / (n - 1) : 0), a = near(q, t), b = Math.max(a, near(q, t + L)), v = sum(q.v.slice(a, b + 1)) / (b - a + 1), l = q.l[near(q, t + L / 2)];
        let score = (slot.kind === 'breather' ? 1 - v : v) + rand() * 0.35 - (l < 0.03 ? 1.5 : 0);
        for (const u of used) if (u.media === s.media) { const over = still ? 1 : Math.min(t + L, u.b) - Math.max(t, u.a); if (over > -0.05) score -= still ? 0.9 : 0.5 + 1.2 * clamp(over / Math.max(L, 0.05), 0, 1); }
        if (last === s.media && pool.length > 1) score -= 0.7 + 0.4 * run; if (lum !== null) score += Math.min(0.5, Math.abs(l - lum)) * 0.9;
        const seen = m.look?.shots?.find((x) => t + L / 2 >= x.from && t + L / 2 <= x.to); if (seen) score += (seen.quality - 3) * 0.2;
        if (!best || score > best.score) best = { score, s, m, t, L, l, seen, still };
      }
    }
    const { s, m, t, L, seen, still } = best; used.push({ media: s.media, a: t, b: t + L }); run = last === s.media ? run + 1 : 0; last = s.media; lum = best.l;
    const c = makeClip(m, { vol: 0, cut: true, move: still ? (slot.kind === 'burst' ? 'none' : 'punch') : 'none' }); c.in = still ? 0 : t; c.speed = still ? 1 : clamp(L / slot.len, 0.1, 1); c.out = c.in + slot.len * c.speed;
    c.fx = s.fx ?? 0.5; c.fy = s.fy ?? 0.5; if (seen) { c.fx = seen.x; c.fy = seen.y; } if (s.look) c.look = s.look; if (s.adj) c.adj = { ...s.adj }; if (s.flip) c.flip = true;
    if (look && look !== 'mix') c.look = look; else if (look === 'mix') c.look = slot.kind === 'burst' || out.length % 2 ? 'inkmono' : 'none'; if (slot.trans) c.trans = { dur: 0.2, ...slot.trans }; out.push(c);
  }
  p.pool = pool; ripple(p, () => { p.main = out; }); p.captions.on = false; return out;
}

// ---------- Flash safety ----------
/** Most flashes in any one second. More than three can trigger seizures in some people. */
export function flashRate(p) {
  const L = layout(p), at = [];
  L.forEach((s, i) => {
    if (L[i + 1] && ['burn', 'white', 'invert', 'flash'].includes(s.c.trans?.type)) at.push(L[i + 1].start);
    if (s.c.hits) for (const h of s.c.hits) if (h >= s.c.in - 0.01 && h < s.c.out) at.push(s.start + (h - s.c.in) / s.c.speed);
    if (s.c.effect === 'flash') for (let t = Math.ceil(s.start); t < s.end; t++) at.push(t);
  });
  at.sort((a, b) => a - b); return at.reduce((m, t, i) => Math.max(m, at.slice(i).filter((x) => x < t + 0.999).length), 0);
}
const warn = (p, s) => { const n = flashRate(p); return n > 3 ? `${s}. Careful: ${n} flashes in one second can trigger seizures in some people` : s; };

// ---------- Lining things up ----------
/** Bake how a clip sits in the frame into plain offsets, so it can turn around the middle of the frame. */
function settle(p, c) {
  const m = media.get(c.media), W = p.w, H = p.h, fillK = Math.max(W / m.w, H / m.h), k = (c.fit === 'fill' ? fillK : Math.min(W / m.w, H / m.h)) * c.scale, dw = m.w * k, dh = m.h * k, mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
  return { x: c.x * W + (c.fit === 'fill' ? clamp((0.5 - c.fx) * dw, -mx, mx) : 0), y: c.y * H + (c.fit === 'fill' ? clamp((0.5 - c.fy) * dh, -my, my) : 0) };
}
function turnKeys(p, c, a, b, len) { const o = settle(p, c), W = p.w, H = p.h, at = (d) => { const r = d * Math.PI / 180; return [(o.x * Math.cos(r) - o.y * Math.sin(r)) / W, (o.x * Math.sin(r) + o.y * Math.cos(r)) / H, c.rot + d]; }, A = at(a), B = at(b); c.fx = c.fy = 0.5; [c.x, c.y] = A; c.keys = { x: [[0, A[0]], [len, B[0]]], y: [[0, A[1]], [len, B[1]]], rot: [[0, A[2]], [len, B[2]]] }; }
/** The clearest circle in a picture, as fractions of its width and height. */
async function circleIn(m, t) {
  let r = null; await eachFrame(m, [t], 200, (f) => {
    const w = f.width, h = f.height, g0 = gray(copy(f, w, h)), g = new Float32Array(g0.length); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let s = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) s += g0[(y + j) * w + x + i]; g[y * w + x] = s / 9; }
    const E = []; for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x, a = g[i + 1] - g[i - 1], b = g[i + w] - g[i - w], q = Math.hypot(a, b); if (q > 0.05) E.push([x, y, a / q, b / q, Math.min(q, 0.3)]); }
    E.sort((a, b) => b[4] - a[4]); E.length = Math.min(E.length, 5000); const S = Math.min(w, h), lo = Math.round(S * 0.12), hi = Math.round(S * 0.52), acc = new Float32Array(w * h);
    for (const [x, y, a, b, q] of E) for (const s of [1, -1]) for (let d = lo; d <= hi; d++) { const X = Math.round(x + s * a * d), Y = Math.round(y + s * b * d); if (X >= 0 && Y >= 0 && X < w && Y < h) acc[Y * w + X] += q / Math.sqrt(d); }
    const sm = new Float32Array(w * h), tops = []; for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let s = 0; for (let j = -2; j < 3; j++) for (let i = -2; i < 3; i++) s += acc[(y + j) * w + x + i]; sm[y * w + x] = s; }
    for (let n = 0; n < 6; n++) { let b = 0; for (let i = 0; i < sm.length; i++) if (sm[i] > sm[b]) b = i; const X = b % w, Y = b / w | 0; tops.push([X, Y]); for (let y = Math.max(0, Y - 8); y < Math.min(h, Y + 9); y++) for (let x = Math.max(0, X - 8); x < Math.min(w, X + 9); x++) sm[y * w + x] = 0; }
    for (const [X, Y] of tops) for (let R = lo; R <= hi; R++) { const bins = new Uint8Array(48); for (const [x, y, a, b] of E) { const dx = x - X, dy = y - Y, d = Math.hypot(dx, dy); if (Math.abs(d - R) < 1.6 && Math.abs(dx * a + dy * b) / d > 0.9) bins[Math.floor((Math.atan2(dy, dx) / Math.PI + 1) * 23.99)] = 1; } const cover = sum([...bins]) / 48, score = cover + 0.12 * R / hi; if (!r || score > r.score) r = { score, cover, x: X / w, y: Y / h, r: R / w }; }
  });
  return r && r.cover > 0.6 ? r : null;
}
/** Run neighbouring clips as a quick sequence, a few frames each, ending on a beat when there is music. */
async function sequence(p, o, { frames, spin = 0, tilts = null, mono, carry, r }) {
  const i = o.id ? p.main.findIndex((c) => c.id === o.id) : 0; if (i < 0) throw new Error('Select a main clip'); const list = p.main.slice(i, i + clamp(Math.round(o.count || 8), 2, 20)); if (list.length < 2) throw new Error('This needs two or more clips in a row. Select the first one');
  const beats = await grid(p); ripple(p, () => {
    let ang = 0; list.forEach((c, k) => {
      const m = media.get(c.media), end = k === list.length - 1; let len = (Array.isArray(frames) ? frames[k % frames.length] : frames) * F; if (end) len = Math.max(len, 6 * F);
      if (end && beats.length) { const s = layout(p).find((x) => x.c === c).start, b = beats.find((x) => x > s + len - 0.01); if (b && b - s < 0.9) len = b - s; }
      if (m.kind !== 'image') len = Math.min(len, (m.dur - c.in) / c.speed); c.out = c.in + len * c.speed; c.move = 'none'; c.effect = 'none'; c.vol = 0; c.fadeIn = c.fadeOut = 0; if (mono) c.look = 'inkmono'; c.under = !!(spin || tilts || carry);
      if (spin || tilts) { const step = spin * len / F, tilt = tilts ? tilts[k % tilts.length] : 0; turnKeys(p, c, tilts ? tilt : ang, tilts ? tilt : ang + step, len); ang += step; }
      if (!end) c.trans = carry ? { type: 'carry', dur: 0.2, r } : null;
    });
  }); return list.length;
}

// ---------- Following a subject ----------
/** Corners on whatever is moving, followed from frame to frame. Kept with the file. */
async function follow(m, from, to, say) {
  if (m.dots && m.dots.from <= from + 0.02 && m.dots.from + m.dots.list.length * m.dots.step >= Math.min(to, from + 20) - 0.1) return;
  const step = 1 / 15, times = []; for (let t = from; t < Math.min(to, from + 20); t += step) times.push(Math.min(t, m.dur - 0.03)); const list = []; let prev = null, pts = [], w, h; say?.('Following the subject');
  const find = (g, d, want, keep) => { const S = []; for (let y = 8; y < h - 8; y += 2) for (let x = 8; x < w - 8; x += 2) { let a = 0, b = 0, c = 0, mv = 0; for (let j = -2; j < 3; j++) for (let i = -2; i < 3; i++) { const k = (y + j) * w + x + i, gx = g[k + 1] - g[k - 1], gy = g[k + w] - g[k - w]; a += gx * gx; b += gy * gy; c += gx * gy; if (d) mv += Math.abs(g[k] - d[k]); } const e = (a + b) / 2 - Math.sqrt(((a - b) / 2) ** 2 + c * c); S.push([e * (0.1 + (d ? mv : 1)), x, y]); } S.sort((a, b) => b[0] - a[0]); const out = [...keep]; for (const [e, x, y] of S) { if (out.length >= want || e < 1e-5) break; if (out.every((q) => Math.hypot(q[0] - x, q[1] - y) > w * 0.09)) out.push([x, y]); } return out; };
  await eachFrame(m, times, 200, (f, i) => {
    w = f.width; h = f.height; const g = gray(copy(f, w, h));
    if (prev) pts = pts.map(([x, y]) => { let best = 1e9, X = x, Y = y; for (let j = -9; j < 10; j++) for (let k = -9; k < 10; k++) { const nx = x + k, ny = y + j; if (nx < 5 || ny < 5 || nx > w - 6 || ny > h - 6) continue; let s = 0; for (let b = -4; b < 5; b += 2) for (let a = -4; a < 5; a += 2) s += Math.abs(g[(ny + b) * w + nx + a] - prev[(y + b) * w + x + a]); s += 0.004 * Math.hypot(k, j); if (s < best) { best = s; X = nx; Y = ny; } } return best < 2.6 ? [X, Y] : null; }).filter(Boolean);
    if (pts.length < 5 && (prev || times.length < 2)) pts = find(g, prev, 8, pts); list[i] = pts.map(([x, y]) => [Math.round(x / w * 1000), Math.round(y / h * 1000)]); prev = g;
  });
  for (let i = 0; i < times.length; i++) list[i] ??= list[i - 1] || []; if (list[1]) list[0] = list[1]; if (!list.some((l) => l.length > 2)) throw new Error('Nothing clear enough to follow in this clip'); m.dots = { from, step, list }; saveMedia(m);
}

// ---------- Studying another video ----------
export async function study(m, say) {
  if (m.study) return m.study; const fps = await rateOf(m) || 30, dur = Math.min(m.dur, 90), n = Math.floor(dur * fps), times = Array.from({ length: n }, (_, i) => (i + 0.5) / fps), d = [], hd = [], mono = [], lum = []; let pg = null, ph = null, first = [];
  await eachFrame(m, times, 96, (f, i) => {
    const px = shade(copy(f, f.width, f.height)), N = px.length / 4, g = new Float32Array(N), H = new Float32Array(64); let sat = 0, l = 0;
    for (let k = 0; k < N; k++) { const r = px[k * 4], a = px[k * 4 + 1], b = px[k * 4 + 2], M = Math.max(r, a, b); g[k] = (r * 0.299 + a * 0.587 + b * 0.114); l += g[k]; sat += M ? (M - Math.min(r, a, b)) / M : 0; H[(r >> 6) * 16 + (a >> 6) * 4 + (b >> 6)] += 1 / N; }
    let s = 0, c = 0; if (pg) { for (let k = 0; k < N; k++) s += Math.abs(g[k] - pg[k]); for (let k = 0; k < 64; k++) c += Math.sqrt(H[k] * ph[k]); } d[i] = pg ? s / N : 0; hd[i] = pg ? Math.sqrt(Math.max(0, 1 - c)) : 0; mono[i] = sat / N < 0.13; lum[i] = l / N; pg = g; ph = H; if (i % 20 === 0) say?.('Studying the cuts', i / n);
  });
  const cuts = [0]; for (let i = 1; i < n; i++) { const around = median(d.slice(Math.max(0, i - 8), i + 9).filter((x) => x !== undefined)), hit = hd[i] > 0.36 && d[i] > 5 || d[i] > 14 && d[i] > 2.4 * around; if (hit && i / fps - cuts[cuts.length - 1] > 1.5 / fps) cuts.push(i / fps); }
  const lens = cuts.map((c, i) => (cuts[i + 1] ?? n / fps) - c), beats = m.hasAudio ? await beatsOf(m).catch(() => []) : [], heard = beats.length > 3 ? gapOf(beats) : 0; let gap = heard, phase = 0, flashes = 0; for (let i = 1; i < n - 1; i++) if (lum[i] > lum[i - 1] + 60 && lum[i] > lum[i + 1] + 60) flashes++;
  let bursts = 0, k = 0; for (const x of [...lens, 9]) { if (x < 0.26) k++; else { if (k >= 5) bursts++; k = 0; } }
  // Tempo by ear alone is often out by a simple ratio, so the cuts themselves decide between the likely ones.
  const main = cuts.filter((c, i) => i && lens[i] > 0.25), pull = (g) => { let a = 0, b = 0; for (const c of main) { a += Math.cos(2 * Math.PI * c / g); b += Math.sin(2 * Math.PI * c / g); } return [Math.hypot(a, b) / main.length, Math.atan2(b, a) / (2 * Math.PI) * g]; };
  if (gap && main.length > 5) { let best = [0]; for (const k of [1, 4 / 3, 3 / 4, 2, 1 / 2, 3 / 2, 2 / 3]) for (let e = -0.02; e <= 0.0201; e += 0.0005) { const g = heard * k * (1 + e); if (g < 0.33 || g > 1.05) continue; const [s, f] = pull(g), v = s * (k === 1 ? 1.1 : 1); if (v > best[0]) best = [v, g, f]; } if (best[1]) [, gap, phase] = best; }
  const on = gap && main.length ? main.filter((c) => Math.abs(((c - phase) / gap + 1000.5) % 1 - 0.5) * gap < 0.07).length / main.length : 0;
  m.study = { dur: n / fps, lens: lens.map((x) => +x.toFixed(4)), bpm: gap ? Math.round(60 / gap) : 0, gap, on, chance: gap ? Math.min(1, 0.14 / gap) : 0, mono: mono.filter(Boolean).length / n, flashes, bursts, typical: median(lens.filter((x) => x > 0.25)) || median(lens), part: m.dur > 90 }; saveMedia(m); return m.study;
}

/** A few seconds of the music with a click on every beat, to check the grid by ear. */
export async function clicks(l) {
  const m = media.get(l.media), beats = await beatsOf(m), a = l.in, n = Math.min(12, m.dur - a), ch = (await pcm(m, a, a + n)).map((x) => x.map((v) => v * 0.55)), SR = 48000;
  for (const b of beats) { const k = Math.round((b - a) * SR); if (k < 0) continue; for (let i = 0; i < 2400 && k + i < ch[0].length; i++) { const v = Math.sin(2 * Math.PI * 1800 * i / SR) * Math.exp(-i / 420) * 0.6; ch[0][k + i] += v; ch[1][k + i] += v; } } return ch;
}
/** The nearest cut or beat to a moment, if one is close. */
export async function snapped(p, t, reach = 0.3) { const pts = [...layout(p).map((s) => s.start), ...(await grid(p))]; const b = pts.reduce((a, x) => Math.abs(x - t) < Math.abs(a - t) ? x : a, Infinity); return Math.abs(b - t) <= reach ? b : t; }

// ---------- Commands ----------
const OPS_across = (p, o) => reelOps({ num: (v) => +v, file: (id) => media.get(id) }).across(p, o);
export const reelOps = ({ num, need, file, ops, colour }) => ({
  async montage(p, o, say) {
    const pool = sources(p); if (!pool.length) throw new Error('Add some clips first'); const have = sum(pool.map((s) => media.get(s.media).kind === 'image' ? 2 : s.out - s.in)), seconds = num(o.seconds ?? clamp(Math.round(have * 0.8), 8, 30), 'seconds', 4, 180);
    let l = musicOf(p); if (!l || o.mood) { await ops.music(p, { mood: o.mood || 'hype', start: 0, dur: seconds + 1, seed: o.seed }, say); l = musicOf(p); } l.start = 0; const seed = Math.round(num(o.seed ?? 1 + Math.random() * 1e5, 'seed'));
    const m = media.get(l.media); if (l.dur < seconds && !l.loop) l.dur = Math.min(seconds + 1, (m.dur - l.in) / l.speed); const all = (await grid(p, l)).filter((b) => b > 0.25); if (all.length < 6) throw new Error('No clear beat in that music'); const gap = gapOf(all), every = Math.round(num(o.every ?? (gap < 0.38 ? 2 : 1), 'every', 1, 8)), step = gap * every;
    const E = [0]; for (let i = 0; i < all.length; i += every) { E.push(all[i]); if (all[i] >= seconds - step / 2) break; } const n = E.length - 1, wantBursts = Math.round(num(o.bursts ?? clamp(Math.round(seconds / 10), pool.length > 1 || have > 12 ? 1 : 0, 6), 'bursts', 0, 12));
    const atBurst = new Set(Array.from({ length: wantBursts }, (_, k) => Math.round((k + 0.6) * n / wantBursts))), wide = clamp(Math.round(1.1 / step), 1, 4), cycle = o.bridges === false ? [] : ['swipe', 'land', 'stretch', 'streak', 'turn', 'swipe', 'stretch', 'land', 'streak'], count = {}; let bi = 0;
    const slots = []; for (let i = 0, k = 0; i < n; k++) {
      if (atBurst.has(i) && i + wide <= n) { const len = E[i + wide] - E[i], q = clamp(Math.round(len / (3 * F)), 4, 14); for (let j = 0; j < q; j++) slots.push({ len: len / q, kind: 'burst', trans: j === q - 1 && cycle.length ? { type: 'burn' } : null }); i += wide; continue; }
      const long = (k % 8 === 5 || i + 2 === n) && i + 2 <= n && !atBurst.has(i + 1), span = long ? 2 : 1; slots.push({ len: E[i + span] - E[i], kind: k % 11 === 9 ? 'breather' : long ? 'hero' : 'hold' }); i += span;
      if (cycle.length && slots.filter((s) => s.kind !== 'burst').length % 4 === 0) { let t = cycle[bi++ % cycle.length]; if (t === 'turn' && count.turn || t === 'stretch' && count.stretch >= 3) t = 'swipe'; count[t] = (count[t] || 0) + 1; slots[slots.length - 1].trans = { type: t, seed: bi }; }
    }
    slots[slots.length - 1].trans = null; const made = await fill(p, slots, { say, seed, look: o.look }); const d = layout(p).dur; l.dur = d; l.fadeOut = Math.min(0.6, d / 4); made[made.length - 1].fadeOut = 0.25;
    return warn(p, `${made.length} shots cut to ${Math.round(60 / gap)} bpm, ${d.toFixed(1)} s`);
  },
  async set_beat(p, o) {
    const l = o.id ? need(p, o.id).it : musicOf(p), m = l && media.get(l.media); if (!m) throw new Error('Add music first'); const b = await beatsOf(m); if (b.length < 4) throw new Error('No clear beat in that sound');
    const g = (b[b.length - 1] - b[0]) / (b.length - 1) / num(o.times ?? 1, 'times', 0.25, 4), first = (((b[0] + num(o.shift ?? 0, 'shift', -1, 1) * g) % g) + g) % g; m.beats = Array.from({ length: Math.floor((m.dur - first) / g) + 1 }, (_, i) => first + i * g); m.bpm = Math.round(60 / g); m.exact = true; saveMedia(m); return `The beat is now ${m.bpm} bpm`;
  },
  async ramp(p, o) {
    const c = need(p, o.id).it, s = layout(p).find((x) => x.c === c), m = media.get(c.media); if (!s || m.kind !== 'video') throw new Error('Pick a video clip on the main track'); const slow = num(o.slow ?? 0.45, 'slow', 0.1, 0.9), fast = num(o.fast ?? 1.8, 'fast', 1.1, 6), beats = await grid(p); let T = o.dur ? num(o.dur, 'dur', 0.5, 8) : beats.length > 3 ? gapOf(beats) * (gapOf(beats) < 0.45 ? 4 : 2) : 1.3;
    const plan = [[0.08, 1], [0.05, (1 + slow) / 2], [0.42, slow], [0.06, (slow + fast) / 2], [0.23, fast], [0.16, 0.65]], per = sum(plan.map(([f, v]) => f * v)) * c.speed; T = Math.min(T, (c.out - c.in) / per); if (T < 0.4) throw new Error('This clip is too short to ramp'); const need_ = per * T, mid = (0.08 + 0.05 * (1 + slow) / 2 + 0.21 * slow) * T * c.speed;
    const at = o.at === undefined ? (c.in + c.out) / 2 : c.in + (num(o.at, 'at') - s.start) * c.speed, a = clamp(at - mid, c.in, c.out - need_), root = c.root || c.id, parts = []; let x = a;
    if (!o.only && a - c.in > 0.15) parts.push({ in: c.in, out: a, speed: c.speed, vol: c.vol }); for (const [f, v] of plan) { parts.push({ in: x, out: x + f * v * c.speed * T, speed: +(v * c.speed).toFixed(4), vol: 0 }); x = parts[parts.length - 1].out; } if (!o.only && c.out - x > 0.15) parts.push({ in: x, out: c.out, speed: c.speed, vol: c.vol });
    ripple(p, () => p.main.splice(p.main.indexOf(c), 1, ...parts.map((q, i) => ({ ...structuredClone(c), ...q, id: i ? uid('c') : c.id, root, trans: i === parts.length - 1 ? c.trans : null, fadeIn: i ? 0 : c.fadeIn, fadeOut: i === parts.length - 1 ? c.fadeOut : 0 })))); const rate = await rateOf(m);
    return rate && rate * slow * c.speed < 23 ? `Ramped, but this clip has ${Math.round(rate)} frames a second, so the slow part may look jumpy. Film at 120 for smooth slow motion` : 'Speed ramp added. Its sound is muted';
  },
  async flicker(p, o) {
    const c = need(p, o.id).it, s = layout(p).find((x) => x.c === c); if (!s) throw new Error('Pick a clip on the main track'); if (o.on === false) { c.hits = null; return; } c.lit = num(o.lit ?? 0.1, 'lit', 0.03, 1); c.dim = num(o.dim ?? 0.12, 'dim', 0.02, 0.9); let t = [];
    if (o.hits) t = [].concat(o.hits).map((x) => num(x, 'hits', 0)); else { const b = (await grid(p)).filter((x) => x >= s.start - 0.05 && x < s.end), g = gapOf(b); if (b.length > 1) for (const [i, x] of b.entries()) { const k = i % 4; if (k !== 2 || i === 0) t.push(x); if (k === 1) t.push(x + g / 2); } else for (let x = s.start, i = 0; x < s.end; x += [0.4, 0.62, 0.36, 0.8][i++ % 4]) t.push(x); }
    t = t.filter((x) => x < s.end - 0.03).sort((a, b) => a - b).filter(((last) => (x) => o.hits || x - last >= 0.34 ? (last = x, true) : false)(-9)); if (!t.length) t = [s.start]; c.hits = t.map((x) => +(c.in + Math.max(0, x - s.start) * c.speed).toFixed(3)); if (o.punch !== false && p.main.indexOf(c) < p.main.length - 1) c.trans = { type: 'punchin', dur: 0.2 }; return warn(p, `${c.hits.length} flash${c.hits.length === 1 ? '' : 'es'} set`);
  },
  async track(p, o, say) { const c = need(p, o.id).it, m = media.get(c.media); if (!p.main.includes(c) || m?.kind !== 'video') throw new Error('Pick a video clip on the main track'); if (o.on === false) { c.track = false; return; } await follow(m, c.in, c.out, say); c.track = true; },
  async find_shape(p, o) {
    const c = need(p, o.id).it, m = media.get(c.media); if (!p.main.includes(c)) throw new Error('Pick a clip on the main track'); const q = await circleIn(m, c.in + 0.02); if (!q) throw new Error('No clear round shape found. Drag and pinch the picture to fit the ring'); const R = num(o.r ?? 0.33, 'r', 0.1, 0.5), W = p.w, H = p.h, k = R * Math.min(W, H) / (q.r * m.w);
    c.fit = 'fill'; c.under = true; c.rot = 0; c.keys = null; c.move = 'none'; c.fx = c.fy = 0.5; c.scale = clamp(k / Math.max(W / m.w, H / m.h), 0.05, 8); const kk = c.scale * Math.max(W / m.w, H / m.h); c.x = (c.flip ? 1 : -1) * (q.x - 0.5) * m.w * kk / W; c.y = -(q.y - 0.5) * m.h * kk / H;
    const dw = m.w * kk, dh = m.h * kk; return Math.abs(c.x * W) > (dw - W) / 2 + 1 || Math.abs(c.y * H) > (dh - H) / 2 + 1 ? 'Lined up. The edges are filled with a soft blur, because the object sits close to the side of the shot' : 'Lined up with the ring';
  },
  async shape_chain(p, o) { const n = await sequence(p, o, { frames: num(o.frames ?? 5, 'frames', 2, 30), spin: num(o.spin ?? 0.5, 'spin', -10, 10), mono: o.mono !== false, carry: o.carry !== false, r: num(o.r ?? 0.33, 'r', 0.1, 0.5) }); return `${n} shots now run as one match cut`; },
  async action_run(p, o) { const n = await sequence(p, { count: 14, ...o }, { frames: o.frames ? [].concat(o.frames).map((x) => num(x, 'frames', 1, 30)) : [2, 3, 2, 2, 3], tilts: o.tilt === false ? null : [0, 2, -2, 0, 3], mono: o.mono !== false }); return `${n} shots now play as one movement`; },
  across(p, o) {
    const L = layout(p), i = o.after ? L.findIndex((s) => s.c.id === o.after) : -1, s = L[i], nx = L[i + 1]; if (!s || !nx) throw new Error('Pick a clip that has another one after it'); const m = file(o.media); if (m.kind === 'audio') throw new Error('Pick a picture or video');
    if (s.tr) { ripple(p, () => { s.c.trans = null; }); return OPS_across(p, o); }
    const before = num(o.before ?? 2, 'before', 0, 60) * F, after = o.hold === 'shot' ? nx.len : num(o.hold ?? 3, 'hold', 1, 300) * F, l = makeLayer(m.kind, { media: m.id, start: s.end - before, dur: before + after, vol: 0, anim: 'none', shadow: false, radius: 0, x: num(o.x ?? 0.5, 'x', -2, 3), y: num(o.y ?? 0.5, 'y', -2, 3), scale: num(o.scale ?? 0.5, 'scale', 0.05, 8) }); if (m.kind === 'video') l.dur = Math.min(l.dur, m.dur); p.layers.push(l); return l.id;
  },
  async slam(p, o) {
    const at = o.at === undefined ? 0 : num(o.at, 'at', 0), t = String(o.text || 'NOW').slice(0, 40), font = o.font || 'Anton', s = layout(p).find((x) => at >= x.start - 0.001 && at < x.end), g = document.createElement('canvas').getContext('2d'); g.font = `900 100px "${font}"`; const size = Math.min(0.85 * 100 / g.measureText(t).width, 0.7 * p.h / p.w, 0.6); let ink = '#ffffff';
    if (s) { const q = await scan(media.get(s.c.media)); if (!s.c.look?.startsWith('n') && q.l[near(q, s.c.in + (at - s.start) * s.c.speed)] > 0.55) ink = '#111111'; } const l = makeLayer('text', { text: t, start: at, dur: F, size, font, weight: 900, color: o.color ? colour(o.color) : ink, hollow: o.hollow !== false, shadow: false, in: 'none', out: 'none', y: 0.5, width: 1.2 }); p.layers.push(l); return l.id;
  },
  async words_on_beat(p, o) { const t = String(o.text || '').trim(); if (!t) throw new Error('Type the words first'); const n = t.split(/\s+/).length, b = await grid(p), pace = o.pace ? num(o.pace, 'pace', 0.08, 5) : b.length > 3 ? gapOf(b) : 0.45, l = makeLayer('text', { text: t, start: num(o.start ?? 0, 'start', 0), dur: num(o.dur ?? n * pace + 1, 'dur', 0.1), size: 0.034, spacing: 0.22, weight: 700, caps: true, in: 'words', out: 'none', pace, y: num(o.y ?? 0.8, 'y', 0, 1) }); p.layers.push(l); return l.id; },
  async end_card(p, o) {
    const dur = num(o.dur ?? 5, 'dur', 1, 20); let m = [...media.values()].find((x) => x.made === 'card'); if (!m) { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#090909'; g.fillRect(0, 0, 64, 64); m = await addFile(new File([await new Promise((ok) => c.toBlob(ok, 'image/png'))], 'Black card', { type: 'image/png' }), { made: 'card' }); m.name = 'Black card'; await saveMedia(m); }
    const start = duration(p), c = makeClip(m, { out: dur, move: 'none' }), size = clamp(0.62 / Math.max(6, String(o.text || p.name).length) * 1.25, 0.03, 0.12); ripple(p, () => { if (p.main.length) p.main[p.main.length - 1].trans = null; p.main.push(c); }); const l = makeLayer('text', { text: String(o.text || p.name).slice(0, 80), start, dur, size, spacing: 0.1, weight: 800, caps: true, shadow: false, in: 'none', out: 'none', y: 0.5, keys: { size: [[0, size], [dur, size * 0.82]] } }); p.layers.push(l); const mu = musicOf(p), mm = mu && media.get(mu.media); if (mu && mu.start + mu.dur < start + dur && (mu.loop || mm.dur > mu.dur + mu.in)) mu.dur = Math.min(start + dur - mu.start, mu.loop ? 1e9 : (mm.dur - mu.in) / mu.speed); return l.id;
  },
  async copy_rhythm(p, o, say) {
    const m = file(o.media), s = await study(m, say); if (s.lens.length < 3) throw new Error('There are too few cuts in that video to copy'); let left = num(o.seconds ?? 60, 'seconds', 3, 180); const slots = []; for (const len of s.lens) { if (left < 0.05) break; const x = Math.min(len, left); slots.push({ len: Math.max(x, F), kind: x < 0.22 ? 'burst' : x > s.typical * 1.7 ? 'hero' : 'hold' }); left -= x; }
    if (p.main.some((c) => c.media === m.id)) throw new Error('Take the video you’re studying off the timeline first, so only your own clips are used'); const made = await fill(p, slots, { say, seed: o.seed ?? 3 }); return `${made.length} of your shots now follow its rhythm`;
  },
});
