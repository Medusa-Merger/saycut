// Sound maths: FFT, voice cleanup, pitch-safe speed change, beat finding, and the built-in music and effects.
export const SR = 48000;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

/** In-place radix-2 FFT. */
const tables = new Map();
export function fft(re, im, inverse = false) {
  const n = re.length;
  let t = tables.get(n);
  if (!t) {
    const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
    tables.set(n, t = { cos, sin, rev });
  }
  const { cos, sin, rev } = t;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; } }
  const s = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let j = 0, k = 0; j < half; j++, k += step) {
      const wr = cos[k], wi = s * sin[k], a = i + j, b = a + half;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Second-order filters, run over a whole array. */
export function biquad(x, type, f, q = 0.707, gain = 0, sr = SR) {
  const w = 2 * Math.PI * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gain / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'high') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'low') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'band') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

/** Clearer speech: remove rumble, add presence, even out the level. */
export function enhanceVoice(x) {
  biquad(x, 'high', 85); biquad(x, 'peak', 250, 0.9, -2.5); biquad(x, 'peak', 3400, 0.8, 4);
  let env = 0;
  const up = Math.exp(-1 / (SR * 0.004)), down = Math.exp(-1 / (SR * 0.14));
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    env = a > env ? up * env + (1 - up) * a : down * env + (1 - down) * a;
    const over = env / 0.11;
    x[i] *= (over > 1 ? over ** -0.62 : 1) * 1.75;
  }
  return x;
}

/** Level of each frequency when nobody is talking, taken from the quietest frames. */
export function noiseProfile(x) {
  const N = 1024, frames = [];
  for (let p = 0; p + N <= x.length; p += N) {
    const re = new Float32Array(N), im = new Float32Array(N); let e = 0;
    for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); re[i] = x[p + i] * w; e += re[i] * re[i]; }
    if (e < 1e-9) continue;
    fft(re, im);
    const m = new Float32Array(N / 2 + 1); for (let i = 0; i <= N / 2; i++) m[i] = Math.hypot(re[i], im[i]);
    frames.push([e, m]);
  }
  frames.sort((a, b) => a[0] - b[0]);
  const quiet = frames.slice(0, Math.max(2, Math.floor(frames.length * 0.12))), out = new Float32Array(N / 2 + 1);
  for (const [, m] of quiet) for (let i = 0; i < out.length; i++) out[i] += m[i] / quiet.length;
  return out;
}
/** Spectral gate. `origin` keeps frames on a fixed grid, so neighbouring chunks line up exactly. */
export function denoise(x, profile, origin) {
  const N = 1024, H = 256, out = new Float32Array(x.length);
  const re = new Float32Array(N), im = new Float32Array(N), g = new Float32Array(N / 2 + 1);
  for (let p = -((origin % H + H) % H) - N + H; p < x.length; p += H) {
    for (let i = 0; i < N; i++) { const k = p + i; re[i] = k >= 0 && k < x.length ? x[k] * Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)) : 0; im[i] = 0; }
    fft(re, im);
    for (let i = 0; i <= N / 2; i++) { const m = Math.hypot(re[i], im[i]) || 1e-9; g[i] = clamp((m - 1.6 * profile[i]) / m, 0.06, 1); }
    for (let i = 0; i <= N / 2; i++) {
      const s = (g[Math.max(0, i - 1)] + 2 * g[i] + g[Math.min(N / 2, i + 1)]) / 4;
      re[i] *= s; im[i] *= s; if (i && i < N / 2) { re[N - i] *= s; im[N - i] *= s; }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) { const k = p + i; if (k >= 0 && k < x.length) out[k] += re[i] * Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)) / 2; }
  }
  return out;
}

/** Change speed without changing pitch (WSOLA). Channels share the same splice points. */
export function stretch(chans, speed) {
  const n = chans[0].length, H = 960, W = 1920, S = 480, len = Math.floor(n / speed);
  const out = chans.map(() => new Float32Array(len + W)), a = chans[0];
  let prev = 0;
  for (let k = 0; k * H < len; k++) {
    let at = Math.round(k * H * speed);
    if (k) {
      const want = prev + H; let best = -Infinity, off = 0;
      for (let d = -S; d <= S; d += 8) {
        const s = at + d; if (s < 0 || s + W >= n || want + H >= n) continue;
        let c = 0; for (let i = 0; i < H; i += 12) c += a[s + i] * a[want + i];
        if (c > best) { best = c; off = d; }
      }
      at += off;
    }
    prev = at;
    for (let c = 0; c < chans.length; c++) for (let i = 0; i < W; i++) {
      const v = chans[c][at + i]; if (v === undefined) break;
      const w = !k && i < H ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W);
      out[c][k * H + i] += v * w;
    }
  }
  return out.map((o) => o.subarray(0, len));
}

/** Loudness, 50 values a second. */
export const ENV = 50;
export function envelope(mono, sr = SR) {
  const h = Math.round(sr / ENV), out = new Float32Array(Math.ceil(mono.length / h));
  for (let i = 0; i < out.length; i++) { let e = 0, k = 0; for (let j = i * h; j < Math.min(mono.length, (i + 1) * h); j += 2, k++) e += mono[j] * mono[j]; out[i] = Math.sqrt(e / Math.max(1, k)); }
  return out;
}
/** Quiet stretches in an envelope, as [from, to] in seconds. */
export function silences(env, { min = 0.45, from = 0, to = env.length / ENV } = {}) {
  const a = Math.floor(from * ENV), b = Math.min(env.length, Math.ceil(to * ENV)), s = [...env.subarray(a, b)].sort((x, y) => x - y);
  if (!s.length) return [];
  const floor = s[Math.floor(s.length * 0.1)], loud = s[Math.floor(s.length * 0.92)];
  if (loud < 0.002) return [];
  const limit = Math.max(0.0025, Math.min(floor + (loud - floor) * 0.13, loud * 0.22)), out = [];
  let start = -1;
  for (let i = a; i <= b; i++) {
    const q = i < b && env[i] < limit;
    if (q && start < 0) start = i;
    if (!q && start >= 0) { if ((i - start) / ENV >= min) out.push([start / ENV, i / ENV]); start = -1; }
  }
  return out;
}
/** Tempo and beat times of a piece of music. */
export function findBeats(mono, sr = SR) {
  const hop = Math.round(sr / 100), N = 1024, frames = Math.floor((mono.length - N) / hop);
  if (frames < 200) return { bpm: 0, beats: [] };
  const flux = new Float32Array(frames), prev = new Float32Array(N / 2), re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = mono[f * hop + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
    fft(re, im);
    let s = 0;
    for (let i = 1; i < N / 2; i++) { const m = Math.log1p(50 * Math.hypot(re[i], im[i])); const d = m - prev[i]; if (d > 0) s += d * (i < 8 ? 3 : 1); prev[i] = m; }
    flux[f] = f ? s : 0;
  }
  const on = flux.map((v, i) => { let m = 0, k = 0; for (let j = Math.max(0, i - 25); j < Math.min(frames, i + 25); j++, k++) m += flux[j]; return Math.max(0, v - m / k); });
  let best = 0, lag = 50;
  for (let L = 33; L <= 100; L++) {
    let c = 0; for (let i = 0; i + 2 * L < Math.min(frames, 12000); i++) c += on[i] * (on[i + L] + 0.5 * on[i + 2 * L]);
    c *= Math.exp(-0.5 * (Math.log2(L / 50) / 0.6) ** 2); if (c > best) { best = c; lag = L; }
  }
  // Refine the period, then follow the beats with dynamic programming.
  const score = new Float32Array(frames), back = new Int32Array(frames).fill(-1);
  const sd = Math.sqrt(on.reduce((a, v) => a + v * v, 0) / frames) || 1;
  for (let i = 0; i < frames; i++) {
    let b = 0, at = -1;
    for (let j = i - 2 * lag; j <= i - (lag >> 1); j++) { if (j < 0) continue; const p = score[j] - 100 * Math.log((i - j) / lag) ** 2; if (p > b) { b = p; at = j; } }
    score[i] = on[i] / sd + b; back[i] = at;
  }
  let i = frames - 1; for (let j = Math.max(0, frames - lag); j < frames; j++) if (score[j] > score[i]) i = j;
  const beats = []; while (i >= 0) { beats.push((i * hop + N / 2) / sr); i = back[i]; }
  beats.reverse();
  return { bpm: Math.round(6000 / lag), beats };
}

// ---------- Built-in music: written from scratch by the app, so it is free to use anywhere ----------
export const MOODS = {
  upbeat: { bpm: 116, root: 57, prog: [0, 5, 3, 4], minor: false, kick: 'four', hat: 1, lead: 'pluck', pad: 0.35, bass: 'bounce' },
  chill: { bpm: 82, root: 53, prog: [0, 3, 1, 4], minor: false, kick: 'lofi', hat: 0.6, lead: 'keys', pad: 0.7, bass: 'long', seventh: true },
  cinematic: { bpm: 76, root: 50, prog: [0, 5, 2, 6], minor: true, kick: 'hit', hat: 0, lead: 'strings', pad: 1, bass: 'long' },
  dreamy: { bpm: 92, root: 60, prog: [0, 4, 5, 3], minor: false, kick: 'none', hat: 0, lead: 'bell', pad: 1, bass: 'long', seventh: true },
  hype: { bpm: 140, root: 52, prog: [0, 0, 5, 6], minor: true, kick: 'trap', hat: 1.2, lead: 'pluck', pad: 0.25, bass: 'sub' },
  acoustic: { bpm: 104, root: 55, prog: [0, 4, 5, 3], minor: false, kick: 'stomp', hat: 0.4, lead: 'strum', pad: 0.15, bass: 'bounce' },
};
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

export function makeMusic({ mood = 'upbeat', seconds = 30, bpm, seed = 1 } = {}) {
  const M = MOODS[mood] || MOODS.upbeat, rand = rng(seed * 7919 + 13), beat = 60 / clamp(bpm || M.bpm, 60, 180);
  const n = Math.ceil(seconds * SR), dry = new Float32Array(n), wet = new Float32Array(n), drums = new Float32Array(n);
  const scale = M.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const note = (d) => M.root + scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const tone = (buf, at, len, f, vol, kind) => {
    const a = Math.floor(at * SR), L = Math.min(n - a, Math.floor(len * SR)); if (a < 0 || L <= 0) return;
    const w = 2 * Math.PI * f / SR;
    if (kind === 'string') { // plucked string
      const P = Math.max(8, Math.round(SR / f)), d = new Float32Array(P); for (let i = 0; i < P; i++) d[i] = rand() * 2 - 1;
      for (let i = 0, k = 0, y = 0; i < L; i++) { const v = d[k], nx = d[(k + 1) % P]; y = (v + nx) * 0.4982; d[k] = y; k = (k + 1) % P; buf[a + i] += v * vol * Math.min(1, (L - i) / 900); }
      return;
    }
    for (let i = 0; i < L; i++) {
      const t = i / SR, p = w * i; let v, e;
      if (kind === 'pad') { v = Math.sin(p) + 0.45 * Math.sin(p * 1.004 + 1) + 0.3 * Math.sin(2 * p * 0.998) + 0.12 * Math.sin(3 * p); e = Math.min(1, t / 0.35, (L - i) / (0.5 * SR)); }
      else if (kind === 'strings') { v = 0; for (let h = 1; h < 7; h++) v += Math.sin(p * h * (1 + 0.0008 * Math.sin(5.2 * 6.283 * t))) / h; e = Math.min(1, t / 0.25, (L - i) / (0.3 * SR)); }
      else if (kind === 'keys') { v = Math.sin(p + 1.4 * Math.exp(-t * 5) * Math.sin(p)) + 0.2 * Math.sin(2 * p); e = Math.min(1, t / 0.004) * Math.exp(-t * 2.2) * Math.min(1, (L - i) / 800); }
      else if (kind === 'bell') { v = Math.sin(p + 2 * Math.exp(-t * 3) * Math.sin(3.5 * p)); e = Math.min(1, t / 0.003) * Math.exp(-t * 2.4) * Math.min(1, (L - i) / 800); }
      else if (kind === 'bass') { v = Math.sin(p) + 0.35 * Math.sin(2 * p) + 0.12 * Math.sin(3 * p); e = Math.min(1, t / 0.008, (L - i) / 1400) * (0.55 + 0.45 * Math.exp(-t * 4)); }
      else { v = Math.sin(p) + 0.5 * Math.sin(2 * p) + 0.33 * Math.sin(3 * p) + 0.2 * Math.sin(4 * p) * Math.exp(-t * 18); e = Math.min(1, t / 0.003) * Math.exp(-t * 6) * Math.min(1, (L - i) / 500); }
      buf[a + i] += v * e * vol;
    }
  };
  const hit = (at, kind, vol) => {
    const a = Math.floor(at * SR), len = { kick: 0.32, hat: 0.05, open: 0.18, snare: 0.2, clap: 0.18, boom: 1.6, stomp: 0.2 }[kind], L = Math.min(n - a, Math.floor(len * SR));
    if (a < 0) return; let last = 0, ph = 0;
    for (let i = 0; i < L; i++) {
      const t = i / SR, r = rand() * 2 - 1, hp = r - last; last = r; let v;
      if (kind === 'kick' || kind === 'boom' || kind === 'stomp') { const f = kind === 'boom' ? 38 + 60 * Math.exp(-t * 14) : 46 + 130 * Math.exp(-t * 32); ph += 2 * Math.PI * f / SR; v = Math.sin(ph) * Math.exp(-t * (kind === 'boom' ? 2.6 : 11)) + (kind === 'stomp' ? 0.25 * r * Math.exp(-t * 40) : 0); }
      else if (kind === 'snare') v = 0.7 * r * Math.exp(-t * 22) + 0.5 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 28);
      else if (kind === 'clap') v = hp * 0.7 * (t < 0.024 ? Math.exp(-(t % 0.008) * 260) : Math.exp(-(t - 0.024) * 26));
      else v = hp * 0.42 * Math.exp(-t * (kind === 'open' ? 18 : 75));
      drums[a + i] += v * vol * Math.min(1, (L - i) / 200);
    }
  };
  const bars = Math.ceil(seconds / (4 * beat)), motif = Array.from({ length: 8 }, () => rand() < 0.72 ? [0, 2, 4, 7, 2, 4, 5][Math.floor(rand() * 7)] : null);
  for (let b = 0; b < bars; b++) {
    const T = b * 4 * beat, deg = M.prog[b % 4], full = b >= 2 || bars < 5, end = b >= bars - 1, fill = b % 8 === 7;
    const chord = [0, 2, 4, ...(M.seventh ? [6] : [])];
    for (const c of chord) {
      let m = note(deg + c); while (m > M.root + 14) m -= 12;
      tone(wet, T, 4 * beat + 0.3, hz(m), 0.05 * M.pad, M.lead === 'strings' ? 'strings' : 'pad');
      if (M.lead === 'strum') for (const [s, v] of [[0, 1], [1, 0.6], [1.5, 0.8], [2.5, 0.8], [3, 0.6], [3.5, 0.7]]) tone(dry, T + s * beat + c * 0.007, 1.1 * beat, hz(m), 0.1 * v, 'string');
    }
    const bn = note(deg) - 24 + (M.root < 54 ? 12 : 0);
    if (full || M.bass === 'long') {
      if (M.bass === 'long') tone(dry, T, 3.8 * beat, hz(bn), 0.17, 'bass');
      else if (M.bass === 'sub') for (const s of [0, 1.5, 2.75]) tone(dry, T + s * beat, 1.1 * beat, hz(bn), 0.26, 'bass');
      else for (const s of [0, 0.75, 1.5, 2, 2.75, 3.5]) tone(dry, T + s * beat, 0.45 * beat, hz(bn + (s === 3.5 ? 12 : 0)), 0.2, 'bass');
    }
    if (M.lead !== 'strum') for (let s = 0; s < 8; s++) {
      const d = motif[(s + (b % 4 === 3 ? 3 : 0)) % 8]; if (d === null || (!full && s % 2)) continue;
      if ((M.lead === 'keys' || M.lead === 'strings') && s % 2) continue;
      const sw = M.kick === 'lofi' && s % 2 ? 0.08 : 0;
      tone(M.lead === 'pluck' ? dry : wet, T + (s / 2 + sw) * beat, (M.lead === 'strings' ? 1 : 1.6) * beat, hz(note(deg + d) + (M.lead === 'keys' ? 0 : 12)), M.lead === 'strings' ? 0.035 : 0.085, M.lead);
    }
    if (full && !end) {
      if (M.kick === 'four') { for (let s = 0; s < 4; s++) hit(T + s * beat, 'kick', 0.6); hit(T + beat, 'clap', 0.3); hit(T + 3 * beat, 'clap', 0.3); }
      if (M.kick === 'lofi') { hit(T, 'kick', 0.5); hit(T + 2.5 * beat, 'kick', 0.4); hit(T + beat, 'snare', 0.24); hit(T + 3 * beat, 'snare', 0.24); }
      if (M.kick === 'hit') { hit(T, 'boom', 0.7); if (b % 2) hit(T + 3 * beat, 'boom', 0.4); }
      if (M.kick === 'trap') { hit(T, 'kick', 0.7); hit(T + 1.5 * beat, 'kick', 0.5); hit(T + 2.75 * beat, 'kick', 0.5); hit(T + 2 * beat, 'clap', 0.45); }
      if (M.kick === 'stomp') { hit(T, 'stomp', 0.6); hit(T + 2 * beat, 'stomp', 0.6); hit(T + beat, 'clap', 0.22); hit(T + 3 * beat, 'clap', 0.22); }
      if (M.hat) for (let s = 0; s < (M.kick === 'trap' ? 16 : 8); s++) { const q = M.kick === 'trap' ? 4 : 2; hit(T + (s / q + (M.kick === 'lofi' && s % 2 ? 0.08 : 0)) * beat, s % q === q / 2 && M.kick === 'four' ? 'open' : 'hat', 0.16 * M.hat * (s % 2 ? 0.6 : 1)); }
      if (fill) for (let s = 0; s < 4; s++) hit(T + (3 + s / 4) * beat, 'snare', 0.12 + s * 0.05);
    } else if (end) hit(T, M.kick === 'none' ? 'boom' : 'kick', 0.4);
  }
  // A small stereo reverb from comb and all-pass filters.
  const room = (x, delays) => {
    const out = new Float32Array(n);
    for (const d of delays) { const buf = new Float32Array(d); let k = 0, lp = 0; for (let i = 0; i < n; i++) { const y = buf[k]; lp = y * 0.75 + lp * 0.25; buf[k] = x[i] + lp * 0.8; k = (k + 1) % d; out[i] += y * 0.22; } }
    for (const d of [241, 743]) { const buf = new Float32Array(d); let k = 0; for (let i = 0; i < n; i++) { const y = buf[k] - 0.5 * out[i]; buf[k] = out[i] + 0.5 * y; out[i] = y; k = (k + 1) % d; } }
    return out;
  };
  const send = new Float32Array(n); for (let i = 0; i < n; i++) send[i] = wet[i] * 0.8 + dry[i] * 0.22 + drums[i] * 0.05;
  biquad(send, 'high', 220);
  const L = room(send, [1687, 1931, 2053, 2251]), R = room(send, [1747, 1861, 2111, 2333]);
  let peak = 0.01;
  for (let i = 0; i < n; i++) { const c = dry[i] + wet[i] * 0.8 + drums[i] * 0.85; L[i] = L[i] * 0.55 + c; R[i] = R[i] * 0.55 + c; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
  const g = 1.15 / peak, out = Math.min(n, Math.floor(1.6 * SR));
  for (let i = 0; i < n; i++) { const f = Math.min(1, i / 400, (n - i) / out); L[i] = Math.tanh(L[i] * g) * f; R[i] = Math.tanh(R[i] * g) * f; }
  return [L, R];
}

export const SOUNDS = { whoosh: 'Whoosh', pop: 'Pop', ding: 'Ding', impact: 'Impact', riser: 'Riser', click: 'Click', shutter: 'Camera', sparkle: 'Sparkle', record: 'Record scratch', bleep: 'Bleep' };
export function makeSound(name) {
  const len = { whoosh: 0.6, pop: 0.12, ding: 1.4, impact: 1.5, riser: 1.8, click: 0.06, shutter: 0.22, sparkle: 1.1, record: 0.55, bleep: 0.5 }[name] || 0.3;
  const n = Math.floor(len * SR), x = new Float32Array(n), r = rng(42); let ph = 0, lo = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, u = i / n, w = r() * 2 - 1; let v = 0;
    const swept = (f, q) => { const g = 2 * Math.sin(Math.PI * Math.min(f, 7800) / SR); lo += g * b2; const hi = w - lo - q * b2; b2 += g * hi; return b2; };
    if (name === 'whoosh') v = swept(300 + 3600 * Math.sin(Math.PI * u) ** 2, 0.7) * Math.sin(Math.PI * u) ** 1.6 * 1.1;
    else if (name === 'pop') { ph += 2 * Math.PI * (320 + 900 * u) / SR; v = Math.sin(ph) * Math.exp(-t * 32); }
    else if (name === 'ding') v = (Math.sin(2 * Math.PI * 1318 * t) + 0.5 * Math.sin(2 * Math.PI * 2637 * t) + 0.22 * Math.sin(2 * Math.PI * 3951 * t)) * Math.exp(-t * 4) * 0.5;
    else if (name === 'impact') { ph += 2 * Math.PI * (34 + 90 * Math.exp(-t * 16)) / SR; v = Math.sin(ph) * Math.exp(-t * 3) + swept(900 * Math.exp(-t * 6) + 80, 1) * Math.exp(-t * 7); }
    else if (name === 'riser') { ph += 2 * Math.PI * (180 + 900 * u * u) / SR; v = (swept(400 + 6000 * u * u, 0.4) * 0.6 + Math.sin(ph) * 0.2) * u * u; }
    else if (name === 'click') v = w * Math.exp(-t * 300) + Math.sin(2 * Math.PI * 2200 * t) * Math.exp(-t * 180) * 0.6;
    else if (name === 'shutter') v = w * (Math.exp(-t * 130) + (t > 0.09 ? 0.8 * Math.exp(-(t - 0.09) * 90) : 0)) * 0.7;
    else if (name === 'sparkle') for (let k = 0; k < 7; k++) { const s = t - k * 0.075; if (s > 0) v += Math.sin(2 * Math.PI * hz(84 + [0, 4, 7, 11, 12, 16, 19][k]) * s) * Math.exp(-s * 7) * 0.24; }
    else if (name === 'record') { ph += 2 * Math.PI * (500 + 1500 * Math.abs(Math.sin(9 * u * u * 3))) / SR; v = (Math.sin(ph) * 0.4 + swept(2400, 0.5) * 0.5) * (1 - u) * Math.min(1, t * 60); }
    else v = Math.sign(Math.sin(2 * Math.PI * 1000 * t)) * 0.22 + Math.sin(2 * Math.PI * 1000 * t) * 0.4;
    x[i] = clamp(v * Math.min(1, (n - i) / 300), -1, 1) * 0.8;
  }
  return [x, x];
}

export function wavBlob(chans, sr = SR) {
  const n = chans[0].length, c = chans.length, b = new ArrayBuffer(44 + n * c * 2), v = new DataView(b), s = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * c * 2, true);
  const o = new Int16Array(b, 44); for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) o[i * c + k] = clamp(chans[k][i], -1, 1) * 32767;
  return new Blob([b], { type: 'audio/wav' });
}
