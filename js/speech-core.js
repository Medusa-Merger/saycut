// Turns speech into words with exact times. Model: NVIDIA NeMo Conformer-CTC small (CC BY 4.0), run on the device.
import { fft } from './dsp.js';

const N = 512, WIN = 400, HOP = 160, MEL = 80;
let bank, win;
function setup() {
  const f2m = (f) => f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27), m2f = (m) => m < 15 ? m * 200 / 3 : 1000 * Math.exp((m - 15) * Math.log(6.4) / 27);
  const top = f2m(8000), pts = Array.from({ length: MEL + 2 }, (_, i) => m2f(top * i / (MEL + 1)));
  bank = Array.from({ length: MEL }, (_, m) => { const [a, b, c] = pts.slice(m, m + 3), out = []; for (let k = 0; k <= N / 2; k++) { const f = k * 16000 / N, w = Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))); if (w > 0) out.push([k, w * 2 / (c - a)]); } return out; });
  win = new Float32Array(N); for (let i = 0; i < WIN; i++) win[i + (N - WIN) / 2] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1));
}
/** 80 mel bands every 10 ms, each band scaled to zero mean and unit spread. */
export function features(x) {
  if (!bank) setup();
  const T = Math.floor(x.length / HOP) + 1, out = new Float32Array(MEL * T), re = new Float32Array(N), im = new Float32Array(N), pw = new Float32Array(N / 2 + 1);
  for (let t = 0; t < T; t++) {
    const o = t * HOP - N / 2;
    for (let i = 0; i < N; i++) { const k = o + i; re[i] = k >= 0 && k < x.length ? (x[k] - 0.97 * (k ? x[k - 1] : 0)) * win[i] : 0; im[i] = 0; }
    fft(re, im); for (let k = 0; k <= N / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < MEL; m++) { let s = 0; for (const [k, w] of bank[m]) s += pw[k] * w; out[m * T + t] = Math.log(s + 2 ** -24); }
  }
  for (let m = 0; m < MEL; m++) { const r = out.subarray(m * T, (m + 1) * T); let a = 0; for (const v of r) a += v; a /= T; let s = 0; for (const v of r) s += (v - a) ** 2; s = Math.sqrt(s / Math.max(1, T - 1)) + 1e-5; for (let i = 0; i < T; i++) r[i] = (r[i] - a) / s; }
  return { data: out, T };
}
/** Split long audio at its quietest moments, 8 to 18 seconds apart. */
export function chunks(x, sr = 16000) {
  const out = []; let a = 0; const h = 320;
  while (x.length - a > 18 * sr) {
    let best = Infinity, at = a + 14 * sr;
    for (let i = a + 8 * sr; i < a + 18 * sr; i += h) { let e = 0; for (let j = i - 1600; j < i + 1600; j += 4) e += Math.abs(x[j] || 0); if (e < best) { best = e; at = i; } }
    out.push([a, at]); a = at;
  }
  out.push([a, x.length]); return out;
}
export async function recognise(ort, session, tokens, x, onProgress = () => {}) {
  const words = [], parts = chunks(x), STEP = 0.04;
  for (let c = 0; c < parts.length; c++) {
    const [a, b] = parts[c], seg = x.subarray(a, b); let peak = 0; for (let i = 0; i < seg.length; i += 7) peak = Math.max(peak, Math.abs(seg[i]));
    if (peak > 0.004 && seg.length > 3200) {
      const g = Math.min(20, 0.7 / peak), { data, T } = features(seg.map((v) => v * g));
      const r = await session.run({ audio_signal: new ort.Tensor('float32', data, [1, MEL, T]), length: new ort.Tensor('int64', BigInt64Array.from([BigInt(T)]), [1]) });
      const o = r.logprobs, [, F, V] = o.dims, d = o.data; let prev = V - 1, cur = null;
      for (let f = 0; f < F; f++) {
        let k = 0, best = -Infinity; for (let v = 0; v < V; v++) if (d[f * V + v] > best) { best = d[f * V + v]; k = v; }
        if (k !== V - 1) {
          const t = a / 16000 + f * STEP;
          if (k !== prev) { const tok = tokens[k]; if (tok[0] === '▁' || !cur) words.push(cur = { w: tok.replace('▁', ''), a: t, b: t + STEP, p: Math.exp(best) }); else { cur.w += tok; cur.b = t + STEP; cur.p = Math.min(cur.p, Math.exp(best)); } }
          else if (cur) cur.b = t + STEP;
        }
        prev = k;
      }
    }
    onProgress((c + 1) / parts.length);
  }
  return tidy(words, x);
}
/** The model marks a word where it is surest of it; widen each one to where the sound starts and stops. */
function tidy(words, x) {
  const h = 160, lev = (t) => { const i = Math.max(0, Math.floor(t * 16000)); let s = 0; for (let j = i; j < i + h; j++) s += Math.abs(x[j] || 0); return s / h; };
  const all = []; for (let i = 0; i < x.length; i += 1600) all.push(lev(i / 16000)); all.sort((p, q) => p - q);
  const quiet = Math.max(0.0015, all[Math.floor(all.length * 0.1)] * 1.8, all[Math.floor(all.length * 0.9)] * 0.06);
  words = words.filter((w) => w.w);
  words.forEach((w, i) => { const lo = i ? words[i - 1].b : 0; let a = w.a - 0.04; for (let k = 0; k < 22 && a - 0.01 > lo && lev(a - 0.01) > quiet; k++) a -= 0.01; w.a = Math.max(lo, a, 0); const hi = words[i + 1] ? words[i + 1].a - 0.06 : x.length / 16000; let b = w.b; for (let k = 0; k < 40 && b + 0.01 < hi && lev(b) > quiet; k++) b += 0.01; w.b = Math.max(w.a + 0.05, Math.min(b, Math.max(hi, w.b))); });
  return words.map((w) => ({ w: w.w === 'i' ? 'I' : w.w.replace(/^i'/, 'I\''), a: +w.a.toFixed(3), b: +w.b.toFixed(3), p: +w.p.toFixed(2) }));
}
export const FILLERS = /^(um+|uh+|uhm+|umm+|er+|erm+|hmm+|mm+|mhm|ah+|o)$/i;
