// The sound mixer. Works out any stretch of the soundtrack from scratch, for both playback and export.
import { SR, ENV, clamp, enhanceVoice, denoise } from './dsp.js';
import { layout, valueAt } from './model.js';
import { media, pcm, pcmAtSpeed, noiseOf } from './media.js';

const LEAD = 0.25; // seconds of run-up, so filters have settled before the part that is heard

/** How loud the talking is, so music can step back under it. */
function speechLevel(p, L, t) {
  let v = 0;
  for (const s of L) if (t >= s.start && t < s.end) { const m = media.get(s.c.media); if (m?.env && m.words?.length) v = Math.max(v, (m.env[Math.floor((s.c.in + (t - s.start) * s.c.speed) * ENV)] || 0) * s.c.vol); }
  for (const l of p.layers) if (l.type === 'audio' && l.role === 'voice' && t >= l.start && t < l.start + l.dur) v = Math.max(v, media.get(l.media)?.env?.[Math.floor((l.in + (t - l.start) * l.speed) * ENV)] || 0);
  return v;
}

/** Stereo samples for [t0, t0 + n / SR). */
export async function mix(p, t0, n, L = layout(p)) {
  const out = [new Float32Array(n), new Float32Array(n)], t1 = t0 + n / SR, jobs = [];
  L.forEach((s, i) => {
    const m = media.get(s.c.media); if (!m || m.kind === 'image' || !m.hasAudio || s.c.vol <= 0) return;
    const before = L[i - 1]?.tr || 0; // transitions crossfade the sound too
    jobs.push({ it: s.c, m, start: s.start, len: s.len, in: s.c.in, fi: Math.max(s.c.fadeIn, before, 0.006), fo: Math.max(s.c.fadeOut, s.tr, 0.006) });
  });
  for (const l of p.layers) { const m = media.get(l.media); if (!m || l.type === 'text' || l.type === 'image' || !m.hasAudio || !(l.vol > 0)) continue; jobs.push({ it: l, m, start: l.start, len: l.dur, in: l.in, fi: Math.max(l.fadeIn || 0, 0.006), fo: Math.max(l.fadeOut || 0, 0.006), music: l.type === 'audio' && l.role === 'music' }); }
  await Promise.all(jobs.map(async (j) => {
    if (j.start >= t1 || j.start + j.len <= t0) return;
    const { it, m } = j, sp = it.speed || 1, fx = it.voice || it.denoise, a = Math.max(t0 - (fx ? LEAD : 0), j.start), b = Math.min(t1, j.start + j.len), cnt = Math.round((b - a) * SR); if (cnt <= 0) return;
    let ch;
    if (it.loop && m.dur > 0.5) {
      ch = [new Float32Array(cnt), new Float32Array(cnt)]; let k = 0, pos = (j.in + (a - j.start) * sp) % m.dur;
      while (k < cnt) { const take = Math.min(cnt - k, Math.max(1, Math.round((m.dur - pos) * SR))), x = await pcm(m, pos, pos + take / SR); for (const c of [0, 1]) ch[c].set(x[c].subarray(0, cnt - k), k); k += take; pos = 0; }
    } else if (sp === 1) ch = await pcm(m, j.in + a - j.start, j.in + a - j.start + cnt / SR);
    else { const all = await pcmAtSpeed(m, j.in, j.in + j.len * sp, sp), o = Math.round((a - j.start) * SR); ch = all.map((x) => { const y = new Float32Array(cnt); y.set(x.subarray(o, o + cnt)); return y; }); }
    if (it.denoise) { const q = await noiseOf(m), o = Math.round((a - j.start) * SR); ch = ch.map((x) => denoise(x, q, o)); }
    if (it.voice) ch.forEach((x) => enhanceVoice(x));
    const off = Math.round((a - t0) * SR), step = 480; let duck = 1;
    const target = (t) => { let v = 0; for (const d of [-0.15, 0, 0.15, 0.3]) v = Math.max(v, speechLevel(p, L, t + d)); return v > 0.012 ? 0.28 : 1; };
    if (j.music && p.duck) duck = (target(a - 0.3) + target(a - 0.15) + target(a)) / 3;
    let last = null;
    for (let k = 0; k < cnt; k += step) {
      const t = a + k / SR, at = t - j.start;
      let g = clamp(valueAt(it, 'vol', at), 0, 3) * Math.min(1, clamp(at / j.fi, 0, 1), clamp((j.len - at) / j.fo, 0, 1));
      if (j.music && p.duck) { const w = target(t); duck += (w - duck) * (w < duck ? 0.12 : 0.025); g *= duck; }
      if (last === null) last = g;
      for (let i = 0; i < step && k + i < cnt; i++) { const d = off + k + i; if (d < 0 || d >= n) continue; const v = last + (g - last) * i / step; out[0][d] += ch[0][k + i] * v; out[1][d] += ch[1][k + i] * v; }
      last = g;
    }
  }));
  for (const x of out) for (let i = 0; i < n; i++) { const v = x[i], a = Math.abs(v); if (a > 0.8) x[i] = Math.sign(v) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2)); }
  return out;
}
